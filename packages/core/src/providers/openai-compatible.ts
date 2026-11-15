/**
 * Adapter for any provider that speaks the OpenAI chat-completions format.
 * That covers Groq, Cerebras, Mistral, OpenRouter, Gemini (its /openai endpoint),
 * and most others, so one adapter is enough to start.
 */
import { readSSEData } from "../sse.ts";

/** One piece of a multi-part message: text, or an image (a data: URL or https URL). */
export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  /** Plain text, or text + images in the OpenAI "content parts" format (vision models). */
  content: string | ContentPart[];
}

/** The text of a message, ignoring any images. */
export const messageText = (content: ChatMessage["content"]): string =>
  typeof content === "string" ? content : content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

/** How many images a message carries. */
export const imageCount = (content: ChatMessage["content"]): number => (typeof content === "string" ? 0 : content.filter((p) => p.type === "image_url").length);

/**
 * Fills the per-key parts of an endpoint:
 *  - URLs with "{account}" (Cloudflare Workers AI) take it from a key written as "account_id:api_token";
 *  - an empty key is a keyless (anonymous) connection: no Authorization header is sent.
 */
export function resolveEndpoint(baseUrl: string, apiKey: string): { baseUrl: string; apiKey: string } {
  let url = baseUrl.replace(/\/+$/, "");
  let key = apiKey;
  if (url.includes("{account}")) {
    const sep = key.indexOf(":");
    if (sep > 0) {
      url = url.replace("{account}", encodeURIComponent(key.slice(0, sep)));
      key = key.slice(sep + 1);
    }
  }
  return { baseUrl: url, apiKey: key };
}

/** Authorization header for a key; none for a keyless connection. */
export const authHeader = (apiKey: string): Record<string, string> => (apiKey ? { authorization: `Bearer ${apiKey}` } : {});

export interface ChatParams {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
}

export interface UpstreamTarget {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Whether the provider accepts `stream_options.include_usage`. Some reject it. */
  supportsStreamUsage: boolean;
  extraHeaders?: Record<string, string>;
}

export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      /** What the provider charged, when it says (OpenRouter). */
      costUsd?: number;
      /** Input tokens the provider served from its prompt cache, when it says. */
      cachedTokens?: number;
    }
  | { type: "error"; message: string };

export function buildChatRequest(target: UpstreamTarget, params: ChatParams): { url: string; init: RequestInit } {
  const body: Record<string, unknown> = {
    model: target.model,
    messages: params.messages,
    stream: true,
  };
  if (target.supportsStreamUsage) body.stream_options = { include_usage: true };
  if (params.maxTokens) body.max_tokens = params.maxTokens;
  if (params.temperature !== undefined) body.temperature = params.temperature;

  const { baseUrl, apiKey } = resolveEndpoint(target.baseUrl, target.apiKey);
  return {
    url: `${baseUrl}/chat/completions`,
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        ...authHeader(apiKey),
        ...target.extraHeaders,
      },
      body: JSON.stringify(body),
    },
  };
}

interface ChunkShape {
  error?: { message?: string } | string;
  choices?: Array<{ delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    cost?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown } | null;
    /** DeepSeek's name for cached input. */
    prompt_cache_hit_tokens?: unknown;
  } | null;
}

/** Cached input tokens: the OpenAI-style field, or DeepSeek's. */
function cachedOf(usage: NonNullable<ChunkShape["usage"]>): number | null {
  const n = usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

/** Turns an OpenAI-style SSE body into simple text / reasoning / usage events. */
export async function* parseChatStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  for await (const data of readSSEData(body)) {
    if (data === "[DONE]") return;
    let chunk: ChunkShape;
    try {
      chunk = JSON.parse(data) as ChunkShape;
    } catch {
      continue; // ignore malformed keep-alive lines
    }

    if (chunk.error) {
      const message = typeof chunk.error === "string" ? chunk.error : (chunk.error.message ?? "Upstream error");
      yield { type: "error", message };
      return;
    }

    const delta = chunk.choices?.[0]?.delta;
    const reasoning = delta?.reasoning_content ?? delta?.reasoning;
    if (typeof reasoning === "string" && reasoning) yield { type: "reasoning", text: reasoning };
    if (typeof delta?.content === "string" && delta.content) yield { type: "text", text: delta.content };

    const usage = chunk.usage;
    if (usage && typeof usage.prompt_tokens === "number" && typeof usage.completion_tokens === "number") {
      yield {
        type: "usage",
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        ...(typeof usage.cost === "number" && Number.isFinite(usage.cost) ? { costUsd: usage.cost } : {}),
        ...(cachedOf(usage) !== null ? { cachedTokens: cachedOf(usage)! } : {}),
      };
    }
  }
}
