/**
 * POST /api/chat and read its server-sent events as they arrive.
 * (EventSource can't POST, so this reads the response stream by hand.)
 */
import type { ChatRequest, ChatStreamEvent } from "@repo/shared";
import { ApiError, toApiError } from "./api.ts";

export async function streamChat(body: ChatRequest, opts: { signal: AbortSignal; onEvent: (e: ChatStreamEvent) => void }): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(body),
      credentials: "include",
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "network", "Can't reach AiKhane. Check your connection.");
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw toApiError(res.status, data);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const flush = () => {
    if (!data.length) return;
    try {
      opts.onEvent(JSON.parse(data.join("\n")) as ChatStreamEvent);
    } catch {
      // ignore a malformed event
    }
    data = [];
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line === "") flush();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
  flush();
}
