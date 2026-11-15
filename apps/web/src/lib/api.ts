import { QueryClient } from "@tanstack/react-query";
import type { ApiErrorBody, ErrorCode } from "@repo/shared";
import { deviceId } from "./devices.ts";

/** An API error with the server's code and any extra fields (signupRequired, resetsAt, window…). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | "network",
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get signupRequired() {
    return this.extra.signupRequired === true;
  }
  get resetsAt() {
    return typeof this.extra.resetsAt === "string" ? this.extra.resetsAt : null;
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const err = (body as ApiErrorBody | null)?.error;
  if (err?.code) {
    const { code, message, ...extra } = err;
    return new ApiError(status, code, message, extra);
  }
  const m = (body as { message?: string } | null)?.message; // Better Auth style
  return new ApiError(status, "internal", m ?? `Request failed (HTTP ${status})`);
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  // This browser's own id, so the API can tell it later why it was signed out (devices.ts).
  const device = deviceId();
  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method ?? (hasBody ? "POST" : "GET"),
      headers: { ...(hasBody ? { "content-type": "application/json" } : {}), ...(device ? { "X-AK-Device": device } : {}) },
      body: hasBody ? JSON.stringify(options.body) : undefined,
      credentials: "include",
      signal: options.signal,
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
  if (!res.ok) throw toApiError(res.status, data);
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});
