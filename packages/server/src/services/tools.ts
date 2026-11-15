/**
 * The chat box's "+" tools: Create image (Cloudflare Workers AI, with a Llama Guard safety check first)
 * and Web search (your own SearXNG server, a backup on a free Hugging Face Space, then Wikipedia; Tavily
 * optional). Settings and keys are set in the admin (Chat tools page); keys are encrypted with
 * ENCRYPTION_KEY and never leave the server. Each plan gets a daily allowance per tool.
 */
import { decryptSecret, encryptSecret, importEncryptionKey } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import type { ChatTool, WebSource } from "@repo/shared";

const KEY = "tools";
const DAY = 86_400_000;
const DHAKA_OFFSET = 6 * 3_600_000;

interface ImageModel {
  id: string;
  name: string;
  /** How Cloudflare takes the request: JSON, or form fields (the FLUX.2 models). */
  input: "json" | "form";
  /** Sent with every picture: size and steps (steps are what most models charge for). */
  params: Readonly<Record<string, number>>;
}
/**
 * Cloudflare's own image models. They all draw on the account's free 10,000 neurons a day; "free a day"
 * is how many 1024×1024 pictures that covers, safety check included (Cloudflare's prices, Nov 2026).
 * Not offered: the "third-party" models in Cloudflare's catalog (billed separately), and SDXL / SDXL
 * Lightning / DreamShaper, which Cloudflare retires on 2026-11-20.
 */
export const IMAGE_MODELS = [
  { id: "@cf/black-forest-labs/flux-1-schnell", name: "FLUX.1 schnell (good, ~140 free a day)", input: "json", params: { steps: 4 } },
  { id: "@cf/black-forest-labs/flux-2-klein-4b", name: "FLUX.2 klein 4B (better, ~85 free a day)", input: "form", params: { width: 1024, height: 1024 } },
  { id: "@cf/black-forest-labs/flux-2-klein-9b", name: "FLUX.2 klein 9B (very good, ~7 free a day)", input: "form", params: { width: 1024, height: 1024 } },
  { id: "@cf/black-forest-labs/flux-2-dev", name: "FLUX.2 dev (very good, ~3 free a day)", input: "form", params: { width: 1024, height: 1024, steps: 20 } },
  {
    id: "@cf/leonardo/phoenix-1.0",
    name: "Leonardo Phoenix 1.0 (good at text in pictures, ~4 free a day)",
    input: "json",
    params: { width: 1024, height: 1024, num_steps: 25 },
  },
  { id: "@cf/leonardo/lucid-origin", name: "Leonardo Lucid Origin (~3 free a day)", input: "json", params: { width: 1024, height: 1024, steps: 20 } },
] as const satisfies readonly ImageModel[];

/** The model for a saved id; one that's no longer offered (e.g. a retired SDXL) falls back to the first. */
export function imageModel(id: string): ImageModel {
  return IMAGE_MODELS.find((m) => m.id === id) ?? IMAGE_MODELS[0];
}

/**
 * The request for one picture. `size` and `steps` replace the model's own: the admin's Test uses them
 * to make a small, cheap picture.
 */
export function imageRequest(
  modelId: string,
  prompt: string,
  override: { size?: number; steps?: number } = {},
): { body: string | FormData; headers: Record<string, string> } {
  const model = imageModel(modelId);
  const params: Record<string, number> = { ...model.params };
  if (override.size && "width" in params) params.width = params.height = override.size;
  if (override.steps) for (const k of ["steps", "num_steps"]) if (k in params) params[k] = override.steps;
  const text = prompt.slice(0, 2048);
  if (model.input === "form") {
    // fetch adds the multipart content type (with its boundary) itself.
    const form = new FormData();
    form.set("prompt", text);
    for (const [k, v] of Object.entries(params)) form.set(k, String(v));
    return { body: form, headers: {} };
  }
  return { body: JSON.stringify({ prompt: text, ...params }), headers: { "content-type": "application/json" } };
}
const SAFETY_MODEL = "@cf/meta/llama-guard-3-8b";

