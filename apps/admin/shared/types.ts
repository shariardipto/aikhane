/** Response shapes shared by the admin Worker (worker/) and the admin UI (src/). */
import type { UsageWindowInfo, UserDevice } from "@repo/shared";

export type KeyStatus = "ACTIVE" | "DISABLED" | "INVALID";
/** What the admin sees: ACTIVE splits into "active" and "resting" (on cooldown). */
export type KeyHealth = "active" | "resting" | "invalid" | "disabled";
export type ModelTier = "FREE" | "PREMIUM";
import type { ModelMenu } from "@repo/shared";
export type { ModelMenu };
export type RequestStatus = "OK" | "ERROR" | "ABORTED";
export type PaymentStatus = "PENDING" | "APPROVED" | "REJECTED" | "REFUNDED";

export type SupportStatus = "OPEN" | "CLOSED";

/** The Support page's channels (empty = not shown to users). */
export interface AdminSupportSettings {
  email: string;
  whatsapp: string;
  facebook: string;
  form: boolean;
}

/** A contact-form message. */
export interface AdminSupportMessage {
  id: string;
  name: string;
  email: string;
  subject: string;
  body: string;
  status: SupportStatus;
  /** The admin's private note. */
  note: string | null;
  createdAt: string;
  /** Who closed or reopened it last (email). */
  handledBy: string | null;
  handledAt: string | null;
  /** The sender's account, for a link to their page. */
  userId: string | null;
}
export type FeedbackKind = "FEEDBACK" | "BUG";
export type FeedbackStatus = "NEW" | "SEEN" | "PLANNED" | "FIXED" | "WONT_FIX";

/** Feedback or a bug report, in Admin → Feedback. */
export interface AdminFeedbackItem {
  id: string;
  kind: FeedbackKind;
  /** The account (null: deleted, or a guest whose session is gone). */
  userId: string | null;
  guest: boolean;
  name: string | null;
  email: string | null;
  planId: string | null;
  rating: number | null;
  category: string;
  message: string;
  page: string | null;
  device: string | null;
  language: string | null;
  conversationId: string | null;
  messageId: string | null;
  modelId: string | null;
  errorText: string | null;
  hasTranscript: boolean;
  status: FeedbackStatus;
  note: string | null;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
}

/** A bug report's evidence: the request behind the reply and the conversation (when included). */
export interface AdminFeedbackDetail {
  transcript: Array<{ role: "user" | "assistant"; content: string }> | null;
  request: {
    id: string;
    status: string;
    errorCode: string | null;
    errorKind: string | null;
    httpStatus: number | null;
    model: string | null;
    provider: string | null;
    upstreamModel: string | null;
    latencyMs: number;
    ttftMs: number | null;
    inputTokens: number;
    outputTokens: number;
    createdAt: string;
    attempts: Array<{ provider: string; upstreamModel: string | null; kind: string; httpStatus: number | null; ms: number; message: string | null }>;
  } | null;
}

/** 👍 / 👎 per effort and model, for the chosen period. */
export interface AdminRatings {
  days: number;
  totals: { up: number; down: number };
  byModel: Array<{ modelId: string | null; upstreamModel: string | null; provider: string | null; up: number; down: number }>;
  reasons: Array<{ reason: string; count: number }>;
  recentDown: Array<{ at: string; modelId: string | null; upstreamModel: string | null; reason: string | null; userId: string | null }>;
}

export type PaymentMethod = "BKASH" | "NAGAD" | "ROCKET" | "BANK" | "BANGLA_QR" | "SSLCOMMERZ" | "OTHER";
export const PAYMENT_METHODS: PaymentMethod[] = ["BKASH", "NAGAD", "ROCKET", "BANK", "BANGLA_QR", "SSLCOMMERZ", "OTHER"];

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AdminMe {
  id: string;
  name: string;
  email: string;
}

export interface KeyCounts {
  active: number;
  resting: number;
  invalid: number;
  disabled: number;
}

export type ProviderAccess = "FREE" | "PAID" | "BOTH";
export type KeyMode = "REQUIRED" | "OPTIONAL" | "NONE";

export interface ProviderSummary {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  isPaid: boolean;
  access: ProviderAccess;
  keyMode: KeyMode;
  keyUrl: string | null;
  supportsStreamUsage: boolean;
  notes: string | null;
  keys: KeyCounts;
  /** Routes using this provider (assignments in categories). */
  routes: number;
  /** Chat models discovered from this provider. */
  models: number;
  /** Of those, how many are assigned to at least one category. */
  modelsInUse: number;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  requests24h: number;
  errors24h: number;
}

