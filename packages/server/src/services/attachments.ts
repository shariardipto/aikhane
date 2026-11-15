/**
 * File attachments: what may be uploaded, what it really is, and the text models can read from it.
 *
 * Files live in object storage (Cloudflare R2, binding FILES) under u/<userId>/<attachmentId>, with any
 * extracted text next to them (…/<attachmentId>.txt). Everything is deleted after the retention period
 * (15 days by default) by an R2 lifecycle rule and the API Worker's daily job.
 *
 * Limits are backend configuration (env ATTACHMENT_MAX_FILES / ATTACHMENT_MAX_BYTES /
 * ATTACHMENT_RETENTION_DAYS) and are enforced here and in the chat route; the apps never show them.
 */
import { unzipSync } from "fflate";
import type { PrismaClient } from "@repo/db";

// ── Configuration ──

export interface AttachmentLimits {
  maxFiles: number;
  maxBytes: number;
  retentionDays: number;
}

export function attachmentLimits(env: { ATTACHMENT_MAX_FILES?: string; ATTACHMENT_MAX_BYTES?: string; ATTACHMENT_RETENTION_DAYS?: string }): AttachmentLimits {
  const num = (v: string | undefined, fallback: number) => (v && Number(v) > 0 ? Math.floor(Number(v)) : fallback);
  return {
    maxFiles: num(env.ATTACHMENT_MAX_FILES, 10),
    maxBytes: num(env.ATTACHMENT_MAX_BYTES, 5 * 1024 * 1024),
    retentionDays: num(env.ATTACHMENT_RETENTION_DAYS, 15),
  };
}

/** The subset of an R2 bucket the app uses (so other stores can stand in for tests). */
export interface FileStore {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> },
  ): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string>; size: number } | null>;
  delete(keys: string | string[]): Promise<void>;
}

export const fileKey = (userId: string, id: string) => `u/${userId}/${id}`;
export const textKey = (storageKey: string) => `${storageKey}.txt`;

// ── What a file is ──

export type AttachmentKind = "IMAGE" | "DOCUMENT" | "TEXT" | "SPREADSHEET" | "PRESENTATION" | "ARCHIVE" | "AUDIO" | "VIDEO" | "OTHER";
type Reader = "image" | "pdf" | "docx" | "xlsx" | "pptx" | "odf" | "rtf" | "doc" | "text" | "zip" | "none";

interface FileType {
  id: string;
  ext: string[];
  mime: string;
  kind: AttachmentKind;
  read: Reader;
  /** Recognises the file from its first bytes. Types without one are text. */
  magic?: (b: Uint8Array) => boolean;
}

const at = (b: Uint8Array, sig: number[], offset = 0) => sig.every((x, i) => b[offset + i] === x);
const ascii = (b: Uint8Array, s: string, offset = 0) =>
  at(
    b,
    [...s].map((c) => c.charCodeAt(0)),
    offset,
  );