export interface ToolsSettings {
  image: { enabled: boolean; accountId: string; model: string; /** For tests and proxies. */ baseUrl?: string };
  search: {
    enabled: boolean;
    maxResults: number;
    /** Your SearXNG server (the main source). AiKhane sends its secret in the X-AiKhane-Key header. */
    primaryUrl: string;
    /**
     * The backup: a free Hugging Face Space (infra/search/huggingface) that answers like SearXNG, with
     * its own key in X-AiKhane-Key.
     */
    spaceUrl: string;
    /** Wikipedia when the servers fail: free, no key. */
    wikipedia: boolean;
    /** Tavily (a paid API with a free monthly allowance), after the servers, when switched on and its key is saved. */
    tavily: boolean;
    /** For tests and proxies: Tavily's and Wikipedia's addresses. */
    baseUrl?: string;
    wikipediaUrl?: string;
  };
  /** Per plan, per day. Plans not listed get the "free" numbers; guests never get tools. */
  limits: Record<string, Record<ChatTool, number>>;
}

export const DEFAULT_TOOLS: ToolsSettings = {
  image: { enabled: false, accountId: "", model: IMAGE_MODELS[0].id },
  search: { enabled: false, maxResults: 5, primaryUrl: "", spaceUrl: "", wikipedia: true, tavily: false },
  limits: {
    free: { image: 3, search: 10 },
    plus: { image: 10, search: 30 },
    pro: { image: 25, search: 100 },
    max: { image: 50, search: 200 },
  },
};

interface Stored {
  settings: unknown;
  /** Encrypted with ENCRYPTION_KEY. */
  secrets?: Partial<Record<ToolSecret, string>>;
}

/** The keys an admin can save. */
export const TOOL_SECRETS = ["cloudflareToken", "tavilyKey", "primaryKey", "spaceKey"] as const;
export type ToolSecret = (typeof TOOL_SECRETS)[number];

function withDefaults(raw: unknown): ToolsSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ToolsSettings>;
  const image = { ...DEFAULT_TOOLS.image, ...(r.image ?? {}) };
  return {
    // A saved model Cloudflare no longer offers falls back to the default.
    image: { ...image, model: imageModel(image.model).id },
    search: withoutRemovedFields({ ...DEFAULT_TOOLS.search, ...(r.search ?? {}) }),
    limits: { ...DEFAULT_TOOLS.limits, ...(r.limits ?? {}) },
  };
}

/** Settings saved before a source was removed (the Render backup's backupUrl) shouldn't come back. */
function withoutRemovedFields(search: ToolsSettings["search"] & { backupUrl?: unknown }): ToolsSettings["search"] {
  const { backupUrl: _removed, ...rest } = search;
  return rest;
}

async function readStored(prisma: PrismaClient): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  return (row?.value as Stored | undefined) ?? { settings: null };
}

export interface ToolsState {
  settings: ToolsSettings;
  hasCloudflareToken: boolean;
  hasTavilyKey: boolean;
  hasPrimaryKey: boolean;
  hasSpaceKey: boolean;
}

export async function getToolsSettings(prisma: PrismaClient): Promise<ToolsState> {
  const stored = await readStored(prisma);
  const has = (k: ToolSecret) => Boolean(stored.secrets?.[k]);
  return {
    settings: withDefaults(stored.settings),
    hasCloudflareToken: has("cloudflareToken"),
    hasTavilyKey: has("tavilyKey"),
    hasPrimaryKey: has("primaryKey"),
    hasSpaceKey: has("spaceKey"),
  };
}

/**
 * A search server's key as pasted by an admin. People often copy the whole line from the server's .env
 * (SEARCH_KEY=…), sometimes in quotes: keep only the key itself.
 */
