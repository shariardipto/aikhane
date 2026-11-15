import type { KeyCandidate, RouteCandidate } from "../src/index.ts";

export function key(id: string, overrides: Partial<KeyCandidate> = {}): KeyCandidate {
  return {
    id,
    encryptedKey: `enc-${id}`,
    weight: 1,
    cooldownUntil: null,
    dailyRequestLimit: null,
    dayStartedAt: null,
    dayRequests: 0,
    consecutiveFailures: 0,
    ...overrides,
  };
}

export function route(routeId: string, keys: KeyCandidate[], overrides: Partial<RouteCandidate> = {}): RouteCandidate {
  return {
    routeId,
    providerId: routeId,
    baseUrl: `https://${routeId}.example/v1`,
    upstreamModel: `${routeId}-model`,
    supportsStreamUsage: true,
    keys,
    ...overrides,
  };
}

/** Builds an SSE body from data payloads, split into small chunks to test buffering. */
export function sseBody(payloads: string[], chunkSize = 7): ReadableStream<Uint8Array> {
  const text = payloads.map((p) => `data: ${p}\n\n`).join("");
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

export function okStream(text: string, usage = { prompt_tokens: 10, completion_tokens: 5 }): Response {
  const payloads = [
    ...text.split(" ").map((word, i) => JSON.stringify({ choices: [{ delta: { content: (i ? " " : "") + word } }] })),
    JSON.stringify({ choices: [], usage }),
    "[DONE]",
  ];
  return new Response(sseBody(payloads), { status: 200, headers: { "content-type": "text/event-stream" } });
}

export async function collect<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}
