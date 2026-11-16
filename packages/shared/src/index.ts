/**
 * The contract between the API and every client (web, mobile, desktop, extensions).
 * Keep this file free of runtime-specific code so any client can import it.
 */
import { z } from "zod";
import { AGENT_MODES } from "./agent.ts";

export * from "./payments.ts";
export * from "./files.ts";

/**
 * The brand. "AiKhane" = AI + এইখানে ("right here"): every AI, right here.
 * Always written with capital A and K so the pun reads.
 */
export const BRAND = {
  name: "AiKhane",
  tagline: "সব AI, এইখানে",
  taglineEn: "Every AI, right here",
} as const;

// ---------- Chat ----------

/** Most earlier turns a guest's browser may send along (guest chats aren't stored, so the app sends them). */
export const GUEST_HISTORY_LIMIT = 40;

/**
 * Attachment limits (files per message, bytes per file) are server configuration, enforced by the API
 * on upload and on send. Apps don't show them; they show the API's error when one is hit.
 */

/** What the web app shrinks a photo to before sending it (decoded bytes). Not a limit: a size target. */
export const IMAGE_TARGET_BYTES = 1_500_000;
/** Image formats models can see. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

/** An image as a data URL: data:image/<png|jpeg|webp|gif>;base64,… (size is checked by the API). */
export const ImageDataUrlSchema = z
  .string()
  .max(16_000_000, "That image is too large.")
  .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/, "Images must be PNG, JPEG, WebP or GIF.");

export type AttachmentKind = "IMAGE" | "DOCUMENT" | "TEXT" | "SPREADSHEET" | "PRESENTATION" | "ARCHIVE" | "AUDIO" | "VIDEO" | "OTHER";

/** A file attached to a message (POST /api/attachments, then sent by id with the message). */
export interface AttachmentInfo {
  id: string;
  name: string;
  mime: string;
  kind: AttachmentKind;
  bytes: number;
  /** "image": shown to models that can see; "text": its text is read; "none": only its name is shared. */
  readable: "image" | "text" | "none";
  /** Past the retention period: the file is gone. */
  expired: boolean;
}

/** Tools from the "+" menu: make a picture from the message, or search the web before answering. */
export const CHAT_TOOLS = ["image", "search"] as const;
export type ChatTool = (typeof CHAT_TOOLS)[number];

/** A web page a reply used (Web search). */
export interface WebSource {
  title: string;
  url: string;
}

export const ChatRequestSchema = z
  .object({
    conversationId: z.string().min(1).optional(),
    /** "code": a message in the Code workspace (any effort; the Code effort only here); default "chat". */
    mode: z.enum(["chat", "code"]).optional(),
    /** "image": the message describes a picture to make; "search": search the web first. */
    tool: z.enum(CHAT_TOOLS).optional(),
    /**
     * Incognito (signed-in, Chat only): nothing is saved and the app sends the chat so far in `history`,
     * like a guest's. Attached files are deleted after the reply; Create image isn't available.
     */
    incognito: z.boolean().optional(),
    modelId: z.string().min(1),
    /** May be empty when the message is only files. */
    content: z.string().trim().max(32_000),
    /**
     * The coding agent (the VS Code extension; Code workspace only): the reply may use the agent's actions
     * (see ./agent.ts) and `content` may start with the results of the last ones. `project` describes the open
     * folder (name, top-level files, the open file), at most 4,000 characters.
     */
    agent: z.object({ mode: z.enum(AGENT_MODES), project: z.string().max(4_000).optional() }).optional(),
    /** Files uploaded with POST /api/attachments for this message (signed-in users). */
    attachmentIds: z.array(z.string().min(1).max(64)).max(50).optional(),
    /** Images sent inline as data URLs (signed-in API clients; stored like uploads). Guests can't attach anything. */
    images: z.array(ImageDataUrlSchema).max(50).optional(),
    /**
     * Guests and incognito chats: the conversation so far, kept in the open tab. These chats are never
     * stored, so this is the only context the reply gets. Ignored for saved chats (their history is in the
     * database). Text only from the app.
     */
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string().max(32_000),
          // Earlier messages: a message can't have had more than the per-message limit (10 by default).
          images: z.array(ImageDataUrlSchema).max(20).optional(),
        }),
      )
      .max(GUEST_HISTORY_LIMIT)
      .optional(),
  })
  .refine((r) => r.content.length > 0 || (r.images?.length ?? 0) > 0 || (r.attachmentIds?.length ?? 0) > 0, {
    message: "Type a message or attach a file.",
    path: ["content"],
  });
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

/**
 * Server-sent events from POST /api/chat. The SSE `event:` name equals `type`,
 * and `data:` is this object as JSON.
 */