export function cleanServerKey(value: string): string {
  return value
    .trim()
    .replace(/^SEARCH_KEY\s*=\s*/i, "")
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

/** Saves settings. For each key: a string replaces it, "" removes it, undefined keeps it. */
export async function saveToolsSettings(
  prisma: PrismaClient,
  encryptionKeyBase64: string,
  settings: ToolsSettings,
  keys: Partial<Record<ToolSecret, string>> = {},
) {
  const current = await readStored(prisma);
  // Only keys still in use are kept (a removed source's key is dropped).
  const secrets: Partial<Record<ToolSecret, string>> = {};
  for (const name of TOOL_SECRETS) if (current.secrets?.[name]) secrets[name] = current.secrets[name];
  const key = await importEncryptionKey(encryptionKeyBase64);
  for (const name of TOOL_SECRETS) {
    const value = keys[name];
    if (value === "") delete secrets[name];
    else if (value !== undefined) secrets[name] = await encryptSecret(key, value.trim());
  }
  const value = JSON.parse(JSON.stringify({ settings, secrets }));
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/** The decrypted keys, for calling the services. */
export type ToolKeys = Record<ToolSecret, string | null>;

export async function getToolKeys(prisma: PrismaClient, encryptionKeyBase64: string): Promise<ToolKeys> {
  const secrets = (await readStored(prisma)).secrets ?? {};
  const key = await importEncryptionKey(encryptionKeyBase64);
  const out = {} as ToolKeys;
  for (const name of TOOL_SECRETS) out[name] = secrets[name] ? await decryptSecret(key, secrets[name]) : null;
  return out;
}

/** Switched on and has what it needs. */
export function toolReady(state: ToolsState, tool: ChatTool): boolean {
  return tool === "image"
    ? state.settings.image.enabled && Boolean(state.settings.image.accountId.trim()) && state.hasCloudflareToken
    : state.settings.search.enabled && searchSourceIds(state).length > 0;
}

/** Today's allowance for a plan (guests: none). */
export function toolLimit(settings: ToolsSettings, planId: string, isGuest: boolean, tool: ChatTool): number {
  if (isGuest) return 0;
  return (settings.limits[planId] ?? settings.limits.free ?? DEFAULT_TOOLS.limits.free!)[tool] ?? 0;
}

/** Today in Dhaka (UTC+6): its start and the next midnight, as instants. */
export function dhakaDay(now = new Date()): { start: Date; end: Date } {
  const start = Math.floor((now.getTime() + DHAKA_OFFSET) / DAY) * DAY - DHAKA_OFFSET;
  return { start: new Date(start), end: new Date(start + DAY) };
}

/** How many times the user used a tool today (pictures that were made; searches that ran). */
export async function toolUsedToday(prisma: PrismaClient, userId: string, tool: ChatTool, now = new Date()): Promise<number> {
  const { start } = dhakaDay(now);
  return prisma.requestLog.count({ where: { userId, tool, createdAt: { gte: start }, ...(tool === "image" ? { status: "OK" as const } : {}) } });
}

// ── Calls to the services ──

export class ToolError extends Error {
  constructor(
    readonly kind: "upstream" | "timeout" | "bad_response",
    message: string,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

async function call(url: string, init: RequestInit, timeoutMs: number, doFetch: Fetch = fetch): Promise<Response> {
  try {
    return await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const name = (err as Error).name;
    throw new ToolError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "upstream", (err as Error).message);
  }
}

const cloudflareBase = (s: ToolsSettings["image"]) =>
  (s.baseUrl?.replace(/\/+$/, "") || "https://api.cloudflare.com/client/v4") + `/accounts/${encodeURIComponent(s.accountId.trim())}/ai/run/`;

/** The error a Cloudflare API reply carries, for logs. */
async function cloudflareError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const j = JSON.parse(text) as { errors?: Array<{ message?: string }> };
    return `${res.status}: ${j.errors?.[0]?.message ?? text.slice(0, 200)}`;
  } catch {
    return `${res.status}: ${text.slice(0, 200)}`;
  }
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64.replace(/^data:[^,]+,/, ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** PNG, JPEG or WebP from the first bytes; null for anything else. */
export function imageMime(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return null;
}

/**
 * Is this picture request safe to make? Llama Guard 3 on the same Cloudflare account.
 * Returns the hazard categories when it isn't (e.g. ["S4"]).
 */
export async function checkImagePrompt(
  s: ToolsSettings["image"],
  token: string,
  prompt: string,
  doFetch?: Fetch,
): Promise<{ safe: boolean; categories: string[] }> {
  const res = await call(
    cloudflareBase(s) + SAFETY_MODEL,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: `Create an image of: ${prompt}` }], response_format: { type: "json_object" } }),
    },
    20_000,
    doFetch,
  );
  if (!res.ok) throw new ToolError("upstream", `safety check ${await cloudflareError(res)}`);
  return parseGuard(await res.json().catch(() => null));
}