const ftyp = (b: Uint8Array, brands: string[]) => ascii(b, "ftyp", 4) && brands.some((x) => ascii(b, x, 8));
const ZIP = (b: Uint8Array) => at(b, [0x50, 0x4b, 0x03, 0x04]) || at(b, [0x50, 0x4b, 0x05, 0x06]);
const OLE = (b: Uint8Array) => at(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Binary types first (recognised by their bytes), then text. Order matters: the first match wins. */
const TYPES: FileType[] = [
  // Images models can see.
  { id: "png", ext: ["png"], mime: "image/png", kind: "IMAGE", read: "image", magic: (b) => at(b, [0x89, 0x50, 0x4e, 0x47]) },
  { id: "jpeg", ext: ["jpg", "jpeg", "jfif"], mime: "image/jpeg", kind: "IMAGE", read: "image", magic: (b) => at(b, [0xff, 0xd8, 0xff]) },
  { id: "gif", ext: ["gif"], mime: "image/gif", kind: "IMAGE", read: "image", magic: (b) => ascii(b, "GIF8") },
  { id: "webp", ext: ["webp"], mime: "image/webp", kind: "IMAGE", read: "image", magic: (b) => ascii(b, "RIFF") && ascii(b, "WEBP", 8) },
  // Other images: stored, but models can't open these formats.
  { id: "heic", ext: ["heic", "heif"], mime: "image/heic", kind: "OTHER", read: "none", magic: (b) => ftyp(b, ["heic", "heix", "mif1", "msf1", "heif"]) },
  { id: "avif", ext: ["avif"], mime: "image/avif", kind: "OTHER", read: "none", magic: (b) => ftyp(b, ["avif", "avis"]) },
  { id: "bmp", ext: ["bmp"], mime: "image/bmp", kind: "OTHER", read: "none", magic: (b) => ascii(b, "BM") && b.length > 26 },
  {
    id: "tiff",
    ext: ["tif", "tiff"],
    mime: "image/tiff",
    kind: "OTHER",
    read: "none",
    magic: (b) => at(b, [0x49, 0x49, 0x2a, 0x00]) || at(b, [0x4d, 0x4d, 0x00, 0x2a]),
  },
  { id: "ico", ext: ["ico"], mime: "image/x-icon", kind: "OTHER", read: "none", magic: (b) => at(b, [0, 0, 1, 0]) },
  // Documents.
  { id: "pdf", ext: ["pdf"], mime: "application/pdf", kind: "DOCUMENT", read: "pdf", magic: (b) => indexOfAscii(b.subarray(0, 1024), "%PDF-") >= 0 },
  {
    id: "docx",
    ext: ["docx", "docm", "dotx"],
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    kind: "DOCUMENT",
    read: "docx",
    magic: ZIP,
  },
  {
    id: "xlsx",
    ext: ["xlsx", "xlsm"],
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    kind: "SPREADSHEET",
    read: "xlsx",
    magic: ZIP,
  },
  {
    id: "pptx",
    ext: ["pptx", "pptm"],
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    kind: "PRESENTATION",
    read: "pptx",
    magic: ZIP,
  },
  { id: "odt", ext: ["odt"], mime: "application/vnd.oasis.opendocument.text", kind: "DOCUMENT", read: "odf", magic: ZIP },
  { id: "ods", ext: ["ods"], mime: "application/vnd.oasis.opendocument.spreadsheet", kind: "SPREADSHEET", read: "odf", magic: ZIP },
  { id: "odp", ext: ["odp"], mime: "application/vnd.oasis.opendocument.presentation", kind: "PRESENTATION", read: "odf", magic: ZIP },
  { id: "doc", ext: ["doc", "dot"], mime: "application/msword", kind: "DOCUMENT", read: "doc", magic: OLE },
  { id: "xls", ext: ["xls"], mime: "application/vnd.ms-excel", kind: "SPREADSHEET", read: "none", magic: OLE },
  { id: "ppt", ext: ["ppt"], mime: "application/vnd.ms-powerpoint", kind: "PRESENTATION", read: "none", magic: OLE },
  { id: "rtf", ext: ["rtf"], mime: "application/rtf", kind: "DOCUMENT", read: "rtf", magic: (b) => ascii(b, "{\\rtf") },
  { id: "epub", ext: ["epub"], mime: "application/epub+zip", kind: "DOCUMENT", read: "none", magic: ZIP },
  // Video and audio: stored and shared by name only.
  {
    id: "mp4",
    ext: ["mp4", "m4v", "mov", "3gp", "3g2"],
    mime: "video/mp4",
    kind: "VIDEO",
    read: "none",
    magic: (b) => ascii(b, "ftyp", 4) && !ftyp(b, ["M4A ", "M4B "]),
  },
  { id: "webm", ext: ["webm", "mkv"], mime: "video/webm", kind: "VIDEO", read: "none", magic: (b) => at(b, [0x1a, 0x45, 0xdf, 0xa3]) },
  { id: "avi", ext: ["avi"], mime: "video/x-msvideo", kind: "VIDEO", read: "none", magic: (b) => ascii(b, "RIFF") && ascii(b, "AVI ", 8) },
  { id: "m4a", ext: ["m4a", "m4b"], mime: "audio/mp4", kind: "AUDIO", read: "none", magic: (b) => ftyp(b, ["M4A ", "M4B "]) },
  {
    id: "mp3",
    ext: ["mp3"],
    mime: "audio/mpeg",
    kind: "AUDIO",
    read: "none",
    magic: (b) => ascii(b, "ID3") || (b[0] === 0xff && ((b[1] ?? 0) & 0xe6) === 0xe2),
  },
  { id: "wav", ext: ["wav"], mime: "audio/wav", kind: "AUDIO", read: "none", magic: (b) => ascii(b, "RIFF") && ascii(b, "WAVE", 8) },
  { id: "ogg", ext: ["ogg", "oga", "opus"], mime: "audio/ogg", kind: "AUDIO", read: "none", magic: (b) => ascii(b, "OggS") },
  { id: "flac", ext: ["flac"], mime: "audio/flac", kind: "AUDIO", read: "none", magic: (b) => ascii(b, "fLaC") },
  { id: "aac", ext: ["aac"], mime: "audio/aac", kind: "AUDIO", read: "none", magic: (b) => b[0] === 0xff && ((b[1] ?? 0) & 0xf6) === 0xf0 },
  { id: "amr", ext: ["amr"], mime: "audio/amr", kind: "AUDIO", read: "none", magic: (b) => ascii(b, "#!AMR") },
  // Archives.
  { id: "zip", ext: ["zip"], mime: "application/zip", kind: "ARCHIVE", read: "zip", magic: ZIP },
  { id: "rar", ext: ["rar"], mime: "application/vnd.rar", kind: "ARCHIVE", read: "none", magic: (b) => ascii(b, "Rar!") },
  { id: "7z", ext: ["7z"], mime: "application/x-7z-compressed", kind: "ARCHIVE", read: "none", magic: (b) => at(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) },
  { id: "gz", ext: ["gz", "tgz"], mime: "application/gzip", kind: "ARCHIVE", read: "none", magic: (b) => at(b, [0x1f, 0x8b]) },
  { id: "bz2", ext: ["bz2"], mime: "application/x-bzip2", kind: "ARCHIVE", read: "none", magic: (b) => ascii(b, "BZh") },
  { id: "xz", ext: ["xz"], mime: "application/x-xz", kind: "ARCHIVE", read: "none", magic: (b) => at(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]) },
  { id: "tar", ext: ["tar"], mime: "application/x-tar", kind: "ARCHIVE", read: "none", magic: (b) => ascii(b, "ustar", 257) },
];

