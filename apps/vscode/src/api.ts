/**
 * Talking to AiKhane: JSON calls and the streamed chat. Every call says who it is (User-Agent, X-AK-Device) and
 * carries this editor's own sign-in as a bearer token. A 401 means the sign-in is gone (signed out elsewhere, the
 * device limit): the extension then asks why and shows it.
 */
import { readEvents } from "./sse.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The error's other fields, e.g. limit_reached's { window, resetsAt }. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface ApiOptions {
  base: () => string;
  token: () => Promise<string | undefined>;
  headers: () => Record<string, string>;
  onUnauthorized: () => void;
}

function toError(status: number, data: unknown): ApiError {
  const err = (data as { error?: { code?: string; message?: string } & Record<string, unknown> } | null)?.error;
  if (err?.message) return new ApiError(status, err.code ?? "internal", err.message, err);
  const m = (data as { message?: string } | null)?.message;
  return new ApiError(status, "internal", m ?? `AiKhane couldn't do that (HTTP ${status}).`);
}

export class Api {
  constructor(private readonly opts: ApiOptions) {}

  async request<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; auth?: boolean } = {}): Promise<T> {
    const token = init.auth === false ? undefined : await this.opts.token();
    let res: Response;
    try {
      res = await fetch(this.opts.base() + path, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: {
          ...this.opts.headers(),
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: init.signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      throw new ApiError(0, "network", "Can't reach AiKhane. Check your connection.");
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    if (!res.ok) {
      if (res.status === 401 && token) this.opts.onUnauthorized();
      throw toError(res.status, data);
    }
    return data as T;
  }

  /** POST /api/chat: the reply as it's written (server-sent events). */
  async chat<E>(body: unknown, signal: AbortSignal, onEvent: (event: E) => void): Promise<void> {
    const token = await this.opts.token();
    let res: Response;
    try {
      res = await fetch(this.opts.base() + "/api/chat", {
        method: "POST",
        headers: {
          ...this.opts.headers(),
          "content-type": "application/json",
          accept: "text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      throw new ApiError(0, "network", "Can't reach AiKhane. Check your connection.");
    }
    if (!res.ok || !res.body) {
      if (res.status === 401 && token) this.opts.onUnauthorized();
      throw toError(res.status, await res.json().catch(() => null));
    }
    await readEvents<E>(res.body, onEvent);
  }
}
