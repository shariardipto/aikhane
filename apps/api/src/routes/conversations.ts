import { Hono } from "hono";
import { z } from "zod";
import type { ChatMode, ChatSearchResult, ConversationMessage, ConversationSummary, WebSource } from "@repo/shared";
import { searchQuery, searchSnippet } from "@repo/core";
import { ApiError, isEditorSession, needUser, textKey, type AppEnv, type AppContext } from "@repo/server";
import { toAttachmentInfo } from "./attachments.ts";

const PAGE_SIZE = 30;
const UpdateSchema = z
  .object({ title: z.string().trim().min(1).max(120).optional(), pinned: z.boolean().optional() })
  .refine((v) => v.title !== undefined || v.pinned !== undefined);

export const conversationRoutes = new Hono<AppEnv>();

/** Guests have no chat history: their chats are never stored (see routes/chat.ts). */
const noGuestHistory = () => new ApiError(404, "not_found", "Conversation not found.");

const modeOf = (m: "CHAT" | "CODE"): ChatMode => (m === "CODE" ? "code" : "chat");

/** A code editor (VS Code, Cursor…) sees and changes Code chats only. */
const editorOnly = (c: AppContext) => (isEditorSession(c.var.session) ? { mode: "CODE" as const } : {});

/** GET /api/conversations?mode=chat|code&cursor=<id>: pinned first, then newest, 30 per page (Chat and Code list their own). */
conversationRoutes.get("/", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) return c.json({ conversations: [] satisfies ConversationSummary[], nextCursor: null });
  const cursor = c.req.query("cursor");
  const mode = isEditorSession(c.var.session) || c.req.query("mode") === "code" ? "CODE" : "CHAT";
  const rows = await c.var.prisma.conversation.findMany({
    where: { userId: user.id, archived: false, mode },
    orderBy: [{ pinnedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, title: true, modelId: true, mode: true, updatedAt: true, pinnedAt: true },
  });
  const page = rows.slice(0, PAGE_SIZE);
  const conversations: ConversationSummary[] = page.map(({ pinnedAt, ...r }) => ({
    ...r,
    mode: modeOf(r.mode),
    updatedAt: r.updatedAt.toISOString(),
    pinned: pinnedAt !== null,
  }));
  return c.json({ conversations, nextCursor: rows.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null });
});

const SEARCH_RESULTS = 20;

/**
 * GET /api/conversations/search?q=: the user's own chats (Chat and Code) whose title or messages contain q, case
 * insensitive (trigram indexes keep it fast). One row per chat with its newest matching message, newest chats
 * first. Guests have no saved chats; incognito chats are never saved.
 */
conversationRoutes.get("/search", async (c) => {
  const user = needUser(c);
  const q = searchQuery(c.req.query("q"));
  if (user.isAnonymous || !q) return c.json({ results: [] satisfies ChatSearchResult[] });
  const prisma = c.var.prisma;
  // % and _ are wildcards in the database's LIKE (Prisma doesn't escape them): searched as typed.
  const like = q.replace(/[\\%_]/g, (ch) => "\\" + ch);
  const chat = { id: true, title: true, mode: true, updatedAt: true } as const;
  const [byTitle, byMessage] = await Promise.all([
    prisma.conversation.findMany({
      where: { userId: user.id, archived: false, ...editorOnly(c), title: { contains: like, mode: "insensitive" } },
      orderBy: { updatedAt: "desc" },
      take: SEARCH_RESULTS,
      select: chat,
    }),
    prisma.message.findMany({
      where: { content: { contains: like, mode: "insensitive" }, conversation: { userId: user.id, archived: false, ...editorOnly(c) } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, role: true, content: true, conversation: { select: chat } },
    }),
  ]);
  const found = new Map<string, ChatSearchResult>();
  const row = (conv: (typeof byTitle)[number]) => ({
    conversationId: conv.id,
    title: conv.title,
    mode: modeOf(conv.mode),
    updatedAt: conv.updatedAt.toISOString(),
  });
  for (const m of byMessage) {
    if (found.has(m.conversation.id)) continue; // newest match first
    found.set(m.conversation.id, {
      ...row(m.conversation),
      messageId: m.id,
      role: m.role === "USER" ? "user" : "assistant",
      snippet: searchSnippet(m.content, q),
    });
  }
  for (const conv of byTitle) if (!found.has(conv.id)) found.set(conv.id, { ...row(conv), messageId: null, role: null, snippet: null });
  const results = [...found.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, SEARCH_RESULTS);
  return c.json({ results });
});

