/**
 * Analytics API shapes, shared by the admin Worker and the dashboard.
 * Money: provider costs are micro-USD (`…Micros`); revenue and expenses are BDT (taka).
 * Converted figures carry the exchange rate they used (see FxInfo).
 */

export type RangePreset = "today" | "yesterday" | "7d" | "30d" | "month" | "custom";
export type Grain = "hour" | "day" | "week" | "month";
export type Level = "operational" | "degraded" | "partial" | "down";
export type Severity = "INFO" | "WARNING" | "CRITICAL";

export interface RangeInfo {
  preset: RangePreset;
  /** Instants (ISO). `to` is exclusive and never after now. */
  from: string;
  to: string;
  /** Dhaka calendar dates covered, inclusive. */
  fromDate: string;
  toDate: string;
  label: string;
  grain: Grain;
  previous: { from: string; to: string; label: string } | null;
  timeZone: "Asia/Dhaka";
}

export interface Meta {
  range: RangeInfo;
  generatedAt: string;
  /** When the hourly summaries were last rebuilt (data is at most this old). */
  refreshedAt: string | null;
}

export interface FxInfo {
  /** USD→BDT used for "today"; each day's costs use that day's rate. */
  rate: number | null;
  date: string | null;
  source: string | null;
  fetchedAt: string | null;
}

/** Totals for a set of requests. Latency figures cover answered messages only. */
export interface UsageTotals {
  requests: number;
  ok: number;
  errors: number;
  aborted: number;
  identityReplies: number;
  imageRequests: number;
  /** Requests whose tokens were estimated (the provider didn't report usage). */
  estimatedRequests: number;
  inputTokens: number;
  outputTokens: number;
  inputCostMicros: number;
  outputCostMicros: number;
  /** Requests on a paid model with no known price: their cost isn't in the totals. */
  unknownCostRequests: number;
  /** Before Nov 2026: charged to users' premium credits. */
  billedMicros: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  avgTtftMs: number | null;
  p50TtftMs: number | null;
}

export interface SeriesPoint {
  /** Bucket start (ISO) and its labels in Dhaka time. */
  t: string;
  label: string;
  fullLabel: string;
  requests: number;
  ok: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  /** The same bucket in the previous period (when comparing). */
  prev?: { requests: number; ok: number; tokens: number; costMicros: number };
}

export interface Kpi {
  value: number;
  previous: number | null;
}