export type ChatStreamEvent =
  | {
      type: "meta";
      /** null for guests: their chats are not saved. */
      conversationId: string | null;
      messageId: string;
      model: { id: string; name: string };
    }
  | { type: "delta"; text: string }
  /**
   * The model is thinking before it answers (or, for two-step Bangla, the answer was worked out first).
   * Sent once; the app shows "Thinking…", then "Thinking complete". What the model thinks is never sent.
   */
  | { type: "thinking" }
  | {
      type: "done";
      usage: { inputTokens: number; outputTokens: number };
      /** What this reply took from the allowance: tokens × the effort's multiplier. */
      weightedTokens: number;
      /** The user's 5-hour and weekly usage after this reply (so the app updates without a reload). */
      allowance?: UsageWindowInfo[];
      finishReason: "stop" | "error" | "aborted";
    }
  | { type: "error"; code: ErrorCode; message: string }
  /** Sent after "meta" when some attached files couldn't be used as they are (the reply still comes). */
  | { type: "notice"; notices: ChatNotice[] }
  /** Create image: the picture, saved like an attached file. */
  | { type: "image"; attachment: AttachmentInfo }
  /**
   * A file the model made (an <aikhane-file> block), sent after the text and before "done". Saved chats
   * get the stored file; incognito gets its bytes (base64), never stored. pdf_fallback: the PDF couldn't
   * be made, so this is a Word file; failed: no file could be made from that block.
   */
  | {
      type: "file";
      /** The block's file name, which matches the card in the reply. */
      name: string;
      attachment?: AttachmentInfo;
      inline?: { name: string; mime: string; bytes: number; data: string };
      note?: "pdf_fallback" | "failed";
    }
  /** Web search: the pages the reply may cite as [1], [2]… */
  | { type: "sources"; sources: WebSource[] };

/**
 * images_not_read: no model here can see images, so they were skipped.
 * images_locked / images_signup: reading images needs a better plan / an account.
 * no_text: the file has no readable text (e.g. a scanned PDF). not_readable: only its name was shared
 * (video, audio, archives…). cut: only the first part fit. expired: an earlier file was deleted.
 */
export type ChatNoticeCode =
  | "images_not_read"
  | "images_locked"
  | "images_signup"
  | "no_text"
  | "not_readable"
  | "cut"
  | "expired"
  /** Web search: today's searches are used up, answered without searching. */
  | "search_limit"
  /** Web search: the search didn't work this time, answered without it. */
  | "search_failed"
  /** Web search isn't available right now, answered without it. */
  | "search_off"
  /** A guest asked for a file: files you can download need a free account. */
  | "files_signup";
export interface ChatNotice {
  code: ChatNoticeCode;
  /** The file it's about, when it's about one. */
  file?: string;
}

// ---------- Errors ----------

export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "phone_required"
  | "model_not_found"
  | "model_locked"
  | "rate_limited"
  | "limit_reached"
  | "providers_unavailable"
  | "upstream_error"
  | "bad_request"
  | "not_found"
  | "file_too_large"
  | "too_many_files"
  | "file_type_not_allowed"
  | "file_unreadable"
  | "storage_unavailable"
  | "conflict"
  /** Today's allowance of a tool (images, web searches) is used up; extra: { tool, resetsAt }. */
  | "tool_limit"
  /** The tool isn't set up or is switched off. */
  | "tool_unavailable"
  /** The image request was refused by the safety check. */
  | "image_refused"
  | "internal";

/**
 * Errors may carry extra fields, e.g. limit_reached has { window, resetsAt },
 * and a guest's limit_reached / model_locked has { signupRequired: true } → show "Sign up free".
 */
export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; signupRequired?: boolean } & Record<string, unknown>;
}

// ---------- Models, plans, usage ----------

export type ModelTier = "FREE" | "PREMIUM";
/** MAIN = the short list (Fast, Smart, Expert); PREMIUM_MENU = picked by name inside "Premium". */
export type ModelMenu = "MAIN" | "PREMIUM_MENU" | "HIDDEN";
export type UsageWindowKind = "FIVE_HOUR" | "WEEKLY";
/** What a plan's users see about their usage (set per plan in the admin). */
/** What a plan's users see of their usage: percentages, token numbers, both, or nothing (only the notice at a limit). */
export type UsageDisplay = "PERCENT" | "TOKENS" | "BOTH" | "NONE";

export interface ModelInfo {
  id: string;
  name: string;
  description: string | null;
  tier: ModelTier;
  menu: ModelMenu;
  /** True when the user's plan doesn't include this model (show it with an upgrade prompt). */
  locked: boolean;
  /** Includes "vision" when this model can read images itself. */
  capabilities: string[];
  contextWindow: number;
  /** Nothing can answer it yet (no models assigned): shown as "not available yet" and can't be picked. */
  unavailable?: boolean;
}

