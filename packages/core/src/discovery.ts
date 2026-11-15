/**
 * Model discovery: turns a provider's /models response into a clean list of chat models,
 * and adds what's known about each one. Every fact carries its source so the admin panel
 * never shows a guess as if it were measured:
 *   "provider"  the provider's own /models data (context, prices, modalities, moderation)
 *   "catalog"   FreeLLMAPI's reference catalog (tier, intelligence and speed ranks)
 *   "estimated" worked out from the model name (e.g. "120b" → Large)
 */
import { MODEL_REFERENCE, REFERENCE_SOURCE, type ReferenceRow } from "./model-reference.ts";

export type SizeTier = "FRONTIER" | "LARGE" | "MEDIUM" | "SMALL" | "UNKNOWN";
export type MetaSource = "provider" | "catalog" | "estimated";

export interface DiscoveredModel {
  upstreamId: string;
  displayName: string;
  ownedBy: string | null;
  contextWindow: number | null;
  maxOutput: number | null;
  /** USD per 1M tokens, as the provider reports it. */
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  /** true: free on this provider (price 0, or a ":free" id); false: paid; null: not reported. */
  free: boolean | null;
  /** null when the provider doesn't say. */
  vision: boolean | null;
  tools: boolean | null;
  /** Provider-side content moderation (OpenRouter reports it). */
  moderated: boolean | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Embeddings, speech, image generators, rerankers, guard/safety classifiers: not chat models. */
const NON_CHAT =
  /(embed|whisper|tts|speech|transcri|audio|moderation|rerank|guard|safety|dall-e|imagen|image-gen|flux|stable-diffusion|sdxl|nvclip|ocr|retriever|reward|detector|calibration|lyria|veo|sora|music|bge-|e5-|nemotron-parse|deplot|-image$|image-preview|text-to-image)/i;

const COHERE_ENDPOINTS = new Set(["chat", "generate", "embed", "rerank", "classify", "summarize"]);
/** Model kinds that aren't chat, as LLM7 (model_type), Pollinations (category) and others label them. */
const NON_CHAT_KINDS = new Set([
  "image",
  "video",
  "audio",
  "audio_to_text",
  "text_to_audio",
  "speech",
  "tts",
  "stt",
  "transcription",
  "embedding",
  "embeddings",
  "rerank",
  "moderation",
  "image_generation",
  "video_generation",
]);

/** Input / output modalities, wherever the provider puts them (OpenRouter, Pollinations, LLM7). */
const modalities = (item: Json, dir: "input" | "output") => [
  ...strings(obj(item.architecture)[`${dir}_modalities`]),
  ...strings(item[`${dir}_modalities`]),
  ...strings(obj(item.modalities)[dir]),
];

function isChat(item: Json, id: string): boolean {
  if (NON_CHAT.test(id)) return false;
  // Pollinations "community" entries are other people's prompt wrappers around real models, not models.
  if (item.community === true) return false;
  for (const kind of [str(item.type), str(item.model_type), str(item.category)]) {
    if (kind && NON_CHAT_KINDS.has(kind.toLowerCase())) return false;
  }
  const type = str(item.type);
  if (type && !["chat", "language", "text", "llm", "model"].includes(type.toLowerCase())) return false;
  const out = modalities(item, "output");
  if (out.length && !out.includes("text")) return false;
  // Lists of supported APIs (Pollinations' supported_endpoints, LLM7's schema_endpoints) must include chat.
  const apis = [...strings(item.supported_endpoints), ...strings(item.schema_endpoints)];
  if (apis.length && !apis.some((e) => /chat|openai|completions/i.test(e))) return false;
  const caps = obj(item.capabilities);
  if (caps.completion_chat === false) return false;
  // Cohere lists the APIs a model supports ("chat", "embed", "rerank"…). Other providers use an
  // "endpoints" field for unrelated things (OpenRouter), so only apply this to Cohere's values.
  const endpoints = strings(item.endpoints);
  const cohereStyle = endpoints.length > 0 && endpoints.every((e) => COHERE_ENDPOINTS.has(e));
  if (cohereStyle && !endpoints.includes("chat")) return false;
  const task = str(obj(item.task).name);
  if (task && task !== "Text Generation") return false;
  return true;
}

/** Parses a /models response (OpenAI, OpenRouter, Mistral, Groq, Ollama, Cohere or Cloudflare shape). */
export function parseModelList(json: unknown): DiscoveredModel[] {
  const root = obj(json);
  const items = [root.data, root.models, root.result].find(Array.isArray) ?? (Array.isArray(json) ? json : []);
  const seen = new Map<string, DiscoveredModel>();
  for (const raw of items as unknown[]) {
    const item = obj(raw);
    const rawId = str(item.id) ?? str(item.name) ?? str(item.model);
    if (!rawId) continue;
    const id = rawId.replace(/^models\//, ""); // Gemini lists "models/gemini-2.5-flash"
    if (seen.has(id) || !isChat(item, id)) continue;

    const arch = obj(item.architecture);
    const top = obj(item.top_provider);
    const caps = obj(item.capabilities);
    const pricing = obj(item.pricing);
    const props = Array.isArray(item.properties) ? (item.properties as unknown[]).map(obj) : [];
    const prop = (name: string) => props.find((p) => p.property_id === name)?.value;

    // OpenRouter prices are USD per token; Together-style lists give USD per 1M as input/output.
    // A negative price (OpenRouter's "auto" router uses -1) means "varies": treat it as not reported.
    const sane = (v: number | null) => (v === null || v < 0 || v > 2000 ? null : v);
    const perToken = (v: unknown) => (num(v) === null ? null : num(v)! * 1_000_000);
    const inputPrice = sane(perToken(pricing.prompt) ?? num(pricing.input));
    const outputPrice = sane(perToken(pricing.completion) ?? num(pricing.output));
    // Some lists say outright: Pollinations' paid_only, LLM7's tier ("free" / "pro").
    const tier = str(item.tier)?.toLowerCase();
    const declaredFree = item.paid_only === true || tier === "pro" || tier === "paid" ? false : item.paid_only === false || tier === "free" ? true : null;
    const free = id.endsWith(":free")
      ? true
      : (declaredFree ?? (inputPrice === null && outputPrice === null ? null : (inputPrice ?? 0) === 0 && (outputPrice ?? 0) === 0));

    const inputs = modalities(item, "input");
    const vision = inputs.length
      ? inputs.includes("image")
      : typeof caps.vision === "boolean"
        ? caps.vision
        : typeof item.supports_vision === "boolean"
          ? (item.supports_vision as boolean)
          : null;
    const params = strings(item.supported_parameters);
    const tools = params.length ? params.includes("tools") : typeof caps.function_calling === "boolean" ? (caps.function_calling as boolean) : null;

    const name =
      str(item.display_name) ?? str(item.displayName) ?? (str(item.name) && str(item.name) !== rawId && Object.keys(arch).length ? str(item.name) : null);
    seen.set(id, {
      upstreamId: id,
      displayName: name ?? id,
      ownedBy: str(item.owned_by) ?? str(item.ownedBy),
      contextWindow:
        num(item.context_length) ??
        num(item.context_window) ??
        num(obj(item.context_window).tokens) ??
        num(item.max_context_length) ??
        num(top.context_length) ??
        num(item.max_model_len) ??
        num(prop("context_window")),
      maxOutput: num(top.max_completion_tokens) ?? num(item.max_output_tokens) ?? num(item.max_completion_tokens),
      inputPricePerM: inputPrice,
      outputPricePerM: outputPrice,
      free,
      vision,
      tools,
      moderated: typeof top.is_moderated === "boolean" ? (top.is_moderated as boolean) : null,
    });
  }
  return [...seen.values()].sort((a, b) => a.upstreamId.localeCompare(b.upstreamId));
}

/** Size from the parameter count in the name: "8x22b", "1t", "120b", "235b-a22b". Unknown if the name has none. */
export function estimateSize(id: string): SizeTier {
  const s = id.toLowerCase();
  let billions: number | null = null;
  const moe = s.match(/(\d+)x(\d+(?:\.\d+)?)b/);
  if (moe) billions = Number(moe[1]) * Number(moe[2]);
  const tera = s.match(/(?:^|[-_/:.])(\d+(?:\.\d+)?)t(?=$|[-_/:.])/);
  if (billions === null && tera) billions = Number(tera[1]) * 1000;
  const bil = s.match(/(?:^|[-_/:.])(\d+(?:\.\d+)?)b(?=$|[-_/:.])/);
  if (billions === null && bil) billions = Number(bil[1]);
  if (billions === null) return "UNKNOWN";
  return billions >= 400 ? "FRONTIER" : billions >= 70 ? "LARGE" : billions >= 14 ? "MEDIUM" : "SMALL";
}

/** Names of model families known to take images, for a hint when the provider doesn't say. */
const VISION_NAME =
  /(vision|[-_]vl[-_.]|[-_]vl$|llava|pixtral|omni|gemma-?3|gemma-?4|gemini|gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude|internvl|minicpm-v|fuyu|llama-4|grok-4|kimi-k2\.[5-9]|kimi-k3|mistral-small-3\.[1-9]|mistral-medium-3|reka|moondream|nemotron.*vl|cosmos)/i;
export const looksVision = (id: string) => VISION_NAME.test(id);

// ── reference catalog lookup ──

const PLATFORM_ALIAS: Record<string, string> = { gemini: "google", zai: "zhipu" };
const SIZE_LABEL: Record<string, SizeTier> = { Frontier: "FRONTIER", Large: "LARGE", Medium: "MEDIUM", Small: "SMALL" };
/** "openai/gpt-oss-120b:free" → "gpt-oss-120b": the same model under different providers. */
const baseName = (id: string) =>
  id
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/:.*$/, "")
    .split("/")
    .pop()!;

const exactIndex = new Map<string, ReferenceRow>(MODEL_REFERENCE.map((r) => [`${r[0]}:${r[1].toLowerCase()}`, r]));
const nameIndex = new Map<string, ReferenceRow>();
for (const r of MODEL_REFERENCE) {
  const key = baseName(r[1]);
  const prev = nameIndex.get(key);
  if (!prev || r[3] < prev[3]) nameIndex.set(key, r);
}

export interface ReferenceInfo {
  intelligenceRank: number;
  speedRank: number;
  size: SizeTier | null;
  contextWindow: number | null;
  source: string;
}

/** What FreeLLMAPI's catalog says about a model, matched by provider + id, then by plain model name. */
export function referenceFor(providerId: string, upstreamId: string): ReferenceInfo | null {
  const platform = PLATFORM_ALIAS[providerId] ?? providerId;
  const row = exactIndex.get(`${platform}:${upstreamId.toLowerCase()}`) ?? nameIndex.get(baseName(upstreamId));
  if (!row) return null;
  return { intelligenceRank: row[3], speedRank: row[4], size: row[5] ? (SIZE_LABEL[row[5]] ?? null) : null, contextWindow: row[6], source: REFERENCE_SOURCE };
}

/** Catalog intelligence rank (1 = smartest of ~30) as a 0-100 score. */
export const intelligenceScore = (rank: number) => Math.max(0, Math.round(100 * (1 - (rank - 1) / 30)));