/** Plain-text formats (checked to really be text). Served back for download as their own type. */
const TEXT_EXT: Record<string, string> = {
  txt: "text/plain",
  text: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/json",
  ndjson: "application/json",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  svg: "image/svg+xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  toml: "text/plain",
  ini: "text/plain",
  cfg: "text/plain",
  conf: "text/plain",
  log: "text/plain",
  env: "text/plain",
  properties: "text/plain",
  srt: "text/plain",
  vtt: "text/vtt",
  tex: "text/plain",
  bib: "text/plain",
  css: "text/css",
  scss: "text/plain",
  less: "text/plain",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  jsx: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  py: "text/x-python",
  ipynb: "application/json",
  java: "text/plain",
  kt: "text/plain",
  kts: "text/plain",
  c: "text/plain",
  h: "text/plain",
  cpp: "text/plain",
  cc: "text/plain",
  hpp: "text/plain",
  cs: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  rb: "text/plain",
  php: "text/plain",
  swift: "text/plain",
  scala: "text/plain",
  dart: "text/plain",
  lua: "text/plain",
  pl: "text/plain",
  r: "text/plain",
  m: "text/plain",
  sql: "text/plain",
  sh: "text/plain",
  bash: "text/plain",
  zsh: "text/plain",
  ps1: "text/plain",
  bat: "text/plain",
  vue: "text/plain",
  svelte: "text/plain",
  graphql: "text/plain",
  proto: "text/plain",
  gradle: "text/plain",
  dockerfile: "text/plain",
};