/** GET /api/models */
export interface ModelsResponse {
  models: ModelInfo[];
  /**
   * Can this user send images? "yes" (the chosen model reads them, or they go to an image-reading model),
   * "signup" (guests: sign up free first), "no" (not set up yet). Per model: see ModelInfo.capabilities too.
   */
  images: "yes" | "signup" | "no";
}

export interface UsageWindowInfo {
  kind: UsageWindowKind;
  /** Share of the window used, 0–100. */
  percentUsed: number;
  /** Weighted tokens; only sent when the plan shows token numbers. */
  used?: number;
  limit?: number;
  /** null until the first message starts the window. */
  resetsAt: string | null;
}

export interface MeResponse {
  user: {
    id: string;
    /** Chatting without an account (limited guest plan). Show "Sign up free" prompts. */
    isGuest: boolean;
    name: string;
    email: string;
    phoneNumber: string | null;
    phoneNumberVerified: boolean;
    role: string | null;
  };
  plan: { id: string; name: string; endsAt: string | null };
  /** 5-hour and weekly windows. */
  usage: UsageWindowInfo[];
  /** What this user's plan shows: percentages, token numbers, or both. */
  usageDisplay: UsageDisplay;
  /** What the plan includes beyond chat. */
  features: {
    /** The Code effort (Max by default; the Code workspace itself is for everyone). */
    code: boolean;
    /** Attaching images and files. */
    attachments: boolean;
    /** The cheapest plan that includes the Code effort, for the upgrade prompt. */
    codePlan: { id: string; name: string } | null;
  };
  /** Settings that follow the user to every device. */
  preferences: UserPreferences;
  /** The "+" menu tools for this user today. */
  tools: Record<ChatTool, ToolStatus>;
  /** Devices this sign-in signed out (the device limit), told once on this device. */
  signedOutDevices?: SignedOutDevice[];
}

export interface ToolStatus {
  /** Set up and switched on by the admin. */
  available: boolean;
  /** Per day for this user's plan (0: not on this plan; guests always 0). */
  limit: number;
  used: number;
  /** When today's count starts again (midnight in Dhaka). */
  resetsAt: string;
}

export type ChatMode = "chat" | "code";

export interface ConversationSummary {
  id: string;
  title: string;
  mode: ChatMode;
  modelId: string | null;
  updatedAt: string;
  /** Pinned to the top of the sidebar. */
  pinned: boolean;
}

/** GET /api/conversations/search?q=: one row per matching chat, newest first. */
/**
 * The code editors the AiKhane extension runs in: their link scheme → their name. Connecting one opens
 * <scheme>://aikhane.aikhane/auth, so only these schemes are ever opened.
 */
export const EDITOR_SCHEMES: Record<string, string> = {
  vscode: "VS Code",
  "vscode-insiders": "VS Code Insiders",
  vscodium: "VSCodium",
  cursor: "Cursor",
  windsurf: "Windsurf",
};

/** How many devices an account can be signed in on at once. Signing in on one more signs out the least used. */
export const DEVICE_LIMIT = 3;

export type DeviceKind = "phone" | "tablet" | "computer" | "app" | "unknown";

/** A signed-in device (Settings → Account → Devices: GET /api/devices; Admin → Users). */
export interface UserDevice {
  id: string;
  browser: string | null;
  os: string | null;
  kind: DeviceKind;
  /** Approximate, from the network: a city name and a country code ("BD"). */
  city: string | null;
  country: string | null;
  signedInAt: string;
  lastActiveAt: string;
  /** The device this list was asked for from. */
  current: boolean;
  /** Admin only. */
  ipAddress?: string | null;
}

/** A device signed out to make room for this one (shown once, in GET /api/me). */
export type SignedOutDevice = Pick<UserDevice, "browser" | "os" | "kind" | "city" | "country" | "lastActiveAt">;

/** GET /api/devices/notice: why this device was signed out, told once. */
export interface SessionNotice {
  reason: "device_limit" | "remote";
  /** The device that signed in (device limit only). */
  by: Pick<UserDevice, "browser" | "os" | "kind" | "city" | "country"> | null;
  at: string;
}

/** GET /api/sign-in-options: which sign-in buttons the server offers. */
export interface SignInOptions {
  google: boolean;
}

export interface ChatSearchResult {
  conversationId: string;
  title: string;
  mode: ChatMode;
  updatedAt: string;
  /** The newest matching message (null when only the title matched). */
  messageId: string | null;
  role: "user" | "assistant" | null;
  /** About 160 characters of that message around the match, as plain text. */
  snippet: string | null;
}

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Files sent with the message (GET /api/attachments/:id with the same sign-in). */
  attachments?: AttachmentInfo[];
  /** Web pages the reply used. */
  sources?: WebSource[];
  modelId: string | null;
  createdAt: string;
  /** Replies: the person's 👍 / 👎 on it. */
  rating?: "up" | "down";
}

