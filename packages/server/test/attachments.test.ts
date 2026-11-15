import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  attachmentLimits,
  cleanFileName,
  decodeText,
  detectFile,
  extractFileText,
  readLegacyDoc,
  readRtf,
  type DetectedFile,
} from "../src/services/attachments.ts";

const bytes = (...xs: number[]) => new Uint8Array(xs);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);

/** A one-page PDF with real text, with a correct cross-reference table. */
function makePdf(text: string): Uint8Array {
  const stream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

const read = async (name: string, data: Uint8Array) => {
  const file = detectFile(name, data);
  if ("reject" in file) throw new Error(`rejected: ${file.reject}`);
  return { file, extracted: await extractFileText(file as DetectedFile, data) };
};

describe("attachmentLimits", () => {
  it("defaults to 10 files, 5 MB and 15 days, and reads overrides", () => {
    expect(attachmentLimits({})).toEqual({ maxFiles: 10, maxBytes: 5 * 1024 * 1024, retentionDays: 15 });
    expect(attachmentLimits({ ATTACHMENT_MAX_FILES: "3", ATTACHMENT_MAX_BYTES: "1000", ATTACHMENT_RETENTION_DAYS: "7" })).toEqual({
      maxFiles: 3,
      maxBytes: 1000,
      retentionDays: 7,
    });
    expect(attachmentLimits({ ATTACHMENT_MAX_FILES: "nonsense" }).maxFiles).toBe(10);
  });
});

describe("detectFile", () => {
  it("knows images by their bytes, even when misnamed", () => {
    expect(detectFile("photo.png", PNG)).toMatchObject({ typeId: "png", kind: "IMAGE", mime: "image/png" });
    expect(detectFile("photo.png", JPEG)).toMatchObject({ typeId: "jpeg", kind: "IMAGE" });
  });

  it("refuses programs whatever they're called", () => {
    expect(detectFile("setup.exe", strToU8("hello"))).toEqual({ reject: "type_not_allowed" });
    expect(detectFile("notes.txt", bytes(0x4d, 0x5a, 0x90, 0x00))).toEqual({ reject: "type_not_allowed" });
    expect(detectFile("tool", bytes(0x7f, 0x45, 0x4c, 0x46, 2, 1))).toEqual({ reject: "type_not_allowed" });
  });

  it("refuses a file whose name promises a format its bytes don't have", () => {
    expect(detectFile("report.pdf", strToU8("just some text"))).toEqual({ reject: "unreadable" });
    expect(detectFile("movie.mp4", strToU8("not a video"))).toEqual({ reject: "unreadable" });
  });

  it("accepts text and code, and refuses unknown binary files", () => {
    expect(detectFile("notes.txt", strToU8("hello"))).toMatchObject({ kind: "TEXT", text: "hello" });
    expect(detectFile("app.py", strToU8("print('hi')"))).toMatchObject({ kind: "TEXT", typeId: "py" });
    expect(detectFile("data.weird", bytes(0, 1, 2, 3, 0, 255))).toEqual({ reject: "type_not_allowed" });
    expect(detectFile("empty.txt", new Uint8Array())).toEqual({ reject: "unreadable" });
  });

  it("tells zip-based office files apart by name", () => {
    const zip = zipSync({ "word/document.xml": strToU8("<w:document/>") });
    expect(detectFile("a.docx", zip)).toMatchObject({ typeId: "docx", kind: "DOCUMENT" });
    expect(detectFile("a.xlsx", zip)).toMatchObject({ typeId: "xlsx", kind: "SPREADSHEET" });
    expect(detectFile("a.zip", zip)).toMatchObject({ typeId: "zip", kind: "ARCHIVE" });
    expect(detectFile("a.bin2", zip)).toMatchObject({ typeId: "zip" });
  });

  it("knows media and archives", () => {
    expect(detectFile("clip.mp4", bytes(0, 0, 0, 0x18, ...strToU8("ftypisom")))).toMatchObject({ kind: "VIDEO" });
    expect(detectFile("song.mp3", strToU8("ID3\u0004"))).toMatchObject({ kind: "AUDIO" });
    expect(detectFile("x.7z", bytes(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4))).toMatchObject({ kind: "ARCHIVE" });
  });
});

describe("extractFileText", () => {
  it("reads PDF text and counts pages", async () => {
    const { file, extracted } = await read("report.pdf", makePdf("Hello PDF world"));
    expect(file).toMatchObject({ typeId: "pdf", kind: "DOCUMENT" });
    expect(extracted.text).toContain("Hello PDF world");
    expect(extracted.parts).toBe(1);
  });

  it("reads Word paragraphs", async () => {
    const xml = `<w:document><w:body><w:p><w:r><w:t>First &amp; foremost</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t><w:tab/><w:t>line</w:t></w:r></w:p></w:body></w:document>`;
    const { extracted } = await read("letter.docx", zipSync({ "word/document.xml": strToU8(xml), "[Content_Types].xml": strToU8("<Types/>") }));
    expect(extracted.text).toBe("First & foremost\nSecond\tline");
  });

  it("reads Excel sheets with shared strings", async () => {
    const zip = zipSync({
      "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="Sales" sheetId="1"/></sheets></workbook>`),
      "xl/sharedStrings.xml": strToU8(`<sst><si><t>Item</t></si><si><t>Rice</t></si></sst>`),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>40.5</v></c></row></sheetData></worksheet>`,
      ),
    });
    const { extracted } = await read("sales.xlsx", zip);
    expect(extracted.text).toBe("## Sheet: Sales\nItem\t12\nRice\t40.5");
    expect(extracted.parts).toBe(1);
  });

  it("reads PowerPoint slides in order", async () => {
    const slide = (t: string) => strToU8(`<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`);
    const { extracted } = await read("deck.pptx", zipSync({ "ppt/slides/slide10.xml": slide("Ten"), "ppt/slides/slide2.xml": slide("Two") }));
    expect(extracted.text).toBe("## Slide 1\nTwo\n\n## Slide 2\nTen");
  });

  it("lists a zip's files instead of unpacking them", async () => {
    const { extracted } = await read("bundle.zip", zipSync({ "a.txt": strToU8("x"), "folder/b.png": PNG }));
    expect(extracted.text).toContain("contains 2 files");
    expect(extracted.text).toContain("folder/b.png");
  });

  it("says when a file has no text or can't be read", async () => {
    expect((await read("clip.mp4", bytes(0, 0, 0, 0x18, ...strToU8("ftypisom")))).extracted).toEqual({ text: null, parts: null, note: "not_readable" });
    expect((await read("photo.png", PNG)).extracted.note).toBeNull();
    expect((await read("blank.txt", strToU8("  \n "))).extracted.note).toBe("no_text");
  });
});

describe("format helpers", () => {
  it("strips RTF formatting", () => {
    expect(readRtf("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Hello\\par Caf\\'e9 \\b bold\\b0}")).toBe("Hello\nCafé bold");
  });

  it("finds the text in an old Word file", () => {
    const utf16 = new Uint8Array([...strToU8("Quarterly report for Dhaka branch")].flatMap((c) => [c, 0]));
    const doc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(64).fill(0), ...utf16, 0, 0]);
    expect(readLegacyDoc(doc)).toBe("Quarterly report for Dhaka branch");
  });

  it("decodes text encodings and spots binary", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]))).toBe("AB");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8("আমি")]))).toBe("আমি");
    expect(decodeText(new Uint8Array([0x41, 0x00, 0x42]))).toBeNull();
  });

  it("cleans file names", () => {
    expect(cleanFileName("C:\\Users\\me\\Desktop\\report.pdf")).toBe("report.pdf");
    expect(cleanFileName('bad<>:"|?*name.txt')).toBe("badname.txt");
    expect(cleanFileName("")).toBe("file");
    const long = cleanFileName(`${"a".repeat(300)}.docx`);
    expect(long.length).toBe(150);
    expect(long.endsWith(".docx")).toBe(true);
  });
});
