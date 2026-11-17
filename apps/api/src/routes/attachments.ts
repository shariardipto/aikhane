import { Hono } from "hono";
import type { AttachmentInfo } from "@repo/shared";
import {
  ApiError,
  attachmentLimits,
  cleanFileName,
  detectFile,
  extractFileText,
  fileKey,
  getActivePlan,
  needUser,
  textKey,
  type AppEnv,
  type FileStore,
} from "@repo/server";

/** Uploads per person per hour, so nobody can fill the storage. */
const UPLOADS_PER_HOUR = 120;
/** Formats a browser may show inline; everything else is downloaded. */
const INLINE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export const attachmentRoutes = new Hono<AppEnv>();

interface AttachmentRow {
  id: string;
  name: string;
  mime: string;
  kind: AttachmentInfo["kind"];
  bytes: number;
  storageKey: string | null;
  textChars: number | null;
  data?: Uint8Array | null;
  hasData?: boolean;
  expiresAt: Date | null;
}

export function toAttachmentInfo(a: AttachmentRow, now = new Date()): AttachmentInfo {
  const stored = Boolean(a.storageKey || a.hasData || a.data);
  return {
    id: a.id,
    name: a.name,
    mime: a.mime,
    kind: a.kind,
    bytes: a.bytes,
    readable: a.kind === "IMAGE" ? "image" : a.textChars ? "text" : "none",
    expired: !stored || (a.expiresAt !== null && a.expiresAt <= now),
  };
}

function store(c: { env: { FILES?: FileStore } }): FileStore {
  if (!c.env.FILES) throw new ApiError(503, "storage_unavailable", "Attaching files isn't available right now.");
  return c.env.FILES;
}

/**
 * POST /api/attachments  (multipart: file, draftId)
 * Checks size, real type and how many files this message already has, reads out the text models can
 * use, and stores both. Returns the file's details; send its id with the message.
 */
attachmentRoutes.post("/", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw new ApiError(403, "forbidden", "Sign up free to attach files.", { signupRequired: true });
  // Phone verification temporarily skipped for email-only sign-up.
  // if (c.env.REQUIRE_PHONE_VERIFICATION !== "false" && !user.phoneNumberVerified) {
  //   throw new ApiError(403, "phone_required", "Verify your phone number to start chatting.");
  // }
  const { plan } = await getActivePlan(c.var.prisma, user.id, new Date());
  if (!plan.attachments) throw new ApiError(403, "forbidden", `Attaching files isn't included in the ${plan.name} plan.`, { planId: plan.id, upgrade: true });
  const files = store(c);
  const limits = attachmentLimits(c.env);
  const prisma = c.var.prisma;
  const now = new Date();
  const tooLarge = () => new ApiError(413, "file_too_large", "This file is too large to attach.");

  // Refuse oversized bodies before reading them.
  if (Number(c.req.header("content-length") ?? 0) > limits.maxBytes + 256 * 1024) throw tooLarge();
  const recent = await prisma.attachment.count({ where: { userId: user.id, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
  if (recent >= UPLOADS_PER_HOUR) throw new ApiError(429, "rate_limited", "You're adding files too quickly. Wait a few minutes and try again.");

  let form: FormData;
  try {
    form = await c.req.raw.formData();
  } catch {
    throw new ApiError(400, "bad_request", "The upload couldn't be read. Try again.");
  }
  const file = form.get("file");
  const draftId = String(form.get("draftId") ?? "");
  if (!(file instanceof File)) throw new ApiError(400, "bad_request", "No file was sent.");
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(draftId)) throw new ApiError(400, "bad_request", "Missing draft id.");
  if (file.size > limits.maxBytes) throw tooLarge();

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > limits.maxBytes) throw tooLarge();
  const name = cleanFileName(file.name);
  const detected = detectFile(name, bytes);
  if ("reject" in detected) {
    throw detected.reject === "type_not_allowed"
      ? new ApiError(415, "file_type_not_allowed", "This type of file can't be attached.")
      : new ApiError(422, "file_unreadable", "This file couldn't be read. It may be damaged.");
  }

  // Count and claim a place for this file under a lock, so files uploaded at the same time can't
  // add up to more than one message may have.
  const id = crypto.randomUUID();
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${user.id}:${draftId}`}))::text AS locked`;
    const pending = await tx.attachment.count({ where: { userId: user.id, draftId, messageId: null } });
    if (pending >= limits.maxFiles) return false;
    await tx.attachment.create({
      data: {
        id,
        userId: user.id,
        draftId,
        name,
        mime: detected.mime,
        kind: detected.kind,
        bytes: bytes.length,
        expiresAt: new Date(now.getTime() + limits.retentionDays * 86_400_000),
      },
    });
    return true;
  });
  if (!claimed) throw new ApiError(400, "too_many_files", "You've attached as many files as one message can take.");

  try {
    const extracted = await extractFileText(detected, bytes);
    const key = fileKey(user.id, id);
    await files.put(key, bytes, { httpMetadata: { contentType: detected.mime }, customMetadata: { name } });
    if (extracted.text) await files.put(textKey(key), extracted.text, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
    const row = await prisma.attachment.update({
      where: { id },
      data: { storageKey: key, textChars: extracted.text?.length ?? null, parts: extracted.parts, note: extracted.note },
    });
    return c.json(toAttachmentInfo(row, now), 201);
  } catch (err) {
    await prisma.attachment.delete({ where: { id } }).catch(() => {});
    throw err;
  }
});

/** DELETE /api/attachments/:id: removes a file that hasn't been sent yet. */
attachmentRoutes.delete("/:id", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const row = await prisma.attachment.findFirst({ where: { id: c.req.param("id"), userId: user.id }, select: { id: true, messageId: true, storageKey: true } });
  if (!row) throw new ApiError(404, "not_found", "File not found.");
  if (row.messageId) throw new ApiError(400, "bad_request", "This file was already sent.");
  if (row.storageKey && c.env.FILES) await c.env.FILES.delete([row.storageKey, textKey(row.storageKey)]);
  await prisma.attachment.delete({ where: { id: row.id } });
  return c.json({ ok: true });
});

/**
 * GET /api/attachments/:id[?download=1]: a file the signed-in user sent. Only its owner can read it.
 * Images are shown inline; every other file is a download.
 */
attachmentRoutes.get("/:id", async (c) => {
  const user = needUser(c);
  const row = await c.var.prisma.attachment.findFirst({
    where: { id: c.req.param("id"), userId: user.id },
    select: { name: true, mime: true, data: true, storageKey: true, expiresAt: true },
  });
  if (!row) throw new ApiError(404, "not_found", "File not found.");
  const gone = () => new ApiError(404, "not_found", "This file has expired.");
  if (row.expiresAt && row.expiresAt <= new Date()) throw gone();

  const inline = INLINE.has(row.mime) && c.req.query("download") !== "1";
  const headers = {
    "Content-Type": INLINE.has(row.mime) ? row.mime : "application/octet-stream",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (row.data) return c.body(row.data, 200, headers); // saved before object storage
  if (!row.storageKey) throw gone();
  const object = await store(c).get(row.storageKey);
  if (!object) throw gone();
  return new Response(object.body, { headers: { ...headers, "Content-Length": String(object.size) } });
});
