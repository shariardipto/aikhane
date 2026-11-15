import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { cleanFileName, outputType, parseFileBlocks, replyWithoutFiles, splitReply, type FileBlock } from "@repo/shared";
import { buildOutputFile, documentHtml, MAX_FILE_CHARS } from "../src/services/file-output.ts";

const block = (name: string, content: string): FileBlock => ({ name, content, start: 0, end: 0, closed: true });
const zipText = (bytes: Uint8Array, path: string) => strFromU8(unzipSync(bytes)[path]!);

const DOC = [
  "# প্রতিবেদন: ফলের দাম",
  "",
  "Here is a **bold** and *italic* line with `code` and a [link](https://example.com).",
  "",
  "| Fruit | Price |",
  "|---|---|",
  "| Mango | 120 |",
  "",
  "- one",
  "  - nested",
  "1. first",
  "",
  "```js",
  "console.log(1);",
  "```",
].join("\n");

describe("file blocks in a reply", () => {
  it("finds closed blocks, cleans their names, and keeps the text around them", () => {
    const reply = `Here you go.\n<aikhane-file name="../My Report?.pdf">\n# Title\nBody\n</aikhane-file>\nAnd a sheet:\n<aikhane-file name='data.xlsx'>a,b\n1,2</aikhane-file>`;
    const blocks = parseFileBlocks(reply);
    expect(blocks.map((b) => [b.name, b.content, b.closed])).toEqual([
      ["My Report.pdf", "# Title\nBody", true],
      ["data.xlsx", "a,b\n1,2", true],
    ]);
    expect(splitReply(reply).map((p) => ("text" in p ? "text" : p.file.name))).toEqual(["text", "My Report.pdf", "text", "data.xlsx"]);
    expect(replyWithoutFiles(reply)).toBe("Here you go.\n[file: My Report.pdf]\nAnd a sheet:\n[file: data.xlsx]");
  });

  it("marks the last block open while the reply is still coming", () => {
    const [b] = parseFileBlocks('Writing…\n<aikhane-file name="notes.md">\n# Notes\nhalf a li');
    expect(b).toMatchObject({ name: "notes.md", closed: false, content: "# Notes\nhalf a li" });
  });

  it("knows what it can make", () => {
    expect(outputType("a.PDF")?.label).toBe("PDF");
    expect(outputType("slides.pptx")).toBeNull();
    expect(cleanFileName("C:\\x\\y<z>.csv")).toBe("yz.csv");
  });
});

describe("buildOutputFile", () => {
  it("text files are saved as written (CSV with a byte-order mark for Excel)", async () => {
    const csv = await buildOutputFile(block("prices.csv", "name,price\nআম,80"), null);
    expect(csv.mime).toBe("text/csv;charset=utf-8");
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(csv.bytes)).toBe("\ufeffname,price\nআম,80");
    const md = await buildOutputFile(block("notes.md", "# Hi"), null);
    expect(new TextDecoder().decode(md.bytes)).toBe("# Hi");
  });

  it("Word: headings, Bangla, bold, tables, lists and code from the Markdown", async () => {
    const f = await buildOutputFile(block("report.docx", DOC), null);
    expect(f.kind).toBe("DOCUMENT");
    const xml = zipText(f.bytes, "word/document.xml");
    for (const s of ["প্রতিবেদন: ফলের দাম", "bold", "Mango", "console.log(1);", "nested", "1. "]) expect(xml).toContain(s);
    expect(xml).toContain("<w:tbl>");
    expect(xml).toContain("Heading1");
    expect(xml).toContain("<w:b/>");
  });

  it("Excel: CSV rows with numbers as numbers and a bold header", async () => {
    const f = await buildOutputFile(block("stock.xlsx", 'item,qty\nআম,"1,000"\nMango,007'), null);
    const sheet = zipText(f.bytes, "xl/worksheets/sheet1.xml");
    const shared = zipText(f.bytes, "xl/sharedStrings.xml");
    expect(shared).toContain("আম");
    expect(shared).toContain("007"); // an ID with a leading zero stays text
    expect(sheet).toContain("<v>1000</v>");
  });

  it("PDF: the page goes to Cloudflare Browser Run; a failure gives a Word file instead", async () => {
    const calls: Array<{ url: string; body: { html: string; rejectResourceTypes: string[] } }> = [];
    const pdfBytes = new TextEncoder().encode("%PDF-1.7 fake");
    const ok = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(pdfBytes, { status: 200, headers: { "content-type": "application/pdf" } });
    }) as typeof fetch;
    const f = await buildOutputFile(block("report.pdf", DOC), { accountId: "acc1", token: "t", fetch: ok });
    expect(f).toMatchObject({ name: "report.pdf", mime: "application/pdf" });
    expect(new TextDecoder().decode(f.bytes)).toBe("%PDF-1.7 fake");
    expect(calls[0]!.url).toBe("https://api.cloudflare.com/client/v4/accounts/acc1/browser-run/pdf");
    expect(calls[0]!.body.html).toContain("Noto Sans Bengali");
    expect(calls[0]!.body.rejectResourceTypes).toContain("script");

    const refused = (async () =>
      new Response('{"errors":[{"message":"Authentication error"}]}', { status: 403, headers: { "content-type": "application/json" } })) as typeof fetch;
    const fallback = await buildOutputFile(block("report.pdf", DOC), { accountId: "acc1", token: "t", fetch: refused });
    expect(fallback).toMatchObject({ name: "report.docx", note: "pdf_fallback", kind: "DOCUMENT" });
    expect(zipText(fallback.bytes, "word/document.xml")).toContain("প্রতিবেদন");
  });

  it("the PDF page shows raw HTML and pictures from the model as text, never loading them", () => {
    const html = documentHtml("Hi <script>alert(1)</script> ![a cat](https://evil.test/x.png)");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("evil.test");
  });

  it("refuses what it can't make", async () => {
    await expect(buildOutputFile(block("deck.pptx", "x"), null)).rejects.toThrow(/can't be made/);
    await expect(buildOutputFile(block("a.txt", "   "), null)).rejects.toThrow(/empty/);
    await expect(buildOutputFile(block("a.txt", "x".repeat(MAX_FILE_CHARS + 1)), null)).rejects.toThrow(/too long/);
  });
});