export const EFFORTS = ["fast", "smart", "expert"] as const;
export type Effort = (typeof EFFORTS)[number];

/** Settings that follow the user to every device (theme stays per device). */
export interface UserPreferences {
  language: "en" | "bn" | null;
  /** The effort new chats start with. */
  defaultEffort: Effort | null;
}

export const UpdatePreferencesSchema = z.object({
  language: z.enum(["en", "bn"]).nullable().optional(),
  defaultEffort: z.enum(EFFORTS).nullable().optional(),
});

/** GET /api/me/usage: the Usage tab. Token numbers only when the plan shows them. */
export interface UsageDetails {
  plan: { id: string; name: string; endsAt: string | null; priceBdt: number };
  usageDisplay: UsageDisplay;
  windows: UsageWindowInfo[];
  /** This week's usage by effort (share of the weekly allowance; tokens when the plan shows them). */
  byEffort: Array<{ effort: string; name: string; percentOfWeekly: number; tokens?: number }>;
  /** At the current pace: will the weekly allowance run out before it resets? */
  forecast: { status: "fine" | "tight" | "runs_out" | "none"; runsOutAt: string | null };
  /** What the plan includes. */
  efforts: Array<{ id: string; name: string; multiplier: number; included: boolean }>;
  features: { code: boolean; attachments: boolean; images: boolean };
  /** A pass waiting to start (a downgrade or renewal bought during the current pass). */
  upcoming: { planId: string; name: string; startsAt: string; endsAt: string } | null;
  tools: Record<ChatTool, ToolStatus>;
}

/** GET /api/support: how to reach AiKhane (what the admin filled in). */
export interface SupportChannels {
  email: string | null;
  whatsapp: string | null;
  facebook: string | null;
  /** The contact form on the Support page. */
  form: boolean;
}

export const SupportMessageSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100, "Your name is too long."),
  email: z.string().trim().email("Enter a valid email address, so we can reply.").max(200, "That email address is too long."),
  subject: z.string().trim().min(1, "Add a subject.").max(200, "Keep the subject under 200 characters."),
  body: z.string().trim().min(10, "Tell us a little more (at least 10 characters).").max(5000, "Keep your message under 5,000 characters."),
});

// ── Feedback, bug reports and reply ratings ──

/** Feedback's kinds (Feedback in the account menu and on the About page). */
export const FEEDBACK_CATEGORIES = ["idea", "like", "problem", "other"] as const;
/** What went wrong, in a bug report. */
export const BUG_REASONS = ["wrong", "format", "stopped", "error", "slow", "other"] as const;
/** Why a reply got 👎 (optional). */
export const DOWN_REASONS = ["wrong", "unhelpful", "format", "language", "unsafe", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type BugReason = (typeof BUG_REASONS)[number];
export type DownReason = (typeof DOWN_REASONS)[number];

/** POST /api/feedback (anyone with a session, guests too; a few a day). */
export const FeedbackRequestSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  rating: z.number().int().min(1).max(5).optional(),
  message: z.string().trim().min(3, "Tell us a little more.").max(4000, "Keep it under 4,000 characters."),
  page: z.string().max(200).optional(),
  language: z.enum(["en", "bn"]).optional(),
});

/**
 * POST /api/feedback/bugs: about a reply (messageId) or a chat (conversationId), or neither. includeChat adds the
 * messages up to the reply: from the database for saved chats, from `transcript` for chats that aren't saved
 * (guests, incognito).
 */
export const BugReportSchema = z
  .object({
    reason: z.enum(BUG_REASONS),
    details: z.string().trim().max(4000, "Keep it under 4,000 characters.").default(""),
    conversationId: z.string().min(1).max(64).optional(),
    messageId: z.string().min(1).max(64).optional(),
    includeChat: z.boolean().default(true),
    transcript: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
      .max(40)
      .optional(),
    errorText: z.string().max(1000).optional(),
    page: z.string().max(200).optional(),
    language: z.enum(["en", "bn"]).optional(),
  })
  .refine((b) => b.reason !== "other" || b.details.length >= 3, { message: "Tell us what went wrong.", path: ["details"] });

/** PUT /api/messages/:id/rating: 👍 / 👎 on a saved reply, or null to take it back. */
export const RatingSchema = z.object({
  thumb: z.enum(["up", "down"]).nullable(),
  reason: z.enum(DOWN_REASONS).optional(),
});

export * from "./agent.ts";