/** A provider from the built-in catalog that isn't connected yet. */
export interface CatalogProvider {
  id: string;
  name: string;
  access: ProviderAccess;
  keyMode: KeyMode;
  keyUrl: string;
  note: string | null;
  caveat: string | null;
  keyFormat: string | null;
  keyPlaceholder: string | null;
}

export interface SyncSummary {
  providerId: string;
  keysChecked: number;
  keysFailed: number;
  models: number;
  added: number;
  missing: number;
  errors: string[];
}

export interface AdminKey {
  id: string;
  label: string;
  keyHint: string;
  /** "OpenRouter 1", "OpenRouter 2"…: the connection's number within its provider. */
  instance: number;
  keyless: boolean;
  modelCount: number;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  status: KeyStatus;
  health: KeyHealth;
  weight: number;
  dailyRequestLimit: number | null;
  /** Quotas the admin entered (null = not known). */
  dailyTokenLimit: number | null;
  monthlyTokenLimit: number | null;
  /** The provider sets no limit on this connection. */
  unlimited: boolean;
  /** Connections in the same group share one account quota. */
  quotaGroup: string | null;
  /** Requests in the key's current 24-hour window (0 once the window has passed). */
  dayRequests: number;
  cooldownUntil: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastUsedAt: string | null;
  totalRequests: number;
  totalTokens: number;
  createdAt: string;
}

export interface ProviderDetail extends ProviderSummary {
  keyList: AdminKey[];
  routeList: Array<{ id: string; modelId: string; modelName: string; upstreamModel: string; priority: number; enabled: boolean }>;
}

export interface KeyTestResult {
  ok: boolean;
  status: number | null;
  ms: number;
  message: string;
}

export interface AdminRoute {
  id: string;
  providerId: string;
  providerName: string;
  providerModelId: string | null;
  upstreamModel: string;
  priority: number;
  enabled: boolean;
  providerEnabled: boolean;
  /** Keys that could serve a request right now (active and not resting). */
  availableKeys: number;
  /** Marked as writing Bangla well: answers this category's Bangla and Banglish messages. */
  bangla: boolean;
}

// ── Model catalog: discovered models, categories, per-connection health ──

export type Category = "FAST" | "SMART" | "EXPERT" | "CODING" | "GUEST" | "VISION";
export const CATEGORIES: Category[] = ["FAST", "SMART", "EXPERT", "CODING", "GUEST", "VISION"];
export type SizeTier = "FRONTIER" | "LARGE" | "MEDIUM" | "SMALL" | "UNKNOWN";
/** Health of one connection (API key) to one model. */
export type ConnectionHealth = "healthy" | "untested" | "resting" | "unavailable" | "error" | "down" | "disabled";
export type ModelStatus = "ACTIVE" | "AVAILABLE" | "INACTIVE" | "UNAVAILABLE" | "ERROR";

/** A measured or reported number, with where it came from. */
export interface Sourced<T> {
  value: T;
  source: "measured" | "provider" | "catalog" | "estimated";
  detail?: string;
}

