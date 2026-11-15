/**
 * Create image (the "+" menu): the message describes a picture. Bangla descriptions are put into
 * English by the chosen chat model (image models only read English), Llama Guard checks the request,
 * then Cloudflare Workers AI makes the picture. It's saved like an attached file on the reply, so it
 * shows in the chat later and goes after the same 15 days.
 */
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { decryptSecret, importEncryptionKey, openChatStream } from "@repo/core";
import type { ChatStreamEvent } from "@repo/shared";
import {
  ApiError,
  attachmentLimits,
  checkImagePrompt,
  dhakaDay,
  fileKey,
  generateImage,
  getToolKeys,
  getToolsSettings,
  hasBangla,
  keyReporter,
  loadRoutes,
  ToolError,
  toolLimit,
  toolReady,
  toolUsedToday,
  type AppEnv,
  type AuthUser,
} from "@repo/server";
import { toAttachmentInfo } from "./attachments.ts";

/** How Create image shows up in logs and reports. */
const IMAGE_ENTRY = { id: "create-image", name: "Image" };

const TRANSLATE_PROMPT =
  "Turn the user's picture description into one English prompt for an image model. Keep every detail " +
  "(subjects, colours, style, setting, text to show). Reply with the prompt only, no quotes or notes.";

export interface ImageRequest {
  user: AuthUser;
  isGuest: boolean;
  plan: { id: string };
  /** The mode chosen in the picker (its models put Bangla into English). */
  model: { id: string };
  content: string;
  conversation: { id: string } | null;
  title: string;
  ipHash: string;
  now: Date;
}

