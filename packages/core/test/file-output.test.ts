import { describe, expect, it } from "vitest";
import { FILE_OUTPUT_PROMPT, FILE_TEXT_PROMPT, wantsFile } from "../src/file-output.ts";

describe("wantsFile", () => {
  it("spots requests for a file by format", () => {
    for (const m of [
      "Make me a PDF of my CV",
      "can you give this as a docx?",
      "Export the list to CSV",
      "I need an Excel sheet of my monthly expenses",
      "write it as a JSON file",
      "turn these notes into slides",
    ]) {
      expect(wantsFile(m), m).toBe(true);
    }
  });

  it("spots 'file' and 'document' with a making or saving verb, in English and Banglish", () => {
    expect(wantsFile("Create a downloadable file with these names")).toBe(true);
    expect(wantsFile("ekta file banao amar jonno")).toBe(true);
    expect(wantsFile("save this as a Word document")).toBe(true);
  });

  it("spots Bangla requests", () => {
    expect(wantsFile("আমার জন্য একটা পিডিএফ বানিয়ে দাও")).toBe(true);
    expect(wantsFile("এক্সেল ফাইলে হিসাবটা দাও")).toBe(true);
  });

  it("leaves ordinary messages alone (they don't pay for the extra instructions)", () => {
    for (const m of [
      "What is the capital of Bangladesh?",
      "Explain photosynthesis simply",
      "ami kal ki korbo?",
      "আজকের আবহাওয়া কেমন?",
      "Fix this bug in my loop",
    ]) {
      expect(wantsFile(m), m).toBe(false);
    }
  });

  it("tells signed-in users' models to write file blocks, and guests' models to write text to copy", () => {
    expect(FILE_OUTPUT_PROMPT).toContain('<aikhane-file name="NAME.EXT">');
    expect(FILE_OUTPUT_PROMPT).toMatch(/PowerPoint files can't be made/);
    expect(FILE_OUTPUT_PROMPT).toMatch(/Never write download links/);
    expect(FILE_TEXT_PROMPT).toMatch(/fenced code block marked with its type/);
    expect(FILE_TEXT_PROMPT).not.toContain("aikhane-file");
  });
});
