/**
 * Images for chat: shrink a picked or pasted photo before it's sent (a big phone photo doesn't need to
 * be big for a model to read it), and show saved images (fetched with the user's sign-in, since they're
 * private).
 */
import { useEffect, useState } from "react";
import { IMAGE_TARGET_BYTES, IMAGE_TYPES } from "@repo/shared";

/** Longest side after resizing. Big enough to read a screenshot, small enough to send quickly. */
const MAX_SIDE = 1600;
/** Files already this small (and a format models read) are sent untouched. */
const KEEP_AS_IS_BYTES = 600_000;

export class ImageError extends Error {
  constructor(readonly reason: "unsupported" | "failed") {
    super(reason);
  }
}

/** PNG, JPEG, WebP or GIF: formats models can see as they are. */
export const isModelImage = (type: string) => (IMAGE_TYPES as readonly string[]).includes(type);

/**
 * A photo → a data URL models can read: kept as it is when small, otherwise resized to MAX_SIDE and
 * re-encoded as JPEG. Other formats the browser can open (BMP, AVIF…) are converted the same way.
 */
export async function shrinkImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new ImageError("unsupported");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageError("unsupported"); // e.g. HEIC on a browser that can't open it
  }
  try {
    if (isModelImage(file.type) && file.size <= KEEP_AS_IS_BYTES && Math.max(bitmap.width, bitmap.height) <= MAX_SIDE) return await readAsDataUrl(file);

    for (const [side, quality] of [
      [MAX_SIDE, 0.85],
      [MAX_SIDE, 0.7],
      [1200, 0.7],
      [900, 0.6],
    ] as const) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new ImageError("failed");
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (dataUrlBytes(url) <= IMAGE_TARGET_BYTES) return url;
    }
    throw new ImageError("failed");
  } finally {
    bitmap.close();
  }
}

/** A shrunk photo as a file to upload, renamed to .jpg when it was re-encoded. */
export async function shrinkImageFile(file: File): Promise<File> {
  const url = await shrinkImage(file);
  const mime = url.slice(5, url.indexOf(";"));
  if (mime === file.type && dataUrlBytes(url) === file.size) return file; // kept as it was
  const binary = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const name = mime === "image/jpeg" && !/\.jpe?g$/i.test(file.name) ? `${file.name.replace(/\.[^.]*$/, "") || "image"}.jpg` : file.name;
  return new File([bytes], name, { type: mime });
}

const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ImageError("failed"));
    reader.readAsDataURL(file);
  });
}

// Saved files are private: fetch each once with credentials and show it from a blob URL.
const cache = new Map<string, Promise<string>>();

export function useAttachmentUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    let pending = cache.get(id);
    if (!pending) {
      pending = fetch(`/api/attachments/${encodeURIComponent(id)}`, { credentials: "include" }).then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return URL.createObjectURL(await res.blob());
      });
      pending.catch(() => cache.delete(id)); // try again next time
      cache.set(id, pending);
    }
    pending.then((u) => live && setUrl(u)).catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  return url;
}