/** Llama Guard's answer in either form: { safe, categories } or the text "safe" / "unsafe\nS4". */
export function parseGuard(body: unknown): { safe: boolean; categories: string[] } {
  const r = (body as { result?: { response?: unknown } } | null)?.result?.response ?? (body as { response?: unknown } | null)?.response;
  if (r && typeof r === "object" && typeof (r as { safe?: unknown }).safe === "boolean") {
    const o = r as { safe: boolean; categories?: unknown };
    return { safe: o.safe, categories: Array.isArray(o.categories) ? o.categories.map(String) : [] };
  }
  if (typeof r === "string") {
    const text = r.trim().toLowerCase();
    if (text.startsWith("safe")) return { safe: true, categories: [] };
    if (text.startsWith("unsafe")) return { safe: false, categories: r.match(/S\d+/g) ?? [] };
  }
  throw new ToolError("bad_response", "the safety check gave an answer it couldn't read");
}

/** Makes a picture. FLUX answers JSON with a base64 JPEG; the SDXL models answer with the image itself. */
export async function generateImage(
  s: ToolsSettings["image"],
  token: string,
  prompt: string,
  doFetch?: Fetch,
  override: { size?: number; steps?: number } = {},
): Promise<{ bytes: Uint8Array; mime: string }> {
  const model = imageModel(s.model);
  const req = imageRequest(model.id, prompt, override);
  const res = await call(
    cloudflareBase(s) + model.id,
    { method: "POST", headers: { authorization: `Bearer ${token}`, ...req.headers }, body: req.body },
    90_000,
    doFetch,
  );
  if (!res.ok) throw new ToolError("upstream", `image ${await cloudflareError(res)}`);
  let bytes: Uint8Array;
  if ((res.headers.get("content-type") ?? "").startsWith("image/")) bytes = new Uint8Array(await res.arrayBuffer());
  else {
    const body = (await res.json().catch(() => null)) as { result?: { image?: string }; image?: string } | null;
    const b64 = body?.result?.image ?? body?.image;
    if (!b64) throw new ToolError("bad_response", "no image in the reply");
    bytes = fromBase64(b64);
  }
  const mime = imageMime(bytes);
  if (!mime) throw new ToolError("bad_response", "the reply wasn't a picture");
  return { bytes, mime };
}

export interface SearchResult {
  title: string;
  url: string;
  content: string;
  published?: string;
}

