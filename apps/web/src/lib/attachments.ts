/**
 * File attachments: upload as soon as they're picked (the API checks size, type and how many a message
 * can have, and says no with a code the app turns into a friendly message), remove the ones not sent,
 * and download saved ones with the user's sign-in.
 */
import type { AttachmentInfo } from "@repo/shared";
import { ApiError, toApiError } from "./api.ts";

/** One composer's files share a draft id until the message is sent. */
export const newDraftId = () => crypto.randomUUID().replace(/-/g, "");

export async function uploadAttachment(file: File, draftId: string, signal?: AbortSignal): Promise<AttachmentInfo> {
  const form = new FormData();
  form.append("draftId", draftId);
  form.append("file", file, file.name);
  let res: Response;
  try {
    res = await fetch("/api/attachments", { method: "POST", body: form, credentials: "include", signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "network", "Can't reach AiKhane. Check your connection.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // e.g. a proxy's "request too large" page
  }
  if (res.status === 413 && !(data as { error?: unknown } | null)?.error) throw new ApiError(413, "file_too_large", "This file is too large to attach.");
  if (!res.ok) throw toApiError(res.status, data);
  return data as AttachmentInfo;
}

/** Removes a file that wasn't sent (best effort: unsent files are deleted later anyway). */
export function removeAttachment(id: string) {
  void fetch(`/api/attachments/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" }).catch(() => {});
}

/** Saves a sent file to the device under its own name. */
export async function downloadAttachment(id: string, name: string) {
  const res = await fetch(`/api/attachments/${encodeURIComponent(id)}?download=1`, { credentials: "include" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const fileExtension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : "FILE";
};

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1_048_576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1_048_576).toFixed(1)} MB`;
}