export interface ModelConnection {
  keyId: string;
  /** "OpenRouter 1" */
  name: string;
  keyLabel: string;
  keyless: boolean;
  listed: boolean;
  health: ConnectionHealth;
  /** Last 24 hours, from real requests. */
  requests24h: number;
  successRate24h: number | null;
  avgLatencyMs: number | null;
  avgFirstTokenMs: number | null;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export interface CatalogModel {
  id: string;
  upstreamId: string;
  displayName: string;
  providerId: string;
  providerName: string;
  providerAccess: ProviderAccess;
  access: "FREE" | "PAID" | "UNKNOWN";
  sizeTier: Sourced<SizeTier> | null;
  contextWindow: Sourced<number> | null;
  /** Context left for the conversation after reserving room for the reply. */
  usableContext: number | null;
  maxOutput: number | null;
  inputPriceMicros: number | null;
  outputPriceMicros: number | null;
  vision: Sourced<boolean> | null;
  tools: boolean;
  speed: Sourced<string> | null;
  reliability: Sourced<string> | null;
  intelligence: Sourced<number> | null;
  guardrails: string;
  /** 0-100 from the parts we have (reliability, speed, intelligence); null when fewer than two. */
  score: { value: number; parts: string[] } | null;
  health: ConnectionHealth;
  status: ModelStatus;
  missing: boolean;
  categories: Category[];
  connections: ModelConnection[];
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CategoryEntry {
  routeId: string;
  /** For Premium: the named entry in the app's Premium menu. */
  modelId: string;
  providerModelId: string | null;
  displayName: string;
  upstreamId: string;
  providerName: string;
  priority: number;
  enabled: boolean;
  health: ConnectionHealth;
}

export interface CategorySummary {
  category: Category;
  /** The public model behind it (Fast, Smart…); null for Premium (one per entry). */
  modelId: string | null;
  label: string;
  description: string;
  entries: CategoryEntry[];
}

export interface ModelCatalog {
  categories: CategorySummary[];
  models: CatalogModel[];
  providers: Array<{ id: string; name: string; lastSyncedAt: string | null; lastSyncError: string | null }>;
  /** Reply room reserved when working out usable context. */
  replyReserve: number;
}

export interface ModelTestResult {
  keyId: string;
  name: string;
  ok: boolean;
  status: number | null;
  ms: number;
  message: string;
}

export interface AdminModel {
  id: string;
  displayName: string;
  description: string | null;
  tier: ModelTier;
  menu: ModelMenu;
  category: Category | null;
  enabled: boolean;
  sortOrder: number;
  contextWindow: number;
  maxOutputTokens: number;
  capabilities: string[];
  systemPrompt: string | null;
  /** Usage multiplier: a message's tokens count this many times against the user's allowance. */
  usageMultiplier: number;
  inputPriceMicros: number;
  outputPriceMicros: number;
  /** How Bangla and Banglish messages are answered: by the Bangla models directly, or in two steps. */
  banglaMode: BanglaMode;
  planIds: string[];
  routes: AdminRoute[];
}

export type BanglaMode = "DIRECT" | "TWO_STEP";

/** GET /api/admin/models/:id/bangla: how each of a category's models did with Bangla / Banglish (last 30 days). */
export interface AdminBanglaStats {
  days: number;
  /** Bangla / Banglish messages this category answered. */
  messages: number;
  /** Of those, answered in two steps. */
  twoStep: number;
  routes: Array<{
    providerId: string;
    upstreamModel: string;
    /** Bangla / Banglish replies it wrote. */
    replies: number;
    /** Of those, broken (other scripts, broken letters) yet shown, because no other Bangla model was left. */
    broken: number;
    /** Replies that started broken and were quietly handed to the next model. */
    switched: number;
    /** Two-step: answers it worked out in English for a Bangla model to write. */
    drafts: number;
  }>;
}

/** POST /api/admin/models/:id/bangla-test: one model's answers to the fixed Bangla / Banglish questions. */
export interface AdminBanglaTest {
  routeId: string;
  results: Array<{
    question: string;
    language: "bn" | "banglish";
    answer: string;
    ms: number;
    /** Other scripts, accented letters or broken Bangla letters in the answer. */
    broken: boolean;
    error: string | null;
  }>;
}

export interface AdminPlan {
  id: string;
  name: string;
  description: string | null;
  priceBdt: number;
  durationDays: number;
  /** Weighted tokens per week; the 5-hour limit is weekly ÷ 33.6 (spread evenly over the week). */
  weeklyTokens: number;
  /** What the plan's users see about their usage. */
  usageDisplay: "PERCENT" | "TOKENS" | "BOTH" | "NONE";
  perMinute: number;
  /** Signed-in users on this plan may attach images and files. */
  attachments: boolean;
  /** The "+" tools per day (from the Chat tools settings). */
  tools: { image: number; search: number };
  priority: number;
  isPublic: boolean;
  sortOrder: number;
  activePasses: number;
  modelIds: string[];
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  role: string | null;
  banned: boolean;
  /** Switched off by an admin (not a ban): can't sign in until switched back on. */
  deactivated: boolean;
  /** Chatting without an account. */
  isGuest: boolean;
  createdAt: string;
  plan: { id: string; name: string };
}

/** POST /users and POST /users/:id/password: the password, when the server made one up. */
export interface AdminPasswordResult {
  id: string;
  /** Shown once to the admin; null when the admin typed it. */
  password: string | null;
}

export interface AdminSubscription {
  id: string;
  planId: string;
  planName: string;
  status: "ACTIVE" | "EXPIRED" | "CANCELLED";
  startsAt: string;
  endsAt: string;
  paymentId: string | null;
}

export interface AdminPayment {
  id: string;
  createdAt: string;
  user: { id: string; email: string; name: string };
  kind: "PLAN" | "TOPUP";
  planId: string | null;
  planName: string | null;
  method: PaymentMethod;
  amountBdt: number;
  transactionId: string;
  senderNumber: string | null;
  status: PaymentStatus;
  note: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  refundBdt: number | null;
  refundedAt: string | null;
}

export interface AdminLog {
  id: string;
  /** Older rows: AiKhane's fixed "who are you?" reply; no model was called. */
  identityReply: boolean;
  /** The message asked who or what the assistant is; the model answered from the About brief. */
  identityQuestion: boolean;
  /** "+" menu tool: "image" or "search"; for a search, which source answered. */
  tool: string | null;
  toolSource: string | null;
  /** "bn" (Bangla) or "banglish"; null for English. */
  language: string | null;
  /** The Bangla / Banglish reply came out broken (null: not checked). */
  banglaBroken: boolean | null;
  /** Two-step Bangla: the model that worked out the answer in English (its tokens are in the row's). */
  draftUpstreamModel: string | null;
  /** The Code effort with images: the model that read them into text (its tokens are in the row's). */
  readerUpstreamModel: string | null;
  /** The workspace it was sent from (null on older rows). */
  mode: "CHAT" | "CODE" | null;
  /** An incognito chat: nothing was saved. */
  incognito: boolean;
  createdAt: string;
  user: { id: string; email: string };
  modelId: string;
  premium: boolean;
  providerId: string | null;
  keyLabel: string | null;
  upstreamModel: string | null;
  status: RequestStatus;
  errorCode: string | null;
  attempts: number;
  inputTokens: number;
  outputTokens: number;
  /** Before the token allowances: usage units. */
  units: number;
  /** What the message took from the allowance: tokens × the effort's multiplier (null on older rows). */
  weightedTokens: number | null;
  effort: string | null;
  multiplier: number | null;
  costMicros: number;
  latencyMs: number;
  ttftMs: number | null;
}

export interface AdminUserDetail {
  user: AdminUserRow & {
    banReason: string | null;
    /** When a timed ban ends (null: until lifted). */
    banExpires: string | null;
    deactivatedAt: string | null;
    emailVerified: boolean;
  };
  account: {
    /** Can sign in with email and password. */
    hasPassword: boolean;
    /** Other sign-in methods ("google"). */
    providers: string[];
    /** Devices signed in right now. */
    sessions: number;
    lastActiveAt: string | null;
    /** Each signed-in device: what it is, roughly where, its IP, when it signed in and was last active. */
    devices: UserDevice[];
  };
  plan: { id: string; name: string; endsAt: string | null };
  usage: UsageWindowInfo[];
  subscriptions: AdminSubscription[];
  payments: AdminPayment[];
  recentRequests: AdminLog[];
  conversations: number;
}

export interface AdminAudit {
  id: string;
  createdAt: string;
  actor: string;
  action: string;
  target: string | null;
  /** A readable name for the target (an email, a model or key name), when it still exists. */
  targetName: string | null;
  data: unknown;
}

/** GET /api/admin/settings/tools: the chat box's "+" tools. Keys are never sent back, only whether they're saved. */
export interface AdminToolsSettings {
  settings: {
    image: { enabled: boolean; accountId: string; model: string; baseUrl?: string };
    search: {
      enabled: boolean;
      maxResults: number;
      primaryUrl: string;
      spaceUrl: string;
      wikipedia: boolean;
      tavily: boolean;
      baseUrl?: string;
      wikipediaUrl?: string;
    };
    /** Per plan, per day. */
    limits: Record<string, { image: number; search: number }>;
  };
  hasCloudflareToken: boolean;
  hasTavilyKey: boolean;
  hasPrimaryKey: boolean;
  hasSpaceKey: boolean;
  /** Switched on and has what it needs. */
  ready: { image: boolean; search: boolean };
  imageModels: Array<{ id: string; name: string }>;
  plans: Array<{ id: string; name: string }>;
  /** Pictures made and searches run today (Dhaka), all users. */
  usedToday: { image: number; search: number };
  /** The search sources set up, in the order they're tried. */
  searchOrder: Array<{ id: SearchSourceKey; label: string }>;
  searchHealth: Partial<
    Record<SearchSourceKey, { ok: boolean; lastOk: string | null; lastFail: string | null; failingSince: string | null; lastError: string | null }>
  >;
  /** Today's searches by the source that answered. */
  searchesBySource: Partial<Record<SearchSourceKey, number>>;
}

export type SearchSourceKey = "primary" | "space" | "tavily" | "wikipedia";

export interface AdminToolTest {
  ok: boolean;
  message: string;
  ms: number;
  /** Image test: the picture, as a data URL. */
  preview?: string;
}