export async function createImageReply(c: Context<AppEnv>, req: ImageRequest): Promise<Response> {
  const { user, isGuest, plan, model, content, now } = req;
  const prisma = c.var.prisma;
  if (isGuest) throw new ApiError(403, "forbidden", "Sign up free to create images.", { signupRequired: true });
  if (!content) throw new ApiError(400, "bad_request", "Describe the picture you want.");
  const files = c.env.FILES;
  if (!files) throw new ApiError(503, "storage_unavailable", "Creating images isn't available right now.");

  const state = await getToolsSettings(prisma);
  if (!toolReady(state, "image")) throw new ApiError(503, "tool_unavailable", "Creating images isn't available right now.");
  const limit = toolLimit(state.settings, plan.id, isGuest, "image");
  const used = await toolUsedToday(prisma, user.id, "image", now);
  if (used >= limit) {
    throw new ApiError(
      429,
      "tool_limit",
      limit === 0 ? "Creating images isn't included in your plan." : "You've made today's pictures. You can make more tomorrow.",
      { tool: "image", limit, resetsAt: dhakaDay(now).end.toISOString() },
    );
  }
  const { cloudflareToken } = await getToolKeys(prisma, c.env.ENCRYPTION_KEY);
  if (!cloudflareToken) throw new ApiError(503, "tool_unavailable", "Creating images isn't available right now.");

  const isNew = !req.conversation;
  const conversation = req.conversation ?? (await prisma.conversation.create({ data: { userId: user.id, title: req.title, modelId: model.id } }));
  const requestId = crypto.randomUUID();
  const userMessageId = crypto.randomUUID();
  const assistantMessageId = crypto.randomUUID();
  const started = Date.now();
  const settings = state.settings.image;

  let markSaved!: () => void;
  c.var.defer(new Promise<void>((resolve) => (markSaved = resolve)));

  /** Bangla → English through the chosen mode's models; the original when that doesn't work. */
  const englishPrompt = async (): Promise<string> => {
    if (!hasBangla(content)) return content;
    try {
      const encryptionKey = await importEncryptionKey(c.env.ENCRYPTION_KEY);
      const opened = await openChatStream({
        routes: await loadRoutes(prisma, model.id),
        request: {
          messages: [
            { role: "system", content: TRANSLATE_PROMPT },
            { role: "user", content },
          ],
          maxTokens: 300,
        },
        decryptKey: (k) => decryptSecret(encryptionKey, k.encryptedKey),
        reporter: keyReporter(prisma),
        connectTimeoutMs: 15_000,
      });
      if (!opened.ok) return content;
      let text = "";
      for await (const e of opened.events) {
        if (e.type === "text") text += e.text;
        else if (e.type === "error") break;
      }
      const prompt = text.trim().replace(/^["'“]+|["'”]+$/g, "");
      return prompt.length >= 3 ? prompt.slice(0, 1500) : content;
    } catch {
      return content;
    }
  };

  const log = (data: { status: "OK" | "ERROR"; errorCode?: string; errorKind?: string }) =>
    prisma.requestLog.create({
      data: {
        id: requestId,
        userId: user.id,
        planId: plan.id,
        requestedModelId: model.id,
        modelId: IMAGE_ENTRY.id,
        mode: "CHAT",
        ipHash: req.ipHash,
        conversationId: data.status === "OK" || !isNew ? conversation.id : null,
        tool: "image",
        providerId: "cloudflare-ai",
        upstreamModel: settings.model,
        status: data.status,
        errorCode: data.errorCode?.slice(0, 200) ?? null,
        errorKind: data.errorKind ?? null,
        attempts: 1,
        costStatus: "FREE",
        latencyMs: Date.now() - started,
        startedAt: new Date(started),
      },
    });

  return streamSSE(c, async (stream) => {
    const send = async (event: ChatStreamEvent) => {
      if (stream.aborted || stream.closed) return;
      await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
    };
    /** Nothing to keep: a new conversation goes again, and the user sees why. */
    const fail = async (code: "image_refused" | "upstream_error", message: string, logged: { errorCode: string; errorKind: string }) => {
      await log({ status: "ERROR", ...logged }).catch((err) => console.warn("image: couldn't log", err));
      if (isNew) await prisma.conversation.delete({ where: { id: conversation.id } }).catch(() => {});
      await send({ type: "error", code, message });
    };

    try {
      await send({ type: "meta", conversationId: conversation.id, messageId: assistantMessageId, model: IMAGE_ENTRY });
      const prompt = await englishPrompt();

      let verdict: { safe: boolean; categories: string[] };
      try {
        verdict = await checkImagePrompt(settings, cloudflareToken, prompt);
      } catch (err) {
        console.warn("image: safety check failed", err);
        return await fail("upstream_error", "The picture couldn't be made right now. Try again in a moment.", {
          errorCode: `safety_check: ${(err as Error).message}`,
          errorKind: err instanceof ToolError ? err.kind : "server",
        });
      }
      if (!verdict.safe) {
        return await fail("image_refused", "I can't make that picture. Try describing something else.", {
          errorCode: `refused ${verdict.categories.join(",")}`.trim(),
          errorKind: "refused",
        });
      }

      let image: { bytes: Uint8Array; mime: string };
      try {
        image = await generateImage(settings, cloudflareToken, prompt);
      } catch (err) {
        console.warn("image: generation failed", err);
        return await fail("upstream_error", "The picture couldn't be made right now. Try again in a moment.", {
          errorCode: (err as Error).message,
          errorKind: err instanceof ToolError ? err.kind : "server",
        });
      }

      const id = crypto.randomUUID();
      const key = fileKey(user.id, id);
      const ext = image.mime === "image/png" ? "png" : image.mime === "image/webp" ? "webp" : "jpg";
      // Dhaka time to the second: pictures made in the same minute keep different names.
      const stamp = new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
      const name = `aikhane-image-${stamp}.${ext}`;
      await files.put(key, image.bytes, { httpMetadata: { contentType: image.mime }, customMetadata: { name } });
      const finishedAt = new Date();
      const [, , row] = await prisma.$transaction([
        prisma.message.create({ data: { id: userMessageId, conversationId: conversation.id, role: "USER", content, createdAt: now } }),
        prisma.message.create({
          data: { id: assistantMessageId, conversationId: conversation.id, role: "ASSISTANT", content: "", modelId: model.id, createdAt: finishedAt },
        }),
        prisma.attachment.create({
          data: {
            id,
            userId: user.id,
            messageId: assistantMessageId,
            name,
            mime: image.mime,
            kind: "IMAGE",
            bytes: image.bytes.length,
            storageKey: key,
            expiresAt: new Date(now.getTime() + attachmentLimits(c.env).retentionDays * 86_400_000),
          },
        }),
        prisma.conversation.update({ where: { id: conversation.id }, data: { modelId: model.id, updatedAt: finishedAt } }),
      ]);
      await log({ status: "OK" });
      await send({ type: "image", attachment: toAttachmentInfo(row, finishedAt) });
      await send({ type: "done", usage: { inputTokens: 0, outputTokens: 0 }, weightedTokens: 0, finishReason: "stop" });
    } catch (err) {
      console.error("image: failed", err);
      await send({ type: "error", code: "internal", message: "The picture couldn't be saved. Try again." }).catch(() => {});
    } finally {
      markSaved();
    }
  });
}
