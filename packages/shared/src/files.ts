/**
 * Files the model makes. The model writes a file's contents between
 * `<aikhane-file name="report.pdf">` and `</aikhane-file>`; the server turns each block into a real file
 * (PDF, Word, Excel, CSV, Markdown, text, code…) and the app shows it as a file card with Download. The same
 * parser runs on both sides.
 */

export const FILE_TAG = "aikhane-file";

export interface FileBlock {
  /** The file name the model gave, cleaned (see cleanFileName). */
  name: string;
  /** What the model wrote inside the block. */
  content: string;
  /** Where the block sits in the reply. */
  start: number;
  end: number;
  /** false while the reply is still being written. */
  closed: boolean;
}

export type OutputKind = "DOCUMENT" | "SPREADSHEET" | "TEXT";

export interface OutputType {
  mime: string;
  kind: OutputKind;
  /** "markdown": the model writes Markdown and the server lays it out; "csv": rows become a sheet; "raw": saved as written. */
  source: "markdown" | "csv" | "raw";
  /** Shown on the file card. */
  label: string;
}

const CODE_EXTS = [
  "py",
  "js",
  "ts",
  "tsx",
  "jsx",
  "java",
  "kt",
  "swift",
  "dart",
  "go",
  "rs",
  "c",
  "h",
  "cpp",
  "cs",
  "php",
  "rb",
  "lua",
  "r",
  "sql",
  "sh",
  "ps1",
  "bat",
  "css",
  "scss",
  "yml",
  "yaml",
  "toml",
  "ini",
  "vue",
  "svelte",
  "graphql",
];

/** What the server can make, by extension. PowerPoint isn't one yet. */
export const OUTPUT_TYPES: Record<string, OutputType> = {
  pdf: { mime: "application/pdf", kind: "DOCUMENT", source: "markdown", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "DOCUMENT", source: "markdown", label: "Word" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "SPREADSHEET", source: "csv", label: "Excel" },
  csv: { mime: "text/csv", kind: "SPREADSHEET", source: "raw", label: "CSV" },
  md: { mime: "text/markdown", kind: "TEXT", source: "raw", label: "Markdown" },
  txt: { mime: "text/plain", kind: "TEXT", source: "raw", label: "Text" },
  json: { mime: "application/json", kind: "TEXT", source: "raw", label: "JSON" },
  html: { mime: "text/html", kind: "TEXT", source: "raw", label: "HTML" },
  xml: { mime: "application/xml", kind: "TEXT", source: "raw", label: "XML" },
  svg: { mime: "image/svg+xml", kind: "TEXT", source: "raw", label: "SVG" },
  ...Object.fromEntries(CODE_EXTS.map((e) => [e, { mime: "text/plain", kind: "TEXT" as const, source: "raw" as const, label: e.toUpperCase() }])),
};

/** A file's extension, lower case ("Report.PDF" → "pdf"). */
export const extensionOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

/** The type a file name asks for, or null when the server can't make it (e.g. .pptx). */
export const outputType = (name: string): OutputType | null => OUTPUT_TYPES[extensionOf(name)] ?? null;

/** A safe file name: no folders or characters file systems refuse; at most 100 characters. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[<>:"|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const ext = extensionOf(cleaned);
  const stem = (ext ? cleaned.slice(0, -(ext.length + 1)) : cleaned).slice(0, 90).trim() || "file";
  return ext ? `${stem}.${ext}` : stem;
}

const OPEN = new RegExp(`<${FILE_TAG}\\s+name\\s*=\\s*["']([^"'\\n]{1,200})["']\\s*>`, "gi");
const CLOSE = `</${FILE_TAG}>`;

/** The file blocks in a reply, in order (the last one may still be open while it streams). */
export function parseFileBlocks(text: string): FileBlock[] {
  const blocks: FileBlock[] = [];
  OPEN.lastIndex = 0;
  for (let m = OPEN.exec(text); m; m = OPEN.exec(text)) {
    const bodyStart = m.index + m[0].length;
    const closeAt = text.toLowerCase().indexOf(CLOSE, bodyStart);
    const closed = closeAt >= 0;
    const bodyEnd = closed ? closeAt : text.length;
    blocks.push({
      name: cleanFileName(m[1]!),
      content: text
        .slice(bodyStart, bodyEnd)
        .replace(/^\r?\n/, "")
        .replace(/\r?\n$/, ""),
      start: m.index,
      end: closed ? closeAt + CLOSE.length : text.length,
      closed,
    });
    if (!closed) break;
    OPEN.lastIndex = closeAt + CLOSE.length;
  }
  return blocks;
}

/** The reply split into text and file blocks, for showing it. */
export function splitReply(text: string): Array<{ text: string } | { file: FileBlock }> {
  const parts: Array<{ text: string } | { file: FileBlock }> = [];
  let at = 0;
  for (const b of parseFileBlocks(text)) {
    if (b.start > at) parts.push({ text: text.slice(at, b.start) });
    parts.push({ file: b });
    at = b.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The reply as text, with each file block replaced by "[file: name]" (for Copy). */
export const replyWithoutFiles = (text: string) =>
  splitReply(text)
    .map((p) => ("text" in p ? p.text : `[file: ${p.file.name}]`))
    .join("")
    .trim();

/** Splits CSV (or TSV) text into rows, with quoted fields ("a, b", ""quotes"") handled. */
export function parseDelimited(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** "1,234.5" → 1234.5; anything that isn't plainly a number stays text (IDs with leading zeros too). */
export function sheetValue(raw: string): string | number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^-?(0|[1-9]\d{0,2}(,\d{3})+|[1-9]\d*)(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ""));
  return s;
}
