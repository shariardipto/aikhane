/**
 * Files the model makes: each <aikhane-file> block in a reply becomes a real file.
 *   PDF   → the Markdown is laid out as a page and printed by Cloudflare Browser Run (a real Chrome, so
 *           Bangla is drawn correctly; PDF libraries break Bangla letters). If that fails (no permission,
 *           the free plan's daily minutes used up…) the user gets a Word file instead.
 *   Word  → the Markdown becomes a .docx (headings, lists, tables, code).
 *   Excel → CSV rows become a sheet (numbers stay numbers; the first row is the header).
 *   Others (CSV, Markdown, text, JSON, HTML, code…) → saved as written.
 */
import { Marked, type Token, type Tokens } from "marked";
import * as d from "docx";
import writeXlsxFile from "write-excel-file/universal";
import { outputType, parseDelimited, sheetValue, type FileBlock, type OutputKind } from "@repo/shared";

/** Longest file content turned into a file (characters). */
export const MAX_FILE_CHARS = 300_000;
/** Most files made from one reply. */
export const MAX_FILES_PER_REPLY = 5;

export interface BuiltFile {
  name: string;
  mime: string;
  kind: OutputKind;
  bytes: Uint8Array;
  /** pdf_fallback: a Word file made because the PDF couldn't be. */
  note?: "pdf_fallback";
}

