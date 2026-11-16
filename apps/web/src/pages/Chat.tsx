import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  GUEST_HISTORY_LIMIT,
  type AttachmentInfo,
  type AttachmentKind,
  type ChatMode,
  type ChatNotice,
  type ChatTool,
  type ConversationMessage,
  type MeResponse,
  type ModelInfo,
  type FileBlock,
  type WebSource,
  extensionOf,
  outputType,
  agentReplyMarkdown,
  replyWithoutFiles,
  splitReply,
  visibleUserText,
  DOWN_REASONS,
  type DownReason,
} from "@repo/shared";
import { BugReportDialog, type BugTarget } from "../components/FeedbackDialogs.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { ModelPicker } from "../components/ModelPicker.tsx";
import { BrandMark } from "../components/BrandMark.tsx";
import { CODE_ART, GHOST_ART, Icon, PERSON, PixelArt, PixelLoader, type IconName } from "../components/pixel.tsx";
import { PlusMenu, type MenuTool } from "../components/PlusMenu.tsx";
import { chatPath } from "../components/Sidebar.tsx";
import { Button, Callout, cx, Headline, IconButton, Label, useToast } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { downloadAttachment, fileExtension, fmtBytes, newDraftId, removeAttachment, uploadAttachment } from "../lib/attachments.ts";
import { ensureSession } from "../lib/auth.ts";
import { streamChat } from "../lib/chat-stream.ts";
import { fmtUntil } from "../lib/format.ts";
import { shrinkImageFile, useAttachmentUrl } from "../lib/images.ts";
import { useI18n, type MessageKey } from "../lib/i18n.tsx";
import { useConversation, useConversations, useHasSession, useIsTopPlan, useMe, useModels } from "../lib/queries.ts";

/** A file shown in a message: sent from this tab (with a local preview) or loaded from the server. */
interface MessageFile {
  key: string;
  name: string;
  bytes: number;
  kind: AttachmentKind;
  /** Saved file (signed-in users). */
  id?: string;
  /** Local preview for images sent from this tab. */
  preview?: string;
  expired?: boolean;
}

interface UIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  files?: MessageFile[];
  /** Files the model couldn't use as they were (shown under the reply). */
  notices?: ChatNotice[];
  /** The model thought before answering: shows "Thinking…" while waiting, then "Thinking complete" (what it thought is never shown). */
  thinking?: boolean;
  /** Web search: the pages the reply used. */
  sources?: WebSource[];
  /** The "+" tool this reply was asked with (shows "Making your picture" / "Searching the web" while waiting). */
  tool?: ChatTool;
  /** Create image: what the picture was made from (its alt text). */
  prompt?: string;
  modelName?: string;
  modelId?: string | null;
  status?: "streaming" | "done" | "error" | "stopped";
  error?: string;
  /** Files the model made, by the name in its block: stored (saved chats) or in memory (incognito). */
  outputs?: Record<string, MadeFile>;
  /** The person's 👍 / 👎 on this reply. */
  rating?: "up" | "down";
}

/** A file the model made, once the server has built it. */
interface MadeFile {
  /** A saved chat's stored file. */
  file?: MessageFile;
  /** Incognito: the file, only in this tab. */
  blob?: { url: string; name: string; bytes: number };
  note?: "pdf_fallback" | "failed";
}

/** A file in the composer: uploading, or ready to send. */
interface PendingFile {
  key: string;
  name: string;
  bytes: number;
  kind: AttachmentKind;
  /** Images: what the chip shows. */
  preview?: string;
  /** Signed-in: the uploaded file. */
  info?: AttachmentInfo;
  status: "uploading" | "ready";
}

/** Something that stops the conversation until the user acts (sign up, upgrade, verify…). */
type Blocker =
  | { kind: "guestLimit" }
  | { kind: "guestLocked"; model: string }
  | { kind: "limit"; resetsAt: string | null }
  | { kind: "locked"; model: string }
  | { kind: "phone" }
  | { kind: "filesSignup" }
  | { kind: "filesPlan" }
  | { kind: "toolSignup"; tool: ChatTool }
  | { kind: "toolPlan"; tool: ChatTool }
  | { kind: "toolLimit"; tool: ChatTool; resetsAt: string | null }
  | { kind: "busy"; retry: string; files: PendingFile[] };

/** Can the chosen model (or the Vision pool) read images? */
type ImageMode = "yes" | "no";

const toFile = (a: AttachmentInfo): MessageFile => ({
  key: a.id,
  id: a.id,
  name: a.name,
  bytes: a.bytes,
  kind: a.kind,
  expired: a.expired,
});
/**
 * Chats from the VS Code extension's coding agent: the results the editor sent back (file contents, command
 * output) aren't shown, and each action shows as a short line ("› Edit src/app.ts") instead of its markup.
 */
const agentShown = (m: ConversationMessage): string | null => (m.role === "user" ? visibleUserText(m.content) : agentReplyMarkdown(m.content));

const toUI = (m: ConversationMessage): UIMessage => ({
  id: m.id,
  role: m.role,
  content: agentShown(m) ?? "",
  files: m.attachments?.map(toFile),
  sources: m.sources,
  modelId: m.modelId,
  status: "done",
  rating: m.rating,
});

/** base64 → a Blob URL (incognito files live only in the open tab). */
function blobUrl(data: string, mime: string): string {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

/** A reply's stored file for a block: same name, or the Word file made when its PDF couldn't be. */
function storedFor(block: FileBlock, files: MessageFile[] | undefined): MadeFile | undefined {
  const others = (files ?? []).filter((f) => f.kind !== "IMAGE");
  const exact = others.find((f) => f.name === block.name);
  if (exact) return { file: exact };
  if (extensionOf(block.name) === "pdf") {
    const word = others.find((f) => f.name === block.name.replace(/\.pdf$/i, ".docx"));
    if (word) return { file: word, note: "pdf_fallback" };
  }
  return undefined;
}

/** A model that can be picked: in the plan, and with models assigned to answer it. */
const usable = (m: ModelInfo) => !m.locked && !m.unavailable;

/** The effort picked in this workspace, remembered per workspace (Chat and Code each keep their own). */
function useModelChoice(models: ModelInfo[] | undefined, mode: ChatMode) {
  const storageKey = mode === "code" ? "ak-model-code" : "ak-model";
  const [modelId, setModelId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!models?.length) return;
    if (!models.some((m) => m.id === modelId && usable(m))) setModelId(models.find(usable)?.id ?? null);
  }, [models, modelId]);
  useEffect(() => {
    try {
      if (modelId) localStorage.setItem(storageKey, modelId);
    } catch {
      // not remembered
    }
  }, [modelId, storageKey]);
  return [modelId, setModelId] as const;
}

/** The Code effort: listed only in the Code workspace (Max plan by default). */
const CODE_MODEL_ID = "code";

/**
 * A chat in the Chat or Code workspace. `incognito` (signed-in, Chat only, at /incognito): nothing is
 * saved; the tab keeps the chat and sends it along like a guest's, its files are deleted after each reply,
 * and Create image is off.
 */