export interface AlertItem {
  id: string;
  rule: string;
  scope: string;
  scopeId: string;
  severity: Severity;
  title: string;
  detail: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

export interface StatusInfo {
  level: Level;
  /** Short reasons, worst first. Empty when operational. */
  reasons: string[];
  openAlerts: { critical: number; warning: number; info: number };
}

// ── Capacity ──

export type QuotaUnit = "requests" | "tokens" | "usd";
export type QuotaWindow = "minute" | "hour" | "day" | "month" | "total" | "unknown";

export interface QuotaLine {
  unit: QuotaUnit;
  window: QuotaWindow;
  limit: number | null;
  /** Used in the current window (our count for admin-entered limits; limit − remaining for reported ones). */
  used: number | null;
  remaining: number | null;
  resetAt: string | null;
  /** "admin" = entered on the provider page; "headers"/"balance" = reported by the provider. */
  source: "admin" | "headers" | "balance";
  /** For per-model limits: the model it applies to. */
  model: string | null;
  observedAt: string | null;
}

export interface CapacityBucket {
  unit: QuotaUnit;
  window: "day" | "month" | "total";
  /** Sum over connections with a known limit (shared accounts counted once). */
  limit: number;
  used: number;
  remaining: number;
  /** How many connections the known numbers cover. */
  covered: number;
}

export interface CapacityOverview {
  buckets: CapacityBucket[];
  connections: number;
  unlimited: number;
  /** Connections with no limit known at all. */
  notReported: number;
  /** Per-minute and unstated-window limits: shown, never added up. */
  other: Array<QuotaLine & { connection: string }>;
}

// ── Providers & models ──

export type HealthLevel = "healthy" | "degraded" | "down" | "idle" | "off";

export interface CallStats {
  attempts: number;
  okCalls: number;
  rateLimited: number;
  timeouts: number;
  authErrors: number;
  quotaErrors: number;
  otherErrors: number;
  avgCallMs: number | null;
  lastOkAt: string | null;
  lastFailAt: string | null;
}

export interface UsageRow extends UsageTotals {
  successRate: number | null;
}

export interface KeyRow {
  id: string;
  name: string;
  label: string;
  deleted: boolean;
  status: "ACTIVE" | "DISABLED" | "INVALID" | "DELETED";
  health: HealthLevel;
  usage: UsageRow;
  calls: CallStats;
  quotas: QuotaLine[];
  unlimited: boolean;
  quotaGroup: string | null;
}

export interface ProviderRow {
  id: string;
  name: string;
  enabled: boolean;
  deleted: boolean;
  health: HealthLevel;
  connections: number;
  usage: UsageRow;
  calls: CallStats;
  capacity: CapacityBucket[];
  keys: KeyRow[];
}

export interface ConnectionRow {
  providerId: string;
  providerName: string;
  keyId: string;
  keyName: string;
  providerModelId: string;
  upstreamModel: string;
  status: "OK" | "UNKNOWN" | "UNAVAILABLE" | "ERROR" | "GONE";
  usage: UsageRow;
  calls: CallStats;
}

export interface ModelRow {
  key: string;
  name: string;
  providers: string[];
  /** Categories this model is assigned to (Fast, Smart…). */
  assignedTo: string[];
  available: number;
  connectionsTotal: number;
  usage: UsageRow;
  connections: ConnectionRow[];
}

// ── Responses ──

export interface SummaryResponse extends Meta {
  status: StatusInfo;
  fx: FxInfo;
  kpis: {
    answered: Kpi;
    requests: Kpi;
    failed: Kpi;
    activeUsers: Kpi;
    activeGuests: Kpi;
    newUsers: Kpi;
    tokens: Kpi;
    inputTokens: Kpi;
    outputTokens: Kpi;
    costMicros: Kpi;
    costBdt: Kpi;
    revenueEarnedBdt: Kpi;
    cashBdt: Kpi;
    profitBdt: Kpi;
    successRate: Kpi;
    p50LatencyMs: Kpi;
    onlineNow: Kpi;
  };
  series: SeriesPoint[];
  alerts: AlertItem[];
  topProviders: Array<{ id: string; name: string; requests: number; tokens: number; costMicros: number; successRate: number | null }>;
  topModels: Array<{ key: string; name: string; requests: number; tokens: number; costMicros: number; successRate: number | null }>;
  plans: PlanRow[];
  capacity: CapacityOverview;
}

export interface TokensResponse extends Meta {
  totals: UsageTotals;
  previous: UsageTotals | null;
  series: SeriesPoint[];
  capacity: CapacityOverview;
  byProvider: Array<{ id: string; name: string; deleted: boolean; inputTokens: number; outputTokens: number; capacity: CapacityBucket[] }>;
  saver: TokenSaverStats;
}

/** The token saver in the range: estimated input before and after trimming (characters ÷ 4). */
export interface TokenSaverStats {
  /** Messages with the saver's numbers (MEASURE or ON). */
  measured: number;
  /** Of those, sent trimmed (ON). */
  sentTrimmed: number;
  before: number;
  after: number;
  /** Messages where earlier messages were left out (or would have been). */
  historyTrimmed: number;
  avgMs: number | null;
  /** Input tokens providers said they served from their cache (all messages in the range). */
  cachedTokens: number;
  /** The running summaries' calls (not charged to users). */
  summaryCalls: number;
  summaryTokens: number;
}

/** GET/PUT /api/admin/settings/token-saver */
export interface TokenSaverSettingsBody {
  mode: "OFF" | "MEASURE" | "ON";
  summaries: boolean;
  historyBudget: Record<"FAST" | "SMART" | "EXPERT" | "CODING" | "GUEST" | "VISION", number>;
  fileBudget: number;
}

export interface ProvidersResponse extends Meta {
  providers: ProviderRow[];
  models: ModelRow[];
  /** Not answered by any provider (identity replies, setup failures): keeps totals reconciled. */
  notRouted: UsageRow;
  totals: UsageRow;
}

export interface PlanRow {
  id: string;
  name: string;
  priceBdt: number;
  /** People on this plan now (guest: guest accounts active in the range). */
  holders: number;
  activeUsers: number;
  usage: UsageRow;
  avgTokensPerUser: number | null;
  costPerUserMicros: number | null;
  topModes: Array<{ id: string; name: string; requests: number }>;
  revenueEarnedBdt: number;
  cashBdt: number;
  trend: number[];
}

export interface UsersResponse extends Meta {
  kpis: {
    registered: Kpi;
    onlineNow: Kpi;
    dau: Kpi;
    wau: Kpi;
    mau: Kpi;
    newUsers: Kpi;
    activeGuests: Kpi;
    phoneVerified: Kpi;
    freeUsers: Kpi;
    complimentary: Kpi;
  };
  passes: Array<{ planId: string; name: string; active: number; previous: number | null }>;
  daily: Array<{
    date: string;
    label: string;
    activeUsers: number;
    activeGuests: number;
    newUsers: number;
    registered: number;
    passes: Record<string, number>;
  }>;
  plans: PlanRow[];
  heavyUsers: Array<{
    id: string;
    name: string;
    planId: string;
    requests: number;
    tokens: number;
    costMicros: number;
    errors: number;
    sessions: number;
    activeSeconds: number;
    deleted: boolean;
    guest: boolean;
  }>;
  nearLimit: Array<{ id: string; name: string; planId: string; window: string; used: number; limit: number; resetsAt: string | null }>;
}

export interface ActivityResponse extends Meta {
  metric: "requests" | "tokens" | "users";
  /** [weekday 0=Sun..6][hour 0..23] in Dhaka time. */
  heatmap: { requests: number[][]; tokens: number[][]; users: number[][]; days: number[] };
  hourProfile: Array<{ hour: number; requests: number; prev: number | null }>;
  peaks: {
    busiestHour: { at: string; requests: number } | null;
    mostTokensHour: { at: string; tokens: number } | null;
    peakPerMinute: { at: string; requests: number } | null;
    peakConcurrent: { at: string; chats: number } | null;
    avgPerHour: number;
    avgPerMinute: number;
    avgLatencyMs: number | null;
    avgTtftMs: number | null;
    p95LatencyMs: number | null;
  };
  modes: Array<{ id: string; name: string; requests: number; users: number; tokens: number; costMicros: number; share: number }>;
  features: Array<{ id: string; name: string; requests: number; users: number; tokens: number; costMicros: number }>;
  coding: {
    /** Everything sent from the Code workspace (every plan, any effort). */
    workspace: {
      requests: number;
      users: number;
      tokens: number;
      /** What was taken from users' allowances (× each effort's multiplier). */
      weightedTokens: number;
      costMicros: number;
      /** Which efforts it was used with (guests' Fast shows as Guest). */
      efforts: Array<{ id: string; name: string; requests: number; users: number }>;
    };
    /** The Code effort (Max only): the Coding pool. */
    effort: {
      requests: number;
      users: number;
      /** Actual tokens, and what was taken from users' allowances (× the Code multiplier). */
      tokens: number;
      weightedTokens: number;
      /** What the providers charged. */
      costMicros: number;
      errors: number;
      /** null without requests. */
      errorRate: number | null;
      models: Array<{ key: string; name: string; requests: number }>;
    };
  };
  topModels: Array<{ key: string; name: string; requests: number }>;
  topProviders: Array<{ id: string; name: string; requests: number }>;
  conversations: {
    started: number;
    avgMessages: number | null;
    avgTokens: number | null;
    avgRequestsPerUser: number | null;
    avgSessionSeconds: number | null;
    avgMessagesPerSession: number | null;
  };
}

export interface HealthResponse extends Meta {
  status: StatusInfo;
  layers: Array<{ id: string; name: string; level: Level; detail: string }>;
  failures: Array<{ group: "setup" | "rejected" | "provider" | "stream" | "cancelled"; kind: string; count: number }>;
  uptime: { checks: number; passing: number; ratio: number | null; lastCheckAt: string | null; dbMs: number | null; liveDbMs: number | null };
  dbSeries: Array<{ t: string; label: string; fullLabel: string; ms: number | null; ok: boolean }>;
  providers: ProviderRow[];
  routes: Array<{
    modelId: string;
    mode: string;
    providerId: string;
    providerName: string;
    upstreamModel: string;
    enabled: boolean;
    working: number;
    connections: number;
    calls: CallStats;
  }>;
  alerts: AlertItem[];
  recentErrors: Array<{
    at: string;
    provider: string | null;
    connection: string | null;
    model: string | null;
    kind: string;
    status: number | null;
    message: string | null;
  }>;
}

export interface FinanceResponse extends Meta {
  fx: FxInfo;
  cards: {
    cashBdt: Kpi;
    earnedBdt: Kpi;
    pending: { count: number; amountBdt: number };
    rejected: { count: number; amountBdt: number };
    refunded: { count: number; amountBdt: number };
    approved: { count: number; amountBdt: number };
    costMicros: Kpi;
    costBdt: Kpi;
    expensesBdt: Kpi;
    profitBdt: Kpi;
    unknownCostRequests: number;
  };
  byPlan: Array<{
    planId: string;
    name: string;
    priceBdt: number;
    payingSubscribers: number;
    complimentary: number;
    cashBdt: number;
    earnedBdt: number;
    costMicros: number;
    costBdt: number;
    avgCostPerSubscriberBdt: number | null;
    avgRevenuePerSubscriberBdt: number | null;
    grossProfitBdt: number;
    marginPct: number | null;
  }>;
  monthly: Array<{ month: string; label: string; cashBdt: number; earnedBdt: number; costBdt: number; expensesBdt: number; profitBdt: number }>;
  costs: {
    byProvider: Array<{ id: string; name: string; costMicros: number; requests: number }>;
    byModel: Array<{ key: string; name: string; costMicros: number; requests: number }>;
    byPlan: Array<{ id: string; name: string; costMicros: number; requests: number; users: number }>;
    inputMicros: number;
    outputMicros: number;
    perMessageMicros: number | null;
    perActiveUserMicros: number | null;
    freeUsersMicros: number;
    paidUsersMicros: number;
  };
  passes: Array<{
    id: string;
    userId: string;
    user: string;
    planId: string;
    planName: string;
    startsAt: string;
    endsAt: string;
    paidBdt: number;
    earnedInRangeBdt: number;
    costMicros: number;
    costBdt: number;
    marginBdt: number;
    status: string;
  }>;
  forecast: {
    daysElapsed: number;
    daysInMonth: number;
    costMtdMicros: number;
    costMonthMicros: number;
    costPerDayMicros: number;
    cashMtdBdt: number;
    cashMonthBdt: number;
    expiringPasses: number;
    expiringValueBdt: number;
    requestsPerDay: number;
    tokensPerDay: number;
  };
  expenses: Array<{ id: string; date: string; category: string; amount: number; currency: "BDT" | "USD"; amountBdt: number | null; note: string | null }>;
}

export interface OptionsResponse {
  plans: Array<{ id: string; name: string }>;
  providers: Array<{ id: string; name: string }>;
  keys: Array<{ id: string; providerId: string; name: string }>;
  models: Array<{ key: string; name: string }>;
}

export const EXPENSE_CATEGORIES = [
  "Hosting & infrastructure",
  "SMS & messaging",
  "Payment fees",
  "Salaries",
  "Marketing",
  "Software & tools",
  "Other",
] as const;
