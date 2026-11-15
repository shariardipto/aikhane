import { QueryCache, QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "../components/toast.tsx";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the admin Worker. Errors become HttpError with the server's message. */
export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  const res = await fetch(path, {
    method: options.method ?? (hasBody ? "POST" : "GET"),
    headers: hasBody ? { "content-type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON error page
  }
  if (!res.ok) {
    const d = data as { error?: { code?: string; message?: string }; code?: string; message?: string } | null;
    throw new HttpError(res.status, d?.error?.code ?? d?.code ?? "error", d?.error?.message ?? d?.message ?? `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err, query) => {
      // Session expired on some page: re-check who we are, which shows the sign-in screen.
      // (Skip the "me" query itself, or a signed-out visitor would loop forever.)
      if (err instanceof HttpError && err.status === 401 && query.queryKey[0] !== "me") {
        void queryClient.invalidateQueries({ queryKey: ["me"] });
      }
    },
  }),
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof HttpError && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

/**
 * A button action: runs the request, shows a toast, and refreshes the listed queries.
 *   const save = useAction((v) => api(...), { success: "Saved", invalidate: [["plans"]] })
 */
export function useAction<V = void, R = unknown>(
  fn: (vars: V) => Promise<R>,
  opts: { success?: string | ((r: R) => string); invalidate?: unknown[][]; onSuccess?: (r: R) => void } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      await Promise.all((opts.invalidate ?? []).map((queryKey) => qc.invalidateQueries({ queryKey })));
      if (opts.success) toast.show(typeof opts.success === "function" ? opts.success(result) : opts.success, "good");
      opts.onSuccess?.(result);
    },
    onError: (err) => toast.show(err instanceof Error ? err.message : String(err), "critical"),
  });
}