/** Tavily search ("basic": 1 credit). Results without a web address are dropped. */
export async function webSearch(s: ToolsSettings["search"], apiKey: string, query: string, doFetch?: Fetch): Promise<SearchResult[]> {
  const res = await call(
    (s.baseUrl?.replace(/\/+$/, "") || "https://api.tavily.com") + "/search",
    {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ query: query.slice(0, 400), max_results: Math.min(Math.max(s.maxResults, 1), 10), search_depth: "basic", include_answer: false }),
    },
    12_000,
    doFetch,
  );
  if (!res.ok) throw new ToolError("upstream", `search ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const body = (await res.json().catch(() => null)) as { results?: Array<Record<string, unknown>> } | null;
  return (body?.results ?? [])
    .map((r) => ({
      title: String(r.title ?? "").trim() || String(r.url ?? ""),
      url: String(r.url ?? ""),
      content: String(r.content ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1200),
      published: typeof r.published_date === "string" ? r.published_date : undefined,
    }))
    .filter((r) => /^https?:\/\//i.test(r.url) && !isAdultSite(r.url));
}

// ── Web search sources: your SearXNG → Hugging Face Space → Tavily (optional) → Wikipedia ──

export type SearchSourceId = "primary" | "space" | "tavily" | "wikipedia";
export const SEARCH_SOURCE_LABEL: Record<SearchSourceId, string> = {
  primary: "Your search server",
  space: "Hugging Face backup",
  tavily: "Tavily",
  wikipedia: "Wikipedia",
};
/** The search servers: each answers like SearXNG and only to requests carrying its own key. */
export const SEARCH_SERVERS = ["primary", "space"] as const;
export type SearchServerId = (typeof SEARCH_SERVERS)[number];
export const SEARCH_SERVER_URL = { primary: "primaryUrl", space: "spaceUrl" } as const satisfies Record<SearchServerId, keyof ToolsSettings["search"]>;
const SERVER_KEY = { primary: "primaryKey", space: "spaceKey" } as const satisfies Record<SearchServerId, ToolSecret>;
const isServer = (id: SearchSourceId): id is SearchServerId => (SEARCH_SERVERS as readonly string[]).includes(id);
/** How long each source may take. The backup is a slower free server. */
const SOURCE_TIMEOUT: Record<SearchSourceId, number> = { primary: 6_000, space: 15_000, tavily: 12_000, wikipedia: 8_000 };
/** The 5-minute health check waits longer for the free backup, in case it has to wake up. */
const HEALTH_TIMEOUT: Record<SearchServerId, number> = { primary: 10_000, space: 60_000 };
/** A source that just failed is skipped this long, so a dead server doesn't slow every search. */
const SKIP_AFTER_FAILURE_MS = 2 * 60_000;

/** The sources set up, in the order they're tried. */
export function searchSourceIds(state: Pick<ToolsState, "settings" | "hasTavilyKey">): SearchSourceId[] {
  const s = state.settings.search;
  const ids: SearchSourceId[] = [];
  for (const id of SEARCH_SERVERS) if (s[SEARCH_SERVER_URL[id]].trim()) ids.push(id);
  if (s.tavily && state.hasTavilyKey) ids.push("tavily");
  if (s.wikipedia) ids.push("wikipedia");
  return ids;
}

const trimSlash = (url: string) => url.trim().replace(/\/+$/, "");

/**
 * Adult sites never reach users, whatever a search engine sends despite SafeSearch. Matched on the
 * site's address only (known sites and unmistakable words), so ordinary pages aren't caught.
 */
const ADULT_HOST =
  /(^|[.-])(porn\w*|xxx|xvideos?|xnxx|xhamster\w*|redtube|youporn|spankbang|brazzers|onlyfans|chaturbate|stripchat|bongacams|livejasmin|hentai\w*|nhentai|rule34|fapello|erome|motherless|tube8|beeg|eporner|tnaflix|camsoda|cam4|myfreecams|sexcam\w*|adultfriendfinder)([.-]|$)|(^|\.)sex\.com$/i;
export function isAdultSite(url: string): boolean {
  try {
    return ADULT_HOST.test(new URL(url).hostname);
  } catch {
    return true; // not a web address: drop it
  }
}
const SEARXNG_KEY_HEADER = "X-AiKhane-Key";

/** Each server answers only requests carrying its own key (checked by Caddy in front of SearXNG, or by the Space's app). */
function searxngHeaders(id: SearchServerId, keys: ToolKeys): Record<string, string> {
  const key = keys[SERVER_KEY[id]];
  return { accept: "application/json", ...(key ? { [SEARXNG_KEY_HEADER]: key } : {}) };
}

/** One SearXNG search (JSON format must be on in its settings). Throws when it fails or finds nothing. */
export async function searxngSearch(
  baseUrl: string,
  headers: Record<string, string>,
  query: string,
  maxResults: number,
  timeoutMs: number,
  doFetch?: Fetch,
): Promise<SearchResult[]> {
  const url = `${trimSlash(baseUrl)}/search?${new URLSearchParams({ q: query.slice(0, 400), format: "json", safesearch: "2", categories: "general" })}`;
  const res = await call(url, { headers }, timeoutMs, doFetch);
  if (!res.ok) throw new ToolError("upstream", `${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
  const body = (await res.json().catch(() => null)) as { results?: Array<Record<string, unknown>>; unresponsive_engines?: unknown[] } | null;
  if (!body || !Array.isArray(body.results)) throw new ToolError("bad_response", "not SearXNG JSON (is format=json switched on?)");
  const results = body.results
    .map((r) => ({
      title: String(r.title ?? "").trim() || String(r.url ?? ""),
      url: String(r.url ?? ""),
      content: String(r.content ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1200),
      published: typeof r.publishedDate === "string" && r.publishedDate ? r.publishedDate : undefined,
    }))
    .filter((r) => /^https?:\/\//i.test(r.url) && !isAdultSite(r.url))
    .slice(0, maxResults);
  if (!results.length) {
    const blocked = Array.isArray(body.unresponsive_engines) ? body.unresponsive_engines.length : 0;
    throw new ToolError("bad_response", blocked ? `no results (${blocked} search engines didn't answer)` : "no results");
  }
  return results;
}

/** Wikipedia (Bangla Wikipedia for Bangla questions): the top articles' opening paragraphs. */
export async function wikipediaSearch(query: string, maxResults: number, baseUrl?: string, doFetch?: Fetch): Promise<SearchResult[]> {
  const base = baseUrl ? trimSlash(baseUrl) : `https://${hasBangla(query) ? "bn" : "en"}.wikipedia.org`;
  const n = String(Math.min(Math.max(maxResults, 1), 10));
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: query.slice(0, 300),
    gsrlimit: n,
    prop: "extracts|info",
    exintro: "1",
    explaintext: "1",
    exsentences: "6",
    exlimit: n,
    inprop: "url",
  });
  // Wikimedia asks automated clients to say who they are.
  const res = await call(
    `${base}/w/api.php?${params}`,
    { headers: { "user-agent": "AiKhane/1.0 (chat web search fallback)", accept: "application/json" } },
    SOURCE_TIMEOUT.wikipedia,
    doFetch,
  );
  if (!res.ok) throw new ToolError("upstream", `wikipedia ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    query?: { pages?: Array<{ title?: string; fullurl?: string; extract?: string; index?: number }> };
  } | null;
  const results = (body?.query?.pages ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((pg) => ({ title: pg.title ?? "", url: pg.fullurl ?? "", content: (pg.extract ?? "").replace(/\s+/g, " ").trim().slice(0, 1200) }))
    .filter((r) => /^https?:\/\//i.test(r.url) && r.content && !isAdultSite(r.url));
  if (!results.length) throw new ToolError("bad_response", "no Wikipedia articles");
  return results;
}

/**
 * One source on its own: used by the failover below and by the admin's Test buttons (which allow the
 * free backup a full minute, in case a sleeping server has to wake up).
 */
export async function searchWithSource(
  state: ToolsState,
  keys: ToolKeys,
  id: SearchSourceId,
  query: string,
  opts: { timeoutMs?: number; fetch?: Fetch } = {},
): Promise<SearchResult[]> {
  const s = state.settings.search;
  const timeout = opts.timeoutMs ?? SOURCE_TIMEOUT[id];
  if (isServer(id)) {
    const url = s[SEARCH_SERVER_URL[id]];
    if (!url.trim()) throw new ToolError("bad_response", "add the address first");
    return searxngSearch(url, searxngHeaders(id, keys), query, s.maxResults, timeout, opts.fetch);
  }
  if (id === "tavily") {
    if (!keys.tavilyKey) throw new ToolError("bad_response", "add the Tavily key first");
    return webSearch(s, keys.tavilyKey, query, opts.fetch);
  }
  return wikipediaSearch(query, s.maxResults, s.wikipediaUrl, opts.fetch);
}

// Per Worker instance: when each source last failed (skipped for a couple of minutes after).
const skipUntil = new Map<SearchSourceId, number>();

export interface SearchOutcome {
  results: SearchResult[];
  /** Which source answered; null when none did. */
  source: SearchSourceId | null;
  /** What went wrong with each source tried before (or instead of) the one that answered. */
  failures: Array<{ source: SearchSourceId; error: string }>;
}

/**
 * Searches with the first source that works: your server, then the Hugging Face backup, then Tavily
 * (if on), then Wikipedia. A source that failed a moment ago is skipped for 2 minutes (unless every source is).
 * Health changes are recorded for the admin page and alerts.
 */
export async function runWebSearch(
  prisma: PrismaClient,
  state: ToolsState,
  keys: ToolKeys,
  query: string,
  opts: { now?: Date; fetch?: Fetch } = {},
): Promise<SearchOutcome> {
  const now = opts.now ?? new Date();
  const ids = searchSourceIds(state);
  const fresh = ids.filter((id) => (skipUntil.get(id) ?? 0) <= now.getTime());
  const order = fresh.length ? fresh : ids;
  const failures: SearchOutcome["failures"] = [];
  for (const id of order) {
    try {
      const results = await searchWithSource(state, keys, id, query, { fetch: opts.fetch });
      if (!results.length) throw new ToolError("bad_response", "no results");
      skipUntil.delete(id);
      if (id !== "wikipedia") await recordSearchHealth(prisma, id, null, now).catch(() => {});
      return { results, source: id, failures };
    } catch (err) {
      const error = (err as Error).message.slice(0, 200);
      failures.push({ source: id, error });
      // "No results" from a working server isn't an outage.
      const outage = !(err instanceof ToolError && err.kind === "bad_response" && error.startsWith("no results") && !error.includes("didn't answer"));
      if (outage) {
        skipUntil.set(id, now.getTime() + SKIP_AFTER_FAILURE_MS);
        if (id !== "wikipedia") await recordSearchHealth(prisma, id, error, now).catch(() => {});
      }
    }
  }
  return { results: [], source: null, failures };
}

// ── Health (admin page, alerts) ──

const HEALTH_KEY = "tools.searchHealth";

export interface SourceHealth {
  ok: boolean;
  lastOk: string | null;
  lastFail: string | null;
  /** When it started failing (null while it works). */
  failingSince: string | null;
  lastError: string | null;
}
export type SearchHealth = Partial<Record<SearchSourceId, SourceHealth>>;

export async function getSearchHealth(prisma: PrismaClient): Promise<SearchHealth> {
  const row = await prisma.setting.findUnique({ where: { key: HEALTH_KEY } });
  return (row?.value as SearchHealth | undefined) ?? {};
}

/**
 * Records a success (error = null) or a failure. Written only when something changes (works ↔ fails,
 * or "last OK" is over 10 minutes old), so busy searching doesn't mean a write per search.
 */
export async function recordSearchHealth(prisma: PrismaClient, id: SearchSourceId, error: string | null, now = new Date()) {
  const all = await getSearchHealth(prisma);
  const prev = all[id];
  const at = now.toISOString();
  let next: SourceHealth;
  if (error === null) {
    if (prev?.ok && prev.lastOk && now.getTime() - Date.parse(prev.lastOk) < 10 * 60_000) return;
    next = { ok: true, lastOk: at, lastFail: prev?.lastFail ?? null, failingSince: null, lastError: prev?.lastError ?? null };
  } else {
    if (prev && !prev.ok && prev.lastError === error && prev.lastFail && now.getTime() - Date.parse(prev.lastFail) < 10 * 60_000) return;
    next = { ok: false, lastOk: prev?.lastOk ?? null, lastFail: at, failingSince: prev && !prev.ok ? (prev.failingSince ?? at) : at, lastError: error };
  }
  const value = JSON.parse(JSON.stringify({ ...all, [id]: next }));
  await prisma.setting.upsert({ where: { key: HEALTH_KEY }, create: { key: HEALTH_KEY, value }, update: { value } });
}

/**
 * The 5-minute job: is each search server up? (/healthz, with the key.) It also keeps the free Hugging
 * Face backup awake: free Spaces go to sleep after a while without visitors.
 */
export async function checkSearchServers(prisma: PrismaClient, encryptionKeyBase64: string, now = new Date(), doFetch?: Fetch) {
  const state = await getToolsSettings(prisma);
  if (!state.settings.search.enabled) return { skipped: "web search is off" };
  const keys = await getToolKeys(prisma, encryptionKeyBase64);
  // All servers are asked at once; the answers are recorded one by one (they share one settings row).
  const checked = await Promise.all(
    SEARCH_SERVERS.filter((id) => state.settings.search[SEARCH_SERVER_URL[id]].trim()).map(async (id) => {
      try {
        const res = await call(
          `${trimSlash(state.settings.search[SEARCH_SERVER_URL[id]])}/healthz`,
          { headers: searxngHeaders(id, keys) },
          HEALTH_TIMEOUT[id],
          doFetch,
        );
        if (!res.ok) throw new ToolError("upstream", `${res.status}`);
        return { id, error: null };
      } catch (err) {
        return { id, error: `health check: ${(err as Error).message}`.slice(0, 200) };
      }
    }),
  );
  const out: Record<string, string> = {};
  for (const { id, error } of checked) {
    if (!error) skipUntil.delete(id);
    await recordSearchHealth(prisma, id, error, now);
    out[id] = error ?? "ok";
  }
  return out;
}

/** What to search for: the message, with the previous question added when the message is a short follow-up. */
export function searchQuery(content: string, previousQuestion?: string): string {
  const text = content.replace(/\s+/g, " ").trim();
  const words = text.split(" ").filter(Boolean).length;
  const query = words < 4 && previousQuestion ? `${previousQuestion.replace(/\s+/g, " ").trim().slice(0, 200)} ${text}` : text;
  return query.slice(0, 400);
}

/** Added to the model's instructions when Web search found pages. */
export function searchBrief(results: SearchResult[], now = new Date()): string {
  const date = new Date(now.getTime() + DHAKA_OFFSET).toISOString().slice(0, 10);
  const list = results
    .map((r, i) => `[${i + 1}] ${r.title}\n${r.url}${r.published ? `\nPublished: ${r.published.slice(0, 10)}` : ""}\n${r.content}`)
    .join("\n\n");
  return [
    `Web search results for the user's latest message (searched today, ${date}):`,
    "",
    list,
    "",
    "Use these for anything current or factual. When you use one, cite it inline by its number, like [1] or [2][3]. " +
      "If they don't answer the question, say so briefly and answer from what you know. Don't list the sources at the end; the app shows them.",
  ].join("\n");
}

export const toSources = (results: SearchResult[]): WebSource[] => results.map((r) => ({ title: r.title.slice(0, 200), url: r.url }));

/** Bangla script in the text (image models only understand English). */
export const hasBangla = (text: string) => /[ঀ-৿]/u.test(text);