/** GET /api/conversations/:id: one conversation with all its messages. */
conversationRoutes.get("/:id", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw noGuestHistory();
  const conversation = await c.var.prisma.conversation.findFirst({
    where: { id: c.req.param("id"), userId: user.id, ...editorOnly(c) },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        include: {
          attachments: {
            orderBy: { createdAt: "asc" },
            select: { id: true, name: true, mime: true, kind: true, bytes: true, storageKey: true, textChars: true, expiresAt: true, data: false },
          },
        },
      },
    },
  });
  if (!conversation) throw new ApiError(404, "not_found", "Conversation not found.");

  const now = new Date();
  // Images saved before object storage are still in the database: they count as stored.
  const legacy = new Set(
    (
      await c.var.prisma.attachment.findMany({
        where: { message: { conversationId: conversation.id }, storageKey: null, data: { not: null } },
        select: { id: true },
      })
    ).map((a) => a.id),
  );
  // The person's 👍 / 👎 on the replies.
  const ratings = new Map(
    (await c.var.prisma.messageRating.findMany({ where: { conversationId: conversation.id, userId: user.id }, select: { messageId: true, thumb: true } })).map(
      (r) => [r.messageId, r.thumb === "UP" ? ("up" as const) : ("down" as const)],
    ),
  );
  const messages: ConversationMessage[] = conversation.messages.map((m) => ({
    id: m.id,
    role: m.role === "USER" ? "user" : "assistant",
    content: m.content,
    ...(m.attachments.length ? { attachments: m.attachments.map((a) => toAttachmentInfo({ ...a, hasData: legacy.has(a.id) }, now)) } : {}),
    ...(Array.isArray(m.sources) && m.sources.length ? { sources: m.sources as unknown as WebSource[] } : {}),
    modelId: m.modelId,
    createdAt: m.createdAt.toISOString(),
    ...(ratings.has(m.id) ? { rating: ratings.get(m.id) } : {}),
  }));
  return c.json({
    conversation: {
      id: conversation.id,
      title: conversation.title,
      modelId: conversation.modelId,
      mode: modeOf(conversation.mode),
      updatedAt: conversation.updatedAt.toISOString(),
    },
    messages,
  });
});

/** PATCH /api/conversations/:id  { title?, pinned? }: rename, pin or unpin (pinning keeps the chat's date). */
conversationRoutes.patch("/:id", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw noGuestHistory();
  const parsed = UpdateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", "Title must be 1–120 characters.");
  const { title, pinned } = parsed.data;
  const conversation = await c.var.prisma.conversation.findFirst({
    where: { id: c.req.param("id"), userId: user.id, ...editorOnly(c) },
    select: { id: true, updatedAt: true },
  });
  if (!conversation) throw new ApiError(404, "not_found", "Conversation not found.");
  await c.var.prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      ...(title !== undefined ? { title } : {}),
      // Pinning alone doesn't move the chat to "Today".
      ...(pinned !== undefined ? { pinnedAt: pinned ? new Date() : null, ...(title === undefined ? { updatedAt: conversation.updatedAt } : {}) } : {}),
    },
  });
  return c.json({ ok: true });
});

/** DELETE /api/conversations?mode=chat|code (or all when no mode): deletes every conversation, files included. */
conversationRoutes.delete("/", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw noGuestHistory();
  const prisma = c.var.prisma;
  const q = c.req.query("mode");
  const where = { userId: user.id, ...(q === "code" ? { mode: "CODE" as const } : q === "chat" ? { mode: "CHAT" as const } : {}) };
  const stored = await prisma.attachment.findMany({ where: { message: { conversation: where }, storageKey: { not: null } }, select: { storageKey: true } });
  const result = await prisma.conversation.deleteMany({ where });
  const keys = stored.flatMap((a) => [a.storageKey!, textKey(a.storageKey!)]);
  for (let i = 0; i < keys.length; i += 900) {
    if (c.env.FILES) await c.env.FILES.delete(keys.slice(i, i + 900)).catch((err) => console.warn("conversations: couldn't delete files", err));
  }
  return c.json({ ok: true, deleted: result.count });
});

/** DELETE /api/conversations/:id */
conversationRoutes.delete("/:id", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw noGuestHistory();
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  // Its files go right away, not after the retention period.
  const stored = await prisma.attachment.findMany({
    where: { message: { conversationId: id, conversation: { userId: user.id, ...editorOnly(c) } }, storageKey: { not: null } },
    select: { storageKey: true },
  });
  const result = await prisma.conversation.deleteMany({ where: { id, userId: user.id, ...editorOnly(c) } });
  if (result.count === 0) throw new ApiError(404, "not_found", "Conversation not found.");
  const keys = stored.flatMap((a) => [a.storageKey!, textKey(a.storageKey!)]);
  if (keys.length && c.env.FILES) await c.env.FILES.delete(keys).catch((err) => console.warn("conversations: couldn't delete files", err));
  return c.json({ ok: true });
});