/** Programs and installers are never accepted, whatever they're called. */
const BLOCKED_EXT = new Set([
  "exe",
  "msi",
  "dll",
  "com",
  "scr",
  "sys",
  "cpl",
  "apk",
  "aab",
  "ipa",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "jar",
  "app",
  "bin",
  "iso",
  "img",
  "vhd",
  "vhdx",
  "lnk",
  "msix",
  "appx",
]);
const EXECUTABLE = (b: Uint8Array) =>
  ascii(b, "MZ") ||
  at(b, [0x7f, 0x45, 0x4c, 0x46]) ||
  at(b, [0xfe, 0xed, 0xfa, 0xce]) ||
  at(b, [0xfe, 0xed, 0xfa, 0xcf]) ||
  at(b, [0xcf, 0xfa, 0xed, 0xfe]) ||
  at(b, [0xca, 0xfe, 0xba, 0xbe]);

function indexOfAscii(b: Uint8Array, s: string): number {
  outer: for (let i = 0; i <= b.length - s.length; i++) {
    for (let j = 0; j < s.length; j++) if (b[i + j] !== s.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

export type FileRejection = "type_not_allowed" | "unreadable";

export interface DetectedFile {
  typeId: string;
  mime: string;
  kind: AttachmentKind;
  read: Reader;
  /** Text content for text formats (already decoded). */
  text?: string;
}

/** A safe display name: no folders, no control characters, at most 150 characters (keeping the extension). */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "file";
  if (clean.length <= 150) return clean;
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  return clean.slice(0, 150 - ext.length) + ext;
}

const extOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase() === "dockerfile" ? "dockerfile" : "";
};

/** Decodes text (UTF-8, UTF-16 with BOM, else Windows-1252). Null when it isn't text. */
export function decodeText(b: Uint8Array): string | null {
  if (at(b, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (at(b, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(b.subarray(2));
  const head = b.subarray(0, 65536);
  if (head.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(at(b, [0xef, 0xbb, 0xbf]) ? b.subarray(3) : b);
  } catch {
    // Mostly printable 8-bit text (old Windows files): accept as Windows-1252.
    let control = 0;
    for (const c of head) if (c < 9 || (c > 13 && c < 32)) control++;
    return control / Math.max(1, head.length) < 0.01 ? new TextDecoder("windows-1252").decode(b) : null;
  }
}

/**
 * What a file really is, from its bytes first and its name second. A name that says one thing while the
 * bytes say another is trusted to the bytes; executables are refused.
 */
export function detectFile(name: string, bytes: Uint8Array): DetectedFile | { reject: FileRejection } {
  const ext = extOf(name);
  if (BLOCKED_EXT.has(ext) || EXECUTABLE(bytes)) return { reject: "type_not_allowed" };
  if (bytes.length === 0) return { reject: "unreadable" };

  // Zip-based office files share one signature: prefer the type the name says, if it's zip-based.
  const byName = TYPES.find((t) => t.ext.includes(ext));
  if (byName?.magic?.(bytes)) return { typeId: byName.id, mime: byName.mime, kind: byName.kind, read: byName.read };
  const byBytes = TYPES.find((t) => t.magic?.(bytes) && !(t.magic === ZIP && t.id !== "zip") && !(t.magic === OLE && t.id !== "doc"));
  if (byBytes) {
    // An OLE file named .xls/.ppt was caught above; one with another name is treated as old Word.
    return { typeId: byBytes.id, mime: byBytes.mime, kind: byBytes.kind, read: byBytes.read };
  }
  if (byName) return { reject: "unreadable" }; // e.g. a ".pdf" that isn't a PDF

  const text = decodeText(bytes);
  if (text === null) return { reject: ext && TEXT_EXT[ext] ? "unreadable" : "type_not_allowed" };
  return { typeId: ext && TEXT_EXT[ext] ? ext : "txt", mime: (ext && TEXT_EXT[ext]) || "text/plain", kind: "TEXT", read: "text", text };
}

// ── Reading text out of files ──

export interface Extracted {
  text: string | null;
  /** Pages, sheets or slides, when known. */
  parts: number | null;
  /** Why models only get the name: "no_text" (e.g. a scanned PDF) or "not_readable" (video, audio…). */
  note: "no_text" | "not_readable" | null;
}

/** Most text kept per file (the chat trims further to fit the model). */
export const MAX_EXTRACTED_CHARS = 1_500_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function xmlText(xml: string, paragraph: RegExp, extra: Array<[RegExp, string]> = []): string {
  let s = xml.replace(paragraph, "\n");
  for (const [re, by] of extra) s = s.replace(re, by);
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const utf8 = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : "");
const naturalOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function readZip(bytes: Uint8Array, want: (name: string) => boolean) {
  return unzipSync(bytes, { filter: (f) => want(f.name) && f.originalSize < 50_000_000 });
}

function readDocx(bytes: Uint8Array) {
  const files = readZip(bytes, (n) => n === "word/document.xml");
  const xml = utf8(files["word/document.xml"]);
  return xmlText(xml, /<\/w:p>/g, [
    [/<w:tab\/>/g, "\t"],
    [/<w:br[^>]*\/>/g, "\n"],
  ]);
}

function readXlsx(bytes: Uint8Array) {
  const files = readZip(bytes, (n) => n === "xl/sharedStrings.xml" || n === "xl/workbook.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = [...utf8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1]!, /<\/w:never>/g));
  const names = [...utf8(files["xl/workbook.xml"]).matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => xmlText(m[1]!, /<\/never>/g));
  const sheets = Object.keys(files)
    .filter((n) => n.startsWith("xl/worksheets/"))
    .sort(naturalOrder);
  const out: string[] = [];
  sheets.forEach((sheet, i) => {
    const rows: string[] = [];
    for (const row of utf8(files[sheet]).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1]!;
        const inner = c[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
        let value = v;
        if (/\bt="s"/.test(attrs)) value = shared[Number(v)] ?? "";
        else if (/\bt="inlineStr"/.test(attrs)) value = xmlText(inner, /<\/never>/g);
        cells.push(value.replace(/\s+/g, " ").trim());
      }
      while (cells.length && !cells.at(-1)) cells.pop();
      if (cells.length) rows.push(cells.join("\t"));
    }
    out.push(`## Sheet: ${names[i] ?? `Sheet ${i + 1}`}\n${rows.join("\n")}`);
  });
  return { text: out.join("\n\n"), parts: sheets.length };
}

function readPptx(bytes: Uint8Array) {
  const files = readZip(bytes, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const slides = Object.keys(files).sort(naturalOrder);
  const text = slides.map((s, i) => `## Slide ${i + 1}\n${xmlText(utf8(files[s]), /<\/a:p>/g)}`).join("\n\n");
  return { text, parts: slides.length };
}

function readOdf(bytes: Uint8Array) {
  const files = readZip(bytes, (n) => n === "content.xml");
  return xmlText(utf8(files["content.xml"]), /<\/text:(p|h)>/g, [
    [/<text:tab\/>/g, "\t"],
    [/<text:line-break\/>/g, "\n"],
    [/<\/table:table-cell>/g, "\t"],
  ]);
}

/** RTF → text: paragraphs and escaped characters kept, formatting dropped. */
export function readRtf(src: string): string {
  let s = src.replace(/\{\\\*[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, ""); // destinations like {\*\generator …}
  s = s.replace(/\{\\(fonttbl|colortbl|stylesheet|info)[\s\S]*?\}\s*\}/g, "");
  s = s.replace(/\\(par|line)\b ?/g, "\n").replace(/\\tab\b ?/g, "\t");
  s = s.replace(/\\'([0-9a-f]{2})/gi, (_, h: string) => new TextDecoder("windows-1252").decode(new Uint8Array([parseInt(h, 16)])));
  s = s.replace(/\\u(-?\d+)\??/g, (_, n: string) => String.fromCharCode((Number(n) + 65536) % 65536));
  s = s
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/\\([{}\\])/g, "$1")
    .replace(/[{}]/g, "");
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/** Old binary Word files: the text runs inside, read approximately (UTF-16 or 8-bit). */
export function readLegacyDoc(b: Uint8Array): string {
  const runs16: string[] = [];
  let cur = "";
  for (let i = 0; i + 1 < b.length; i += 2) {
    const code = b[i]! | (b[i + 1]! << 8);
    const ok = (code >= 32 && code < 0xd800 && code !== 0xfffd) || code === 13 || code === 10 || code === 9;
    if (ok) cur += code === 13 ? "\n" : String.fromCharCode(code);
    else {
      if (cur.replace(/\s/g, "").length >= 12) runs16.push(cur);
      cur = "";
    }
  }
  if (cur.replace(/\s/g, "").length >= 12) runs16.push(cur);
  const runs8: string[] = [];
  cur = "";
  for (const c of b) {
    if ((c >= 32 && c < 127) || c === 13 || c === 10 || c === 9) cur += c === 13 ? "\n" : String.fromCharCode(c);
    else {
      if (cur.replace(/\s/g, "").length >= 20) runs8.push(cur);
      cur = "";
    }
  }
  const best = runs16.join("").length >= runs8.join("").length ? runs16 : runs8;
  return best
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function listZip(bytes: Uint8Array): string {
  const names: string[] = [];
  unzipSync(bytes, {
    filter: (f) => {
      if (!f.name.endsWith("/")) names.push(f.name);
      return false; // list only, don't unpack
    },
  });
  const shown = names.slice(0, 200);
  return `This zip archive contains ${names.length} file${names.length === 1 ? "" : "s"}${names.length > shown.length ? " (first 200 listed)" : ""}:\n${shown.join("\n")}`;
}

async function readPdf(bytes: Uint8Array) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  return {
    text: text
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    parts: totalPages,
  };
}

/** The text models can read from a file. Never throws: a file that can't be read just has no text. */
export async function extractFileText(file: DetectedFile, bytes: Uint8Array): Promise<Extracted> {
  try {
    let text = "";
    let parts: number | null = null;
    switch (file.read) {
      case "text":
        text = file.text ?? decodeText(bytes) ?? "";
        break;
      case "pdf":
        ({ text, parts } = await readPdf(bytes));
        break;
      case "docx":
        text = readDocx(bytes);
        break;
      case "xlsx":
        ({ text, parts } = readXlsx(bytes));
        break;
      case "pptx":
        ({ text, parts } = readPptx(bytes));
        break;
      case "odf":
        text = readOdf(bytes);
        break;
      case "rtf":
        text = readRtf(decodeText(bytes) ?? "");
        break;
      case "doc":
        text = readLegacyDoc(bytes);
        break;
      case "zip":
        text = listZip(bytes);
        break;
      default:
        return { text: null, parts: null, note: file.read === "image" ? null : "not_readable" };
    }
    const trimmed = text.trim();
    if (trimmed.length < 3) return { text: null, parts, note: "no_text" };
    return { text: trimmed.slice(0, MAX_EXTRACTED_CHARS), parts, note: null };
  } catch (err) {
    console.warn(`attachments: couldn't read ${file.typeId}:`, err instanceof Error ? err.message : err);
    return { text: null, parts: null, note: "no_text" };
  }
}

// ── Clean-up ──

/** Deletes files past their retention (and the rows). Runs daily; an R2 lifecycle rule backs it up. */
export async function cleanupAttachments(prisma: PrismaClient, store: FileStore | undefined, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  let removed = 0;
  for (;;) {
    const rows = await prisma.attachment.findMany({
      where: { OR: [{ expiresAt: { lte: now } }, { expiresAt: null, createdAt: { lte: cutoff } }] },
      select: { id: true, storageKey: true },
      take: 500,
    });
    if (!rows.length) break;
    const keys = rows.flatMap((r) => (r.storageKey ? [r.storageKey, textKey(r.storageKey)] : []));
    if (store && keys.length) {
      for (let i = 0; i < keys.length; i += 1000) await store.delete(keys.slice(i, i + 1000));
    }
    await prisma.attachment.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    removed += rows.length;
    if (rows.length < 500) break;
  }
  return removed;
}

/** Bytes → base64 (for images sent to models as data URLs). */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