export function Chat({ onOpenMenu, mode = "chat", incognito = false }: { onOpenMenu: () => void; mode?: ChatMode; incognito?: boolean }) {
  const { t, lang } = useI18n();
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { hasSession, isPending: sessionPending } = useHasSession();
  const me = useMe();
  const models = useModels(mode);
  const conversations = useConversations(mode);
  const [modelId, setModelId] = useModelChoice(models.data?.models, mode);
  const isCode = mode === "code";
  const isGuest = !hasSession || Boolean(me.data?.user.isGuest);
  // What's shown waits for the session (and a signed-in account): a reload doesn't flash the guest view.
  const accountLoading = sessionPending || (hasSession && me.isPending);
  const showGuest = isGuest && !accountLoading;
  // On the top plan, limits just say when they reset (there's nothing to upgrade to).
  const topPlan = useIsTopPlan();
  // Signed-in users whose plan has no attachments are asked to upgrade instead of picking files.
  const filesLocked = !isGuest && me.data !== undefined && !me.data.features.attachments;
  const names = new Map<string, string>([[CODE_MODEL_ID, t("modeCode")], ...(models.data?.models ?? []).map((m) => [m.id, m.name] as [string, string])]);
  // Images work when the chosen model reads them, or when they can go to an image-reading model.
  const chosen = models.data?.models.find((m) => m.id === modelId);
  const imageMode: ImageMode = chosen?.capabilities.includes("vision") || models.data?.images === "yes" ? "yes" : "no";

  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [blocker, setBlocker] = useState<Blocker | null>(null);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<PendingFile[]>([]);
  /** The "+" tool switched on for the next messages (stays on until turned off, like Claude's). */
  const [tool, setTool] = useState<ChatTool | null>(null);
  const [streaming, setStreaming] = useState(false);
  const ownConvRef = useRef<string | null>(null); // conversation this screen is writing to
  const abortRef = useRef<AbortController | null>(null);
  // Incognito files live only in this tab: released when the chat closes.
  const madeUrls = useRef<string[]>([]);
  useEffect(() => () => madeUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const keepUrl = (u: string) => (madeUrls.current.push(u), u);
  // Files uploaded from this composer share a draft id until the message is sent (the API counts them).
  const draftRef = useRef(newDraftId());
  // Chips removed while still uploading: their upload is deleted once it finishes.
  const removedRef = useRef(new Set<string>());
  // Guest chats live only in this tab (the server never stores them), so each request carries the chat so far.
  const messagesRef = useRef<UIMessage[]>(messages);
  messagesRef.current = messages;

  // Switching chats: reset, unless the URL changed because our own new chat got its id.
  useEffect(() => {
    if (id && id === ownConvRef.current) return;
    abortRef.current?.abort();
    ownConvRef.current = null;
    setMessages([]);
    setBlocker(null);
    setTool(null);
  }, [id]);

  const conv = useConversation(id && id !== ownConvRef.current ? id : undefined);
  useEffect(() => {
    if (conv.data && conv.data.conversation.id === id && ownConvRef.current !== id)
      setMessages(conv.data.messages.filter((m) => agentShown(m) !== null).map(toUI));
  }, [conv.data, id]);

  // Opening a saved chat picks the model it was last using (when the plan still has it); after that the
  // user's own choice stands.
  const modelSyncedFor = useRef<string | null>(null);
  useEffect(() => {
    const saved = conv.data?.conversation;
    if (!saved || saved.id !== id || !models.data || modelSyncedFor.current === id) return;
    modelSyncedFor.current = id;
    if (saved.modelId && models.data.models.some((m) => m.id === saved.modelId && !m.locked)) setModelId(saved.modelId);
  }, [conv.data, id, models.data, setModelId]);

  // A code chat opened at /c/… (or a chat at /code/…) moves to its own workspace.
  useEffect(() => {
    const saved = conv.data?.conversation;
    if (saved && saved.id === id && saved.mode !== mode) navigate(chatPath(saved.mode, saved.id), { replace: true });
  }, [conv.data, id, mode, navigate]);

  // Each new chat starts with the user's default model, when they've picked one and their plan has it.
  // In the Code workspace, Max users start on the Code effort; everyone else on the effort they last used there.
  const defaultEffort = isCode ? CODE_MODEL_ID : (me.data?.preferences.defaultEffort ?? null);
  const defaultFor = useRef<string | null>(null);
  useEffect(() => {
    if (id || !defaultEffort || !models.data || defaultFor.current === location.key) return;
    defaultFor.current = location.key;
    if (models.data.models.some((m) => m.id === defaultEffort && usable(m))) setModelId(defaultEffort);
  }, [id, defaultEffort, models.data, location.key, setModelId]);

  // Keep the newest text in view while the user is near the bottom.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Opened from Search chats (?m=<message>): once that message is shown, scroll to it and mark it briefly.
  const [params, setParams] = useSearchParams();
  const jumpTo = params.get("m");
  useEffect(() => {
    if (!jumpTo || !messages.some((x) => x.id === jumpTo)) return;
    const timer = setTimeout(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(jumpTo)}"]`);
      if (!el) return;
      stick.current = false;
      el.scrollIntoView({ block: "center" });
      el.classList.add("ak-found");
      setTimeout(() => el.classList.remove("ak-found"), 2_400);
      setParams(
        (p) => {
          p.delete("m");
          return p;
        },
        { replace: true },
      );
    }, 120);
    return () => clearTimeout(timer);
  }, [jumpTo, messages, setParams]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current && messages.length > 0) el.scrollTop = el.scrollHeight;
  }, [messages, blocker]);

  const patchLast = (patch: (m: UIMessage) => UIMessage) =>
    setMessages((ms) => (ms.length && ms[ms.length - 1]!.role === "assistant" ? [...ms.slice(0, -1), patch(ms[ms.length - 1]!)] : ms));

  // 👍 / 👎 (saved replies) and Report a bug (every reply).
  const [reporting, setReporting] = useState<BugTarget | null>(null);
  const saved = !isGuest && !incognito;
  const rate = async (messageId: string, thumb: "up" | "down" | null, reason?: DownReason) => {
    setMessages((ms) => ms.map((x) => (x.id === messageId ? { ...x, rating: thumb ?? undefined } : x)));
    try {
      await api(`/api/messages/${encodeURIComponent(messageId)}/rating`, { method: "PUT", body: { thumb, ...(reason ? { reason } : {}) } });
    } catch (err) {
      toast.show((err as Error).message, "red");
    }
  };
  const replyActions = (m: UIMessage): ReplyActions | undefined => {
    if (m.role !== "assistant" || m.status === "streaming") return undefined;
    // A reply only has its real id once the server sent it ("a-…" until then).
    const real = !m.id.startsWith("a-");
    return {
      rateable: saved && real && m.status === "done" && Boolean(m.content),
      onRate: (thumb, reason) => void rate(m.id, thumb, reason),
      onReport: () => {
        const upTo = messages.slice(0, messages.findIndex((x) => x.id === m.id) + 1);
        setReporting({
          conversationId: saved ? (id ?? null) : null,
          messageId: real ? m.id : null,
          // Not saved (guest, incognito): what's on the screen, up to this reply.
          ...(saved ? {} : { transcript: upTo.filter((x) => x.content).map((x) => ({ role: x.role, content: x.content.slice(0, 8000) })) }),
          ...(m.status === "error" ? { errorText: m.error || t("genericError") } : {}),
        });
      },
    };
  };
  const bugDialog = <BugReportDialog target={reporting} onClose={() => setReporting(null)} />;

  /** The API's "no" for a file, as a friendly message (limits are never spelled out). */
  const fileError = useCallback(
    (err: unknown, name: string) => {
      const e = err instanceof ApiError ? err : null;
      switch (e?.code) {
        case "file_too_large":
          return toast.show(t("fileTooLarge", { name }), "red");
        case "too_many_files":
          return toast.show(t("fileTooMany"), "red");
        case "file_type_not_allowed":
          return toast.show(t("fileTypeNotAllowed", { name }), "red");
        case "file_unreadable":
          return toast.show(t("fileUnreadable", { name }), "red");
        case "rate_limited":
          return toast.show(t("filesTooFast"), "red");
        case "storage_unavailable":
          return toast.show(t("filesUnavailable"), "red");
        case "phone_required":
          return setBlocker({ kind: "phone" });
        case "forbidden":
          if (e.signupRequired) return setBlocker({ kind: "filesSignup" });
          if (e.extra.upgrade === true) return setBlocker({ kind: "filesPlan" });
          break;
      }
      toast.show(t("fileUploadFailed", { name }), "red");
    },
    [t, toast],
  );

  const send = useCallback(
    async (text: string, picked: PendingFile[]) => {
      const content = text.trim();
      if ((!content && !picked.length) || streaming || !modelId) return;
      if (picked.some((f) => f.status === "uploading")) return toast.show(t("filesUploading"), "red");
      if (tool === "image" && picked.length) return toast.show(t("imageNoFiles"), "red");
      const sentTool = tool ?? undefined;
      const attachmentIds = picked.flatMap((f) => (f.info ? [f.info.id] : []));
      setBlocker(null);
      setInput("");
      setFiles([]);
      stick.current = true;
      const modelName = names.get(modelId);
      // Guests: the chat so far (their chats are never stored, so each message carries it).
      const history =
        isGuest || incognito
          ? messagesRef.current
              .filter((m) => m.content && m.status !== "error")
              .slice(-GUEST_HISTORY_LIMIT)
              .map((m) => ({
                role: m.role,
                content: m.content.slice(0, 32_000),
              }))
          : undefined;
      // Incognito files are deleted after the reply, so their chips can't be downloaded later.
      const sentFiles: MessageFile[] = picked.map((f) => ({
        key: f.key,
        id: incognito ? undefined : f.info?.id,
        name: f.name,
        bytes: f.bytes,
        kind: f.kind,
        preview: f.preview,
      }));
      setMessages((ms) => [
        ...ms,
        {
          id: `u-${Date.now()}`,
          role: "user",
          content,
          files: sentFiles.length ? sentFiles : undefined,
        },
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: "",
          modelName,
          status: "streaming",
          tool: sentTool,
          prompt: content,
        },
      ]);
      setStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      /** Puts the message and its files back in the composer. */
      const giveBack = () => {
        setMessages((ms) => ms.slice(0, -1));
        setInput(content);
        setFiles(picked);
      };

      try {
        if (!hasSession) {
          await ensureSession(); // first message from a visitor starts a guest session
          await qc.invalidateQueries();
        }
        await streamChat(
          {
            mode,
            modelId,
            content,
            ...(sentTool ? { tool: sentTool } : {}),
            ...(attachmentIds.length ? { attachmentIds } : {}),
            ...(isGuest || incognito ? { history } : { conversationId: ownConvRef.current ?? id }),
            ...(incognito ? { incognito: true } : {}),
          },
          {
            signal: controller.signal,
            onEvent: (e) => {
              if (e.type === "meta") {
                // The reply's real id: 👍 / 👎 and bug reports refer to it.
                patchLast((m) => ({ ...m, id: e.messageId }));
                if (!e.conversationId) return; // guest: nothing saved, stay on /chat
                if (!id && !ownConvRef.current) {
                  ownConvRef.current = e.conversationId;
                  navigate(chatPath(mode, e.conversationId), { replace: true });
                } else ownConvRef.current = e.conversationId;
              } else if (e.type === "notice") patchLast((m) => ({ ...m, notices: e.notices }));
              else if (e.type === "image") patchLast((m) => ({ ...m, files: [toFile(e.attachment)] }));
              else if (e.type === "file") {
                const made: MadeFile = e.attachment
                  ? { file: toFile(e.attachment), note: e.note }
                  : e.inline
                    ? {
                        blob: {
                          url: keepUrl(blobUrl(e.inline.data, e.inline.mime)),
                          name: e.inline.name,
                          bytes: e.inline.bytes,
                        },
                        note: e.note,
                      }
                    : { note: "failed" };
                patchLast((m) => ({
                  ...m,
                  outputs: { ...m.outputs, [e.name]: made },
                }));
              } else if (e.type === "sources") patchLast((m) => ({ ...m, sources: e.sources }));
              else if (e.type === "delta") patchLast((m) => ({ ...m, content: m.content + e.text }));
              else if (e.type === "thinking") patchLast((m) => ({ ...m, thinking: true }));
              else if (e.type === "done") {
                patchLast((m) => ({
                  ...m,
                  status: e.finishReason === "aborted" ? "stopped" : "done",
                }));
                // The usage after this reply comes with it: the meters move at once (the refetch below confirms).
                if (e.allowance) qc.setQueryData<MeResponse>(["me"], (me) => (me ? { ...me, usage: e.allowance! } : me));
              } else if (e.type === "error") patchLast((m) => ({ ...m, status: "error", error: e.message }));
            },
          },
        );
        patchLast((m) => (m.status === "streaming" ? { ...m, status: "done" } : m));
        if (attachmentIds.length) draftRef.current = newDraftId(); // those files now belong to the message
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          patchLast((m) => ({ ...m, status: "stopped" }));
        } else {
          // Nothing was answered: drop the empty reply and explain what to do next.
          setMessages((ms) => (ms.at(-1)?.role === "assistant" && !ms.at(-1)?.content ? ms.slice(0, -1) : ms));
          const e = err instanceof ApiError ? err : new ApiError(0, "internal", t("genericError"));
          const withFiles = picked.length > 0;
          if (e.code === "rate_limited") {
            giveBack();
            toast.show(t("tooFast"), "red");
          } else if (sentTool && e.code === "tool_limit") {
            giveBack();
            setBlocker(Number(e.extra.limit) === 0 ? { kind: "toolPlan", tool: sentTool } : { kind: "toolLimit", tool: sentTool, resetsAt: e.resetsAt });
          } else if (sentTool && e.code === "tool_unavailable") {
            giveBack();
            toast.show(t("toolUnavailable", { tool: toolName(sentTool) }), "red");
          } else if (sentTool && e.code === "forbidden" && e.signupRequired) {
            giveBack();
            setBlocker({ kind: "toolSignup", tool: sentTool });
          } else if (withFiles && (e.code === "too_many_files" || e.code === "file_too_large" || e.code === "storage_unavailable" || e.code === "forbidden")) {
            giveBack();
            fileError(e, picked[0]!.name);
          } else if (withFiles && e.code === "bad_request") {
            // e.g. a file was removed in another tab: keep the text, drop the files.
            giveBack();
            setFiles([]);
            draftRef.current = newDraftId();
            toast.show(t("filesGone"), "red");
          } else if (withFiles && e.code === "upstream_error" && e.status === 400) {
            giveBack();
            toast.show(e.message, "red");
          } else if (e.code === "limit_reached") setBlocker(e.signupRequired ? { kind: "guestLimit" } : { kind: "limit", resetsAt: e.resetsAt });
          else if (e.code === "model_locked") {
            qc.invalidateQueries({ queryKey: ["models"] }); // the plan changed: the menu shows the lock again
            setBlocker(e.signupRequired ? { kind: "guestLocked", model: modelName ?? "" } : { kind: "locked", model: modelName ?? "" });
          } else if (e.code === "phone_required") setBlocker({ kind: "phone" });
          else setBlocker({ kind: "busy", retry: content, files: picked });
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
        qc.invalidateQueries({ queryKey: ["me"] });
        qc.invalidateQueries({ queryKey: ["conversations"] });
      }
    },
    // names is rebuilt each render from the models list and language; its inputs are listed instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streaming, modelId, mode, models.data, lang, hasSession, isGuest, id, qc, navigate, t, toast, fileError, tool],
  );

  const retry = (content: string, picked: PendingFile[]) => {
    setMessages((ms) => (ms.at(-1)?.role === "user" ? ms.slice(0, -1) : ms));
    void send(content, picked);
  };

  /** Picked, pasted or dropped files, uploaded right away (a few at a time). Guests can't attach anything: they're asked to sign up. */
  const addFiles = async (list: File[]) => {
    if (!list.length) return;
    const isImage = (f: File) => f.type.startsWith("image/");
    if (isGuest) return setBlocker({ kind: "filesSignup" });
    if (filesLocked) return setBlocker({ kind: "filesPlan" });

    const entries = list.map((file) => ({ file, key: crypto.randomUUID() }));
    setFiles((xs) => [
      ...xs,
      ...entries.map(({ file, key }): PendingFile => ({
        key,
        name: file.name,
        bytes: file.size,
        kind: isImage(file) ? "IMAGE" : "OTHER",
        preview: isImage(file) ? URL.createObjectURL(file) : undefined,
        status: "uploading",
      })),
    ]);
    let next = 0;
    let saidTooMany = false;
    const worker = async () => {
      while (next < entries.length) {
        const { file, key } = entries[next++]!;
        try {
          // Photos are shrunk first; formats the browser can't open go as they are.
          const upload = isImage(file) ? await shrinkImageFile(file).catch(() => file) : file;
          const info = await uploadAttachment(upload, draftRef.current);
          if (removedRef.current.has(key)) {
            removeAttachment(info.id);
            continue;
          }
          setFiles((xs) =>
            xs.map((x) =>
              x.key === key
                ? {
                    ...x,
                    info,
                    name: info.name,
                    bytes: info.bytes,
                    kind: info.kind,
                    status: "ready",
                  }
                : x,
            ),
          );
        } catch (err) {
          setFiles((xs) => {
            const gone = xs.find((x) => x.key === key);
            if (gone?.preview?.startsWith("blob:")) URL.revokeObjectURL(gone.preview);
            return xs.filter((x) => x.key !== key);
          });
          if (err instanceof ApiError && err.code === "too_many_files") {
            if (saidTooMany) continue;
            saidTooMany = true;
          }
          if (!removedRef.current.has(key)) fileError(err, file.name);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  const toolName = (x: ChatTool) => (x === "image" ? t("createImage") : t("webSearch"));
  /** The tools in the + menu; hidden while they aren't set up (admins see a hint). The Code workspace has no Create image. */
  // Create image isn't in the Code workspace or incognito chats.
  const menuTools: MenuTool[] = (isCode || incognito ? (["search"] as const) : (["image", "search"] as const)).flatMap((x): MenuTool[] => {
    const status = me.data?.tools?.[x];
    const isAdmin = me.data?.user.role === "admin";
    if (isGuest) return []; // guests don't see the tools (they need a free account)
    if (!status?.available && !isAdmin) return [];
    const left = status ? Math.max(0, status.limit - status.used) : 0;
    const hint = !status?.available ? t("toolSetup") : status.limit === 0 ? t("toolUpgrade") : left === 0 ? t("toolNoneLeft") : undefined;
    return [
      {
        id: x,
        label: toolName(x),
        icon: x === "image" ? "spark" : "globe",
        checked: tool === x,
        hint,
        onSelect: () => {
          if (tool === x) return setTool(null);
          if (!status?.available) return toast.show(t("toolUnavailable", { tool: toolName(x) }), "red");
          if (status.limit === 0) return setBlocker({ kind: "toolPlan", tool: x });
          if (left === 0)
            return setBlocker({
              kind: "toolLimit",
              tool: x,
              resetsAt: status.resetsAt,
            });
          setBlocker(null);
          setTool(x);
        },
      },
    ];
  });

  const removeFile = (key: string) => {
    removedRef.current.add(key);
    setFiles((xs) => {
      const f = xs.find((x) => x.key === key);
      if (f?.info) removeAttachment(f.info.id);
      if (f?.preview?.startsWith("blob:")) URL.revokeObjectURL(f.preview);
      return xs.filter((x) => x.key !== key);
    });
  };

  const empty = messages.length === 0 && !conv.isFetching;
  const title = id ? (conversations.data?.find((c) => c.id === id)?.title ?? conv.data?.conversation.title ?? "") : "";

  // Guests' chats are never saved anyway: incognito is for signed-in users.
  if (incognito && !sessionPending && (!hasSession || me.data?.user.isGuest)) return <Navigate to="/" replace />;
  const leaveIncognito = () => {
    if (messages.length && !confirm(t("leaveIncognitoConfirm"))) return;
    abortRef.current?.abort();
    navigate("/");
  };

  const composer = (centered: boolean) => (
    <Composer
      centered={centered}
      dashed={incognito}
      value={input}
      onChange={setInput}
      files={files}
      imageWarning={imageMode !== "yes" && !isGuest && files.some((f) => f.kind === "IMAGE")}
      onAddFiles={addFiles}
      onRemoveFile={removeFile}
      tool={tool}
      toolLabel={tool ? toolName(tool) : null}
      onClearTool={() => setTool(null)}
      menuTools={menuTools}
      onAttachLocked={isGuest ? () => setBlocker({ kind: "filesSignup" }) : filesLocked ? () => setBlocker({ kind: "filesPlan" }) : null}
      onSend={() => send(input, files)}
      onStop={() => abortRef.current?.abort()}
      streaming={streaming}
      disabled={!modelId}
      note={showGuest ? t("guestNotSaved") : null}
      placeholder={isCode ? t("codePlaceholder") : t("composerPlaceholder")}
      picker={
        models.data && (
          <ModelPicker
            models={models.data.models}
            value={modelId}
            onChange={setModelId}
            isGuest={isGuest}
            // The Code effort says which plan has it ("Max only"), for guests too.
            lockedNote={(m) =>
              m.id === CODE_MODEL_ID
                ? t("planOnly", {
                    plan: me.data?.features.codePlan?.name ?? "Max",
                  })
                : undefined
            }
            onLocked={(m) => (isGuest ? navigate("/signup") : navigate(`/upgrade?model=${m.id}`))}
          />
        )
      }
    />
  );

  // Incognito: like Claude's, the whole window with only × to leave; the message box sits in the middle
  // until the first message.
  if (incognito) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-page">
        {bugDialog}
        <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line px-3 md:px-6">
          <Icon name="ghost" size={2} className="text-ink" />
          <h1 className="caps text-ink">{t("incognito")}</h1>
          <IconButton icon="close" label={t("leaveIncognito")} onClick={leaveIncognito} className="ml-auto hover:!text-red" />
        </header>
        {empty && !blocker ? (
          <div className="dot-grid flex min-h-0 flex-1 flex-col items-center justify-center gap-8 overflow-y-auto px-4 py-10">
            <div className="flex flex-col items-center gap-6 text-ink">
              <PixelArt rows={GHOST_ART} size={5} label={t("incognito")} />
              <Headline soft={t("incognitoSoft")} italic={t("incognitoItalic")} size="xl" className="text-center" />
            </div>
            <div className="w-full max-w-3xl">{composer(true)}</div>
            <p className="max-w-md text-center text-sm text-ink-2">
              {t("incognitoNote")}{" "}
              <Link to="/privacy" className="text-ink underline underline-offset-4 hover:text-red">
                {t("learnMore")}
              </Link>
            </p>
          </div>
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
              className="min-h-0 flex-1 overflow-y-auto"
            >
              <div className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-8 md:px-6">
                {messages.map((m) => (
                  <div key={m.id} data-message-id={m.id}>
                    <MessageView m={m.modelName || !m.modelId ? m : { ...m, modelName: names.get(m.modelId) }} actions={replyActions(m)} />
                  </div>
                ))}
                {blocker && <BlockerView blocker={blocker} onRetry={retry} resetsIn={(iso) => fmtUntil(iso, lang)} toolName={toolName} topPlan={topPlan} />}
              </div>
            </div>
            {composer(false)}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {bugDialog}
      {/* Top bar: menu (phones), the chat's title, and on the right the incognito switch (Chat) or a label. */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3 md:px-6">
        <IconButton icon="menu" label="Menu" onClick={onOpenMenu} className="md:hidden" />
        <h1 className="min-w-0 truncate text-sm text-ink-2">{title}</h1>
        {accountLoading ? (
          <span className="ml-auto" />
        ) : isGuest ? (
          <span className="caps ml-auto shrink-0 text-red">{t("guestMode")}</span>
        ) : isCode ? (
          <span className="caps ml-auto shrink-0 text-ink-2">{me.data?.plan.name}</span>
        ) : (
          <IconButton icon="ghost" label={t("incognitoStart")} onClick={() => navigate("/incognito")} className="ml-auto" />
        )}
        <IconButton icon="plus" label={isCode ? t("newCodeChat") : t("newChat")} onClick={() => navigate(chatPath(mode))} className="md:hidden" />
      </header>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {/* A prompt (sign up, upgrade…) replaces the welcome screen, so it shows in a new chat too. */}
        {empty && !blocker ? (
          <Welcome
            mode={mode}
            name={isGuest ? "" : (me.data?.user.name ?? "")}
            isGuest={showGuest}
            pending={accountLoading}
            onPick={(p) => setInput(p)}
            composer={composer(true)}
          />
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-8 px-4 py-8 md:px-6">
            {messages.map((m) => (
              <div key={m.id} data-message-id={m.id}>
                <MessageView m={m.modelName || !m.modelId ? m : { ...m, modelName: names.get(m.modelId) }} actions={replyActions(m)} />
              </div>
            ))}
            {blocker && <BlockerView blocker={blocker} onRetry={retry} resetsIn={(iso) => fmtUntil(iso, lang)} toolName={toolName} topPlan={topPlan} />}
          </div>
        )}
      </div>

      {/* A new chat has its box in the middle (in the welcome); it docks here from the first message. */}
      {!(empty && !blocker) && composer(false)}
    </div>
  );
}

/** "Good morning" … "Good evening" by the hour on this device. */
function greeting(t: ReturnType<typeof useI18n>["t"], hour = new Date().getHours()): string {
  if (hour >= 5 && hour < 12) return t("greetMorning");
  if (hour >= 12 && hour < 15) return t("greetNoon");
  if (hour >= 15 && hour < 18) return t("greetAfternoon");
  return t("greetEvening");
}

/**
 * A new chat: the art, a headline (a greeting with the user's first name; guests get the brand line and
 * "no sign-up needed"), the message box in the middle and compact suggestions under it. A suggestion puts
 * its full example in the box (shown on hover) to edit or send.
 */
function Welcome({
  mode,
  name,
  isGuest,
  pending,
  onPick,
  composer,
}: {
  mode: ChatMode;
  name: string;
  isGuest: boolean;
  /** The account is still loading: the headline keeps its space but isn't shown yet. */
  pending?: boolean;
  onPick: (prompt: string) => void;
  composer: ReactNode;
}) {
  const { t } = useI18n();
  const code = mode === "code";
  const suggestions: Array<{ label: string; prompt: string; icon: IconName }> = code
    ? [
        { label: t("sugDebug"), prompt: t("sugDebugPrompt"), icon: "alert" },
        {
          label: t("sugExplain"),
          prompt: t("sugExplainPrompt"),
          icon: "chat",
        },
        { label: t("sugBuild"), prompt: t("sugBuildPrompt"), icon: "bolt" },
        { label: t("sugQuery"), prompt: t("sugQueryPrompt"), icon: "file" },
      ]
    : [
        { label: t("sugWrite"), prompt: t("sugWritePrompt"), icon: "pencil" },
        { label: t("sugLearn"), prompt: t("sugLearnPrompt"), icon: "bulb" },
        { label: t("sugCode"), prompt: t("sugCodePrompt"), icon: "code" },
        { label: t("sugPlan"), prompt: t("sugPlanPrompt"), icon: "clock" },
      ];
  const first = name.trim().split(/\s+/)[0] ?? "";
  const [soft, italic] = code ? [t("codeSoft"), t("codeItalic")] : first ? [greeting(t), t("greetName", { name: first })] : [t("heroSoft"), t("heroItalic")];
  const body = code ? t("codeBody") : isGuest ? t("heroBody") : null;
  return (
    <div className="dot-grid flex min-h-full flex-col px-4 md:px-6">
      <div className="flex flex-1 flex-col items-center justify-center gap-8 py-10">
        <div className="flex flex-col items-center gap-6 text-ink">
          <div className="flex items-end justify-center gap-6">
            <PixelArt rows={PERSON} size={5} />
            <PixelArt rows={["...", ".r.", "...", ".r.", "..."]} size={5} className="mb-10" />
            {/* The code sign and the mascot are both about 70px tall, so both welcome screens line up. */}
            {code ? <PixelArt rows={CODE_ART} size={5} label={t("codeWorkspace")} /> : <BrandMark height={70} label="AiKhane" />}
          </div>
          <div className="flex flex-col items-center gap-3">
            <Headline soft={soft} italic={italic} size="lg" className={cx("text-center", pending && "invisible")} />
            {body && !pending && <p className="max-w-lg text-center text-sm text-ink-2">{body}</p>}
          </div>
        </div>
        <div className="flex w-full max-w-3xl flex-col items-center gap-4">
          {composer}
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-center">
            {suggestions.map((s) => (
              <button
                key={s.label}
                data-suggestion
                onClick={() => onPick(s.prompt)}
                title={s.prompt}
                className="group caps inline-flex items-center justify-center gap-2 border border-line bg-page px-3 py-2 text-ink-2 hover:border-red hover:text-red focus-visible:outline-2 focus-visible:outline-red"
              >
                <Icon name={s.icon} size={2} className="text-muted group-hover:text-red" />
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="caps pb-4 text-center text-muted">{t("disclaimer")}</p>
    </div>
  );
}

/** Under a reply: 👍 / 👎 (saved replies only) and Report a bug. */
interface ReplyActions {
  rateable: boolean;
  onRate: (thumb: "up" | "down" | null, reason?: DownReason) => void;
  onReport: () => void;
}

const DOWN_LABEL: Record<DownReason, MessageKey> = {
  wrong: "downWrong",
  unhelpful: "downUnhelpful",
  format: "downFormat",
  language: "downLanguage",
  unsafe: "downUnsafe",
  other: "downOther",
};

/** A small square icon button under a reply; red when it's the person's pick. */
function ReplyButton({ icon, label, pressed, onClick }: { icon: IconName; label: string; pressed?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      {...(pressed !== undefined ? { "aria-pressed": pressed } : {})}
      className={cx(
        "inline-flex size-8 items-center justify-center hover:bg-sunken focus-visible:outline-2 focus-visible:outline-red",
        pressed ? "text-red" : "text-muted hover:text-ink",
      )}
    >
      <Icon name={icon} size={2} />
    </button>
  );
}

function MessageView({ m, actions }: { m: UIMessage; actions?: ReplyActions }) {
  const { t } = useI18n();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  /** After 👎: the optional "what was wrong?" choices. */
  const [askWhy, setAskWhy] = useState(false);

  if (m.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <Label className="text-muted">{t("you")}</Label>
        {m.files?.length ? (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
            {m.files.map((f, i) =>
              f.kind === "IMAGE" && !f.expired ? <MessageImage key={f.key} f={f} alt={t("imageAlt", { n: String(i + 1) })} /> : <FileChip key={f.key} f={f} />,
            )}
          </div>
        ) : null}
        {m.content && <div className="max-w-[85%] bg-ink px-4 py-3 whitespace-pre-wrap text-page">{m.content}</div>}
      </div>
    );
  }

  // Pictures made with Create image (a reply's other files show as cards where the model wrote them).
  const pictures = (m.files ?? []).filter((f) => f.kind === "IMAGE");
  const copy = async () => {
    await navigator.clipboard?.writeText(replyWithoutFiles(m.content));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Icon name="logo" size={2} />
        <Label className="text-ink">AiKhane{m.modelName ? ` · ${m.modelName}` : ""}</Label>
      </div>

      {m.notices?.length ? <Notices notices={m.notices} /> : null}

      {m.thinking && m.content ? (
        <span className="caps inline-flex items-center gap-1.5 text-muted">
          <Icon name="check" size={2} /> {t("thinkingComplete")}
        </span>
      ) : null}

      {pictures.length ? (
        <div className="flex flex-wrap gap-3">
          {pictures.map((f) => (
            <MadeImage key={f.key} f={f} alt={t("imageAltMade", { prompt: m.prompt ?? "" })} />
          ))}
        </div>
      ) : null}

      {m.content ? (
        <div className="flex flex-col">
          {splitReply(m.content).map((part, i) =>
            "text" in part ? (
              part.text.trim() ? (
                <Markdown key={i} text={part.text} />
              ) : null
            ) : (
              <FileCard key={i} block={part.file} made={m.outputs?.[part.file.name] ?? storedFor(part.file, m.files)} replying={m.status === "streaming"} />
            ),
          )}
          {m.status === "streaming" && <span className="typing-cursor" aria-hidden />}
        </div>
      ) : m.status === "streaming" && !m.files?.length ? (
        <span className="caps inline-flex items-center gap-2 text-ink-2">
          {m.tool === "image" ? t("makingImage") : m.thinking ? t("reasoning") : m.tool === "search" ? t("searchingWeb") : t("thinking")} <PixelLoader />
        </span>
      ) : null}

      {m.sources?.length ? <Sources sources={m.sources} /> : null}

      {m.status === "error" && <p className="text-sm text-red">{m.error || t("genericError")}</p>}
      {m.status === "stopped" && <Label className="text-muted">{t("stopped")}</Label>}
      {m.status !== "streaming" && (m.content || actions) && (
        <div className="flex flex-wrap items-center gap-1">
          {m.content && (
            <button onClick={copy} className="caps mr-1 inline-flex items-center gap-1.5 px-1 py-1 text-muted hover:text-ink">
              <Icon name={copied ? "check" : "copy"} size={2} /> {copied ? t("copied") : t("copy")}
            </button>
          )}
          {actions?.rateable && (
            <>
              <ReplyButton
                icon="thumbUp"
                label={t("rateGood")}
                pressed={m.rating === "up"}
                onClick={() => (setAskWhy(false), actions.onRate(m.rating === "up" ? null : "up"))}
              />
              <ReplyButton
                icon="thumbDown"
                label={t("rateBad")}
                pressed={m.rating === "down"}
                onClick={() => {
                  if (m.rating === "down") return (setAskWhy(false), actions.onRate(null));
                  actions.onRate("down");
                  setAskWhy(true);
                }}
              />
            </>
          )}
          {actions && <ReplyButton icon="flag" label={t("reportBug")} onClick={actions.onReport} />}
        </div>
      )}
      {askWhy && m.rating === "down" && actions && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="caps mr-1 text-muted">{t("rateWhy")}</span>
          {DOWN_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                actions.onRate("down", r);
                setAskWhy(false);
                toast.show(t("rateThanks"));
              }}
              className="caps border border-line-strong px-2.5 py-1.5 text-ink-2 hover:border-ink hover:text-ink focus-visible:outline-2 focus-visible:outline-red"
            >
              {t(DOWN_LABEL[r])}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A file the model made, where it wrote it in the reply: "Writing…" while the block streams, "Making the
 * file…" while the server builds it, then its name, type and size with Download. When it couldn't be made,
 * the contents can still be copied.
 */
function FileCard({ block, made, replying }: { block: FileBlock; made?: MadeFile; replying: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const name = made?.file?.name ?? made?.blob?.name ?? block.name;
  const type = outputType(name);
  const ready = Boolean(made?.file || made?.blob);
  const expired = Boolean(made?.file?.expired);
  const failed = !ready && (made?.note === "failed" || (!replying && block.closed));
  const download = () => {
    if (made?.blob) {
      const a = document.createElement("a");
      a.href = made.blob.url;
      a.download = made.blob.name;
      a.click();
    } else if (made?.file?.id) downloadAttachment(made.file.id, made.file.name).catch(() => toast.show(t("genericError"), "red"));
  };
  const copyContents = async () => {
    await navigator.clipboard?.writeText(block.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const bytes = made?.file?.bytes ?? made?.blob?.bytes;
  return (
    <div data-file-card className="my-2 flex flex-col gap-1.5">
      <div className={cx("flex max-w-md items-center gap-3 border bg-surface px-3 py-2.5", failed ? "border-red" : "border-line-strong")}>
        <Icon name="file" size={3} className="shrink-0 text-ink-2" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-ink" title={name}>
            {name}
          </span>
          <span className="text-xs text-ink-2">
            {!block.closed
              ? t("fileWriting")
              : ready
                ? expired
                  ? t("fileExpired")
                  : `${type?.label ?? fileExtension(name)}${bytes ? ` · ${fmtBytes(bytes)}` : ""}`
                : failed
                  ? t("fileNotMade")
                  : t("fileMaking")}
          </span>
        </span>
        {(!block.closed || (!ready && !failed)) && <PixelLoader />}
        {ready && !expired && (
          <button onClick={download} className="caps inline-flex shrink-0 items-center gap-1.5 bg-ink px-2.5 py-1.5 text-page hover:opacity-90">
            {t("download")}
          </button>
        )}
        {failed && (
          <button
            onClick={copyContents}
            className="caps inline-flex shrink-0 items-center gap-1.5 border border-line-strong px-2.5 py-1.5 text-ink hover:bg-sunken"
          >
            <Icon name={copied ? "check" : "copy"} size={2} /> {copied ? t("copied") : t("copyContents")}
          </button>
        )}
      </div>
      {made?.note === "pdf_fallback" && <p className="text-xs text-ink-2">{t("pdfFallbackNote")}</p>}
    </div>
  );
}

/** What happened to files the model couldn't use as they were. */
function Notices({ notices }: { notices: ChatNotice[] }) {
  const { t } = useI18n();
  const text = (n: ChatNotice) => {
    const name = n.file ?? "";
    switch (n.code) {
      case "images_not_read":
        return t("noticeImagesNotRead");
      case "images_locked":
        return t("noticeImagesLocked");
      case "images_signup":
        return t("noticeImagesSignup");
      case "no_text":
        return t("noticeNoText", { name });
      case "not_readable":
        return t("noticeNotReadable", { name });
      case "cut":
        return t("noticeCut", { name });
      case "expired":
        return t("noticeExpired", { name });
      case "search_limit":
        return t("noticeSearchLimit");
      case "search_failed":
        return t("noticeSearchFailed");
      case "search_off":
        return t("noticeSearchOff");
      case "files_signup":
        return t("noticeFilesSignup");
    }
  };
  return (
    <ul className="flex flex-col gap-1 border-l-2 border-line pl-3" aria-label="Notes about your files">
      {notices.map((n, i) => (
        <li key={i} className="text-sm text-ink-2">
          {text(n)}
          {n.code === "images_locked" && (
            <>
              {" "}
              <Link to="/upgrade" className="text-ink underline underline-offset-2">
                {t("upgrade")}
              </Link>
            </>
          )}
          {(n.code === "images_signup" || n.code === "files_signup") && (
            <>
              {" "}
              <Link to="/signup" className="text-ink underline underline-offset-2">
                {t("signUpFree")}
              </Link>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function MessageImage({ f, alt }: { f: MessageFile; alt: string }) {
  const saved = useAttachmentUrl(f.preview ? null : (f.id ?? null));
  const src = f.preview ?? saved;
  return src ? (
    <img src={src} alt={alt} className="max-h-48 min-h-16 max-w-60 min-w-16 border border-line object-cover" />
  ) : (
    <span role="img" aria-label={alt} className="size-24 animate-pulse border border-line bg-surface" />
  );
}

/** A picture made with Create image: shown large, opens full size, with a download button. */
function MadeImage({ f, alt }: { f: MessageFile; alt: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const src = useAttachmentUrl(f.expired ? null : (f.id ?? null));
  if (f.expired) return <FileChip f={f} />;
  return (
    <figure className="flex flex-col gap-1.5">
      {src ? (
        <a href={src} target="_blank" rel="noopener noreferrer" className="block">
          <img src={src} alt={alt} className="w-full max-w-md border border-line" />
        </a>
      ) : (
        <span role="img" aria-label={alt} className="aspect-square w-72 max-w-full animate-pulse border border-line bg-surface" />
      )}
      <button
        type="button"
        onClick={() => downloadAttachment(f.id!, f.name).catch(() => toast.show(t("genericError"), "red"))}
        className="caps self-start px-1 py-1 text-muted hover:text-ink"
      >
        {t("download")}
      </button>
    </figure>
  );
}

/** Web search: the pages the reply used, numbered like its [1] [2] citations. */
function Sources({ sources }: { sources: WebSource[] }) {
  const { t } = useI18n();
  const host = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-muted">{t("sources")}</Label>
      <ol className="flex flex-col gap-1">
        {sources.map((s, i) => (
          <li key={s.url} className="flex min-w-0 items-baseline gap-2 text-sm">
            <span className="caps shrink-0 text-muted">[{i + 1}]</span>
            <a
              href={s.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="min-w-0 truncate text-ink underline-offset-2 hover:underline"
              title={s.title}
            >
              {s.title}
            </a>
            <span className="shrink-0 text-xs text-muted">{host(s.url)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A sent file: name, type and size; click to download (when it's saved and not expired). */
function FileChip({ f }: { f: MessageFile }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const canOpen = Boolean(f.id) && !f.expired;
  const body = (
    <>
      <Icon name="file" size={2} className="shrink-0" />
      <span className="flex min-w-0 flex-col text-left">
        <span className="truncate text-sm text-ink">{f.name}</span>
        <span className="text-xs text-ink-2">{f.expired ? t("fileExpired") : `${fileExtension(f.name)} · ${fmtBytes(f.bytes)}`}</span>
      </span>
    </>
  );
  if (!canOpen) return <span className="flex max-w-64 items-center gap-2 border border-line bg-surface px-3 py-2 opacity-80">{body}</span>;
  return (
    <button
      type="button"
      disabled={busy}
      title={t("fileDownload", { name: f.name })}
      aria-label={t("fileDownload", { name: f.name })}
      onClick={async () => {
        setBusy(true);
        try {
          await downloadAttachment(f.id!, f.name);
        } catch {
          toast.show(t("genericError"), "red");
        } finally {
          setBusy(false);
        }
      }}
      className="flex max-w-64 items-center gap-2 border border-line bg-surface px-3 py-2 hover:border-ink disabled:opacity-60"
    >
      {body}
    </button>
  );
}

function BlockerView({
  blocker,
  onRetry,
  resetsIn,
  toolName,
  topPlan,
}: {
  blocker: Blocker;
  onRetry: (content: string, files: PendingFile[]) => void;
  resetsIn: (iso: string) => string;
  toolName: (tool: ChatTool) => string;
  /** On the highest plan: no "Upgrade" in limit notices. */
  topPlan: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const signUp = (
    <>
      <Button variant="red" arrow onClick={() => navigate("/signup")} className="sm:w-auto sm:min-w-56">
        {t("signUpFree")}
      </Button>
      <Button variant="link" onClick={() => navigate("/signin")} className="px-2">
        {t("signIn")}
      </Button>
    </>
  );
  const upgrade = (
    <Button arrow onClick={() => navigate("/upgrade")} className="sm:w-auto sm:min-w-56">
      {t("upgrade")}
    </Button>
  );

  switch (blocker.kind) {
    case "guestLimit":
      return (
        <Callout title={t("guestLimitTitle")} action={signUp}>
          {t("guestLimitBody")}
        </Callout>
      );
    case "guestLocked":
      return (
        <Callout title={t("lockedGuestTitle", { model: blocker.model })} icon="lock" action={signUp}>
          {t("guestLimitBody")}
        </Callout>
      );
    case "limit":
      return (
        <Callout title={t("limitTitle")} action={topPlan ? undefined : upgrade}>
          {topPlan
            ? blocker.resetsAt
              ? t("limitBodyTop", { time: resetsIn(blocker.resetsAt) })
              : t("limitBodyTopNoTime")
            : blocker.resetsAt
              ? t("limitBody", { time: resetsIn(blocker.resetsAt) })
              : t("limitBodyNoTime")}
        </Callout>
      );
    case "locked":
      return (
        <Callout title={t("lockedTitle", { model: blocker.model })} icon="lock" action={upgrade}>
          {t("lockedBody")}
        </Callout>
      );
    case "phone":
      return (
        <Callout
          title={t("phoneTitle")}
          icon="user"
          action={
            <Button arrow onClick={() => navigate("/verify-phone")} className="sm:w-auto sm:min-w-56">
              {t("verifyNow")}
            </Button>
          }
        >
          {t("phoneBody")}
        </Callout>
      );
    case "filesSignup":
      return (
        <Callout title={t("filesSignup")} icon="clip" action={signUp}>
          {t("filesSignupBody")}
        </Callout>
      );
    case "filesPlan":
      return (
        <Callout title={t("filesPlanTitle")} icon="clip" action={upgrade}>
          {t("filesPlanBody")}
        </Callout>
      );
    case "toolSignup":
      return (
        <Callout title={t("toolSignupTitle", { tool: toolName(blocker.tool) })} icon={blocker.tool === "image" ? "spark" : "globe"} action={signUp}>
          {t("toolSignupBody")}
        </Callout>
      );
    case "toolPlan":
      return (
        <Callout title={t("toolNotInPlanTitle", { tool: toolName(blocker.tool) })} icon="lock" action={upgrade}>
          {t("toolNotInPlanBody")}
        </Callout>
      );
    case "toolLimit":
      return (
        <Callout
          title={t("toolLimitTitle", { tool: toolName(blocker.tool) })}
          icon={blocker.tool === "image" ? "spark" : "globe"}
          action={topPlan ? undefined : upgrade}
        >
          {t(topPlan ? "toolLimitBodyTop" : "toolLimitBody", {
            time: blocker.resetsAt ? resetsIn(blocker.resetsAt) : "",
          })}
        </Callout>
      );
    case "busy":
      return (
        <Callout
          title={t("busyTitle")}
          icon="alert"
          tone="plain"
          action={
            <Button variant="outline" onClick={() => onRetry(blocker.retry, blocker.files)}>
              {t("retry")}
            </Button>
          }
        >
          {t("busyBody")}
        </Callout>
      );
  }
}

function Composer({
  centered = false,
  dashed = false,
  value,
  onChange,
  files,
  imageWarning,
  onAddFiles,
  onRemoveFile,
  onSend,
  onStop,
  streaming,
  disabled,
  picker,
  note,
  placeholder: basePlaceholder,
  tool,
  toolLabel,
  onClearTool,
  menuTools,
  onAttachLocked,
}: {
  /** What the empty box says (Chat or Code); a tool's own text wins. */
  placeholder: string;
  /** In the middle of the page (a new chat, the empty incognito screen) instead of docked at the bottom. A new
   * chat shows "AI can make mistakes" at the bottom of the screen instead of under the box. */
  centered?: boolean;
  /** A dashed outline: this chat isn't saved (incognito). */
  dashed?: boolean;
  value: string;
  onChange: (v: string) => void;
  files: PendingFile[];
  /** Images are attached but nothing here can see them (they'll be skipped). */
  imageWarning: boolean;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (key: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled: boolean;
  picker?: ReactNode;
  /** Shown instead of the keyboard hint, on every screen size (e.g. "Guest chat: not saved"). */
  note?: string | null;
  tool: ChatTool | null;
  toolLabel: string | null;
  onClearTool: () => void;
  menuTools: MenuTool[];
  /** Guests (sign up) and plans without attachments (upgrade): every attachment option explains instead of opening a picker. */
  onAttachLocked: (() => void) | null;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  /** Opens a picker, or (guests) asks them to sign up. */
  const open = (input: { current: HTMLInputElement | null }) => () => (onAttachLocked ? onAttachLocked() : input.current?.click());
  // Ctrl+U (Cmd+U): add images or files, like Claude.
  const lockedRef = useRef(onAttachLocked);
  lockedRef.current = onAttachLocked;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "u") {
        e.preventDefault();
        if (lockedRef.current) lockedRef.current();
        else fileRef.current?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const placeholder = tool === "image" ? t("placeholderImage") : tool === "search" ? t("placeholderSearch") : basePlaceholder;
  const uploading = files.some((f) => f.status === "uploading");
  const canSend = !disabled && (value.trim().length > 0 || files.length > 0) && !uploading;
  const fromList = (list: FileList | null | undefined) => [...(list ?? [])];
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = fromList(e.clipboardData.files);
    if (!pasted.length) return;
    e.preventDefault();
    onAddFiles(pasted);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const dropped = fromList(e.dataTransfer.files);
    if (!dropped.length) return;
    e.preventDefault();
    onAddFiles(dropped);
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);
  useEffect(() => {
    if (!streaming) ref.current?.focus();
  }, [streaming, value === ""]); // refocus after sending / picking a suggestion

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!streaming && canSend) onSend();
    }
  };

  return (
    <div className={centered ? "w-full" : "shrink-0 border-t border-line bg-page px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6"}>
      <div className="mx-auto max-w-3xl">
        {/* Text on top; model picker and send button in a bar underneath. Red outline only while typing. */}
        <div
          onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
          onDrop={onDrop}
          className={cx("border border-line-strong bg-surface has-[textarea:focus]:outline-2 has-[textarea:focus]:outline-red", dashed && "border-dashed")}
        >
          {files.length > 0 && (
            <div className="flex flex-col gap-2 px-3 pt-3">
              <ul className="flex flex-wrap gap-3" aria-label={t("attach")}>
                {files.map((f) => (
                  <li key={f.key} className="relative">
                    {f.kind === "IMAGE" && (f.preview || f.info) ? (
                      <ChipImage f={f} />
                    ) : (
                      <div
                        className={cx("flex h-16 w-52 items-center gap-2 border border-line bg-page px-2.5", f.status === "uploading" && "opacity-60")}
                        title={f.name}
                      >
                        <Icon name="file" size={2} className="shrink-0 text-ink-2" />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-sm text-ink">{f.name}</span>
                          <span className="text-xs text-ink-2">
                            {f.status === "uploading" ? t("uploading") : `${fileExtension(f.name)} · ${fmtBytes(f.bytes)}`}
                          </span>
                        </span>
                      </div>
                    )}
                    {f.status === "uploading" && f.kind === "IMAGE" && (
                      <span className="absolute inset-0 flex items-center justify-center" aria-label={t("uploading")}>
                        <PixelLoader />
                      </span>
                    )}
                    <button
                      onClick={() => onRemoveFile(f.key)}
                      aria-label={t("removeFile", { name: f.name })}
                      title={t("removeFile", { name: f.name })}
                      className="absolute -top-2 -right-2 inline-flex size-6 items-center justify-center bg-ink text-page hover:bg-red"
                    >
                      <Icon name="close" size={1} />
                    </button>
                  </li>
                ))}
              </ul>
              {imageWarning && <p className="text-sm text-ink-2">{t("imagesSkippedHint")}</p>}
            </div>
          )}
          <textarea
            ref={ref}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            placeholder={placeholder}
            aria-label={placeholder}
            maxLength={32000}
            className="block max-h-[220px] min-h-12 w-full resize-none bg-transparent px-3 pt-3 pb-1 text-[0.95rem] text-ink outline-none placeholder:text-muted"
          />
          <div className="flex items-center justify-between gap-2 p-1.5">
            <div className="flex min-w-0 items-center gap-1">
              <PlusMenu onImages={open(imagesRef)} onCamera={open(cameraRef)} onFiles={open(fileRef)} tools={menuTools} />
              {/* Images: the gallery. Camera: straight to the camera. Files (computers: "Add images or files"): anything. */}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                  onAddFiles(fromList(e.target.files));
                  e.target.value = "";
                }}
              />
              <input
                ref={imagesRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  onAddFiles(fromList(e.target.files));
                  e.target.value = "";
                }}
              />
              {tool && toolLabel && (
                <span className="caps inline-flex h-7 shrink-0 items-center gap-1.5 border border-line-strong bg-page pr-1 pl-2 text-ink">
                  <Icon name={tool === "image" ? "spark" : "globe"} size={1} className="text-red" />
                  <span className="hidden sm:inline">{toolLabel}</span>
                  <button
                    type="button"
                    onClick={onClearTool}
                    aria-label={t("removeTool", { tool: toolLabel })}
                    title={t("removeTool", { tool: toolLabel })}
                    className="inline-flex size-5 items-center justify-center text-muted hover:text-ink"
                  >
                    <Icon name="close" size={1} />
                  </button>
                </span>
              )}
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  onAddFiles(fromList(e.target.files));
                  e.target.value = ""; // the same file can be picked again
                }}
              />
              {picker}
            </div>
            {streaming ? (
              <button
                onClick={onStop}
                aria-label={t("stop")}
                title={t("stop")}
                className="inline-flex size-9 shrink-0 items-center justify-center bg-red text-white hover:opacity-90"
              >
                <Icon name="stop" size={2} />
              </button>
            ) : (
              <button
                onClick={onSend}
                disabled={!canSend}
                aria-label={uploading ? t("filesUploading") : t("send")}
                title={uploading ? t("filesUploading") : t("send")}
                className="inline-flex size-9 shrink-0 items-center justify-center bg-ink text-page hover:opacity-90 disabled:opacity-30"
              >
                <Icon name="arrow" size={2} />
              </button>
            )}
          </div>
        </div>
        {/* Incognito: the hints sit centred under the box. */}
        <div className={cx("mt-2 flex flex-wrap gap-x-4 gap-y-1", centered || dashed ? "flex-col items-center text-center" : "justify-between")}>
          {note && <span className="caps text-red">{note}</span>}
          {!(centered && !dashed) && <span className="caps text-muted">{t("disclaimer")}</span>}
        </div>
      </div>
    </div>
  );
}

/** An image chip in the composer: the local preview, or the saved file. */
function ChipImage({ f }: { f: PendingFile }) {
  const saved = useAttachmentUrl(f.preview ? null : (f.info?.id ?? null));
  const src = f.preview ?? saved;
  return src ? (
    <img src={src} alt={f.name} title={f.name} className={cx("size-16 border border-line object-cover", f.status === "uploading" && "opacity-40")} />
  ) : (
    <span title={f.name} className="block size-16 animate-pulse border border-line bg-page" />
  );
}