export interface PdfService {
  accountId: string;
  token: string;
  /** For tests and proxies. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Builds one file from a block. Throws when nothing can be made (unknown type, empty, too long). */
export async function buildOutputFile(block: FileBlock, pdf: PdfService | null): Promise<BuiltFile> {
  const type = outputType(block.name);
  if (!type) throw new Error(`Files of this type can't be made: ${block.name}`);
  const content = block.content;
  if (!content.trim()) throw new Error("The file is empty.");
  if (content.length > MAX_FILE_CHARS) throw new Error("The file is too long.");
  const ext = block.name.split(".").pop()!.toLowerCase();

  if (ext === "pdf") {
    try {
      if (!pdf) throw new Error("PDF making isn't set up.");
      return { name: block.name, mime: type.mime, kind: type.kind, bytes: await renderPdf(content, pdf) };
    } catch (err) {
      console.warn("files: PDF failed, making a Word file instead:", err instanceof Error ? err.message : err);
      const name = block.name.replace(/\.pdf$/i, ".docx");
      return {
        name,
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        kind: "DOCUMENT",
        bytes: await markdownToDocx(content),
        note: "pdf_fallback",
      };
    }
  }
  if (ext === "docx") return { name: block.name, mime: type.mime, kind: type.kind, bytes: await markdownToDocx(content) };
  if (ext === "xlsx") return { name: block.name, mime: type.mime, kind: type.kind, bytes: await csvToXlsx(content) };
  // A byte-order mark so Excel opens Bangla CSV text correctly.
  const text = ext === "csv" ? `﻿${content}` : content;
  return { name: block.name, mime: `${type.mime};charset=utf-8`, kind: type.kind, bytes: new TextEncoder().encode(text) };
}

// ── Excel ──

export async function csvToXlsx(csv: string): Promise<Uint8Array> {
  const rows = parseDelimited(csv, csv.split("\n")[0]!.includes("\t") ? "\t" : ",");
  if (!rows.length) throw new Error("No rows to put in the sheet.");
  const data = rows.map((r, i) => r.map((c) => (i === 0 ? { value: c.trim(), fontWeight: "bold" as const } : { value: sheetValue(c) ?? undefined })));
  const blob = await writeXlsxFile(data).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}

// ── PDF (Cloudflare Browser Run) ──

/** The document's page: the app's fonts (Bangla included), simple print styles. */
export function documentHtml(markdown: string): string {
  // Raw HTML in the model's text is shown as text, and pictures as their description: the page loads
  // nothing but its fonts.
  const md = new Marked({ gfm: true, breaks: false });
  md.use({
    renderer: {
      html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
      image: ({ text }: Tokens.Image) => escapeHtml(text),
    },
  });
  const body = md.parse(markdown, { async: false }) as string;
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans:ital,wght@0,400;0,700;1,400&family=Noto+Sans+Bengali:wght@400;700&family=Noto+Sans+Mono&display=block" rel="stylesheet">
<style>
  body { font-family: "Noto Sans", "Noto Sans Bengali", sans-serif; font-size: 11pt; line-height: 1.55; color: #111; }
  h1 { font-size: 22pt; margin: 0 0 10pt; } h2 { font-size: 16pt; margin: 16pt 0 6pt; } h3 { font-size: 13pt; margin: 12pt 0 4pt; }
  p { margin: 0 0 8pt; } ul, ol { margin: 0 0 8pt; padding-left: 18pt; } li { margin: 2pt 0; }
  table { border-collapse: collapse; width: 100%; margin: 8pt 0; font-size: 10pt; }
  th, td { border: 1px solid #bbb; padding: 4pt 6pt; text-align: left; vertical-align: top; } th { background: #f1f1ee; }
  pre { background: #f4f4f2; border: 1px solid #ddd; padding: 8pt; white-space: pre-wrap; word-break: break-word; font-size: 9.5pt; }
  code { font-family: "Noto Sans Mono", monospace; } :not(pre) > code { background: #f1f1ee; padding: 0 3pt; }
  blockquote { border-left: 3pt solid #ccc; margin: 8pt 0; padding-left: 10pt; color: #444; }
  a { color: #1a4fa3; } hr { border: 0; border-top: 1px solid #ccc; margin: 12pt 0; }
</style></head><body>${body}</body></html>`;
}

export async function renderPdf(markdown: string, svc: PdfService): Promise<Uint8Array> {
  const base =
    (svc.baseUrl?.replace(/\/+$/, "") || "https://api.cloudflare.com/client/v4") + `/accounts/${encodeURIComponent(svc.accountId.trim())}/browser-run/pdf`;
  const res = await (svc.fetch ?? fetch)(base, {
    method: "POST",
    headers: { authorization: `Bearer ${svc.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      html: documentHtml(markdown),
      gotoOptions: { waitUntil: "networkidle0", timeout: 25_000 },
      // Only the page and its fonts load: no pictures, scripts or other requests.
      rejectResourceTypes: ["image", "media", "script", "xhr", "fetch", "websocket", "eventsource"],
      pdfOptions: { format: "a4", printBackground: true, margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" } },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("pdf")) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Browser Run answered HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// ── Word ──

const MONO = "Consolas";
type Run = d.TextRun | d.ExternalHyperlink;
type Block = d.Paragraph | d.Table;
type Style = { bold?: boolean; italics?: boolean; mono?: boolean; strike?: boolean };

/** Inline Markdown (bold, italic, code, links…) as Word text runs. */
function runs(tokens: Token[] | undefined, style: Style = {}): Run[] {
  return (tokens ?? []).flatMap((t): Run[] => {
    switch (t.type) {
      case "strong":
        return runs((t as Tokens.Strong).tokens, { ...style, bold: true });
      case "em":
        return runs((t as Tokens.Em).tokens, { ...style, italics: true });
      case "del":
        return runs((t as Tokens.Del).tokens, { ...style, strike: true });
      case "codespan":
        return [new d.TextRun({ text: unescape((t as Tokens.Codespan).text), font: MONO })];
      case "br":
        return [new d.TextRun({ text: "", break: 1 })];
      case "link": {
        const link = t as Tokens.Link;
        const label = runs(link.tokens, style).filter((r): r is d.TextRun => r instanceof d.TextRun);
        return /^https?:/i.test(link.href)
          ? [new d.ExternalHyperlink({ link: link.href, children: label.length ? label : [new d.TextRun(link.href)] })]
          : label;
      }
      case "image":
        return [new d.TextRun({ text: unescape((t as Tokens.Image).text), italics: true })];
      case "text": {
        const text = t as Tokens.Text;
        if (text.tokens?.length) return runs(text.tokens, style);
        return [
          new d.TextRun({ text: unescape(text.text), bold: style.bold, italics: style.italics, strike: style.strike, font: style.mono ? MONO : undefined }),
        ];
      }
      case "escape":
      case "html":
        return [new d.TextRun({ text: unescape((t as Tokens.Escape).text), bold: style.bold, italics: style.italics })];
      default:
        return "text" in t && typeof t.text === "string" ? [new d.TextRun(unescape(t.text))] : [];
    }
  });
}

const HEADING = [
  d.HeadingLevel.HEADING_1,
  d.HeadingLevel.HEADING_2,
  d.HeadingLevel.HEADING_3,
  d.HeadingLevel.HEADING_4,
  d.HeadingLevel.HEADING_5,
  d.HeadingLevel.HEADING_6,
];

/** Block Markdown (headings, paragraphs, lists, tables, code…) as Word paragraphs and tables. */
function blocks(tokens: Token[], depth = 0): Block[] {
  return tokens.flatMap((t): Block[] => {
    switch (t.type) {
      case "heading": {
        const h = t as Tokens.Heading;
        return [new d.Paragraph({ heading: HEADING[Math.min(h.depth, 6) - 1], children: runs(h.tokens) })];
      }
      case "paragraph":
        return [new d.Paragraph({ children: runs((t as Tokens.Paragraph).tokens), spacing: { after: 120 } })];
      case "text":
        return [new d.Paragraph({ children: runs([t]) })];
      case "list": {
        const list = t as Tokens.List;
        const start = typeof list.start === "number" ? list.start : 1;
        return list.items.flatMap((item, i) => {
          const own = item.tokens.filter((x) => x.type !== "list");
          const inline = own.flatMap((x) => (x.type === "paragraph" || x.type === "text" ? runs((x as Tokens.Paragraph).tokens ?? [x]) : []));
          const first = list.ordered
            ? new d.Paragraph({ children: [new d.TextRun(`${start + i}. `), ...inline], indent: { left: 360 * (depth + 1), hanging: 360 } })
            : new d.Paragraph({ bullet: { level: Math.min(depth, 8) }, children: inline });
          const nested = item.tokens.filter((x) => x.type === "list");
          return [first, ...blocks(nested, depth + 1)];
        });
      }
      case "code":
        return [
          ...(t as Tokens.Code).text.split("\n").map(
            (line) =>
              new d.Paragraph({
                children: [new d.TextRun({ text: line || " ", font: MONO, size: 19 })],
                shading: { type: d.ShadingType.CLEAR, fill: "F2F2F0", color: "auto" },
                spacing: { after: 0 },
              }),
          ),
          new d.Paragraph({ children: [] }),
        ];
      case "table": {
        const table = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[], header: boolean) =>
          new d.TableRow({
            tableHeader: header,
            children: cells.map((c) => new d.TableCell({ children: [new d.Paragraph({ children: runs(c.tokens, { bold: header }) })] })),
          });
        return [
          new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, rows: [row(table.header, true), ...table.rows.map((r) => row(r, false))] }),
          new d.Paragraph({ children: [] }),
        ];
      }
      case "blockquote":
        return blocks((t as Tokens.Blockquote).tokens, depth).map((b) => b);
      case "hr":
        return [new d.Paragraph({ children: [], border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: "BBBBBB", space: 1 } } })];
      case "space":
        return [];
      default:
        return "text" in t && typeof t.text === "string" ? [new d.Paragraph({ children: [new d.TextRun(unescape(t.text))] })] : [];
    }
  });
}

export async function markdownToDocx(markdown: string): Promise<Uint8Array> {
  const tokens = new Marked({ gfm: true }).lexer(markdown);
  const doc = new d.Document({
    creator: "AiKhane",
    // Bangla is a complex script in Word: it gets its own font (Nirmala UI ships with Windows).
    styles: { default: { document: { run: { font: { ascii: "Calibri", hAnsi: "Calibri", cs: "Nirmala UI", eastAsia: "Calibri" }, size: 22 } } } },
    sections: [{ children: blocks(tokens) }],
  });
  return new Uint8Array(await d.Packer.toArrayBuffer(doc));
}
