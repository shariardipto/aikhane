import { describe, expect, it } from "vitest";
import { plainText, searchQuery, searchSnippet } from "../src/search.ts";

describe("searchQuery", () => {
  it("trims, joins spaces and skips queries too short to be useful", () => {
    expect(searchQuery("  mango   prices ")).toBe("mango prices");
    expect(searchQuery("a")).toBeNull();
    expect(searchQuery("")).toBeNull();
    expect(searchQuery(null)).toBeNull();
    expect(searchQuery("x".repeat(300))).toHaveLength(100);
  });
});

describe("searchSnippet", () => {
  it("shows the text around the match, with … where it was cut", () => {
    const long = `${"intro words ".repeat(30)}the quadratic formula solves it ${"more words ".repeat(30)}`;
    const s = searchSnippet(long, "QUADRATIC");
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(s.toLowerCase()).toContain("quadratic formula");
    expect(s.length).toBeLessThanOrEqual(162);
  });

  it("works in Bangla and Banglish", () => {
    expect(searchSnippet("আমার প্রিয় ফল হলো আম, আর রাজশাহীর আম সবচেয়ে মিষ্টি।", "রাজশাহী")).toContain("রাজশাহীর আম");
    expect(searchSnippet("ami kal Sylhet jabo, tumi ki jabe?", "sylhet")).toContain("Sylhet jabo");
  });

  it("drops Markdown symbols and shows files the AI made by name", () => {
    expect(plainText("## Plan\n\n**Bold** and `code` | table |\n- item")).toBe("Plan Bold and code table item");
    expect(plainText('Here: <aikhane-file name="cv.pdf"># Long CV text</aikhane-file> done')).toBe("Here: [file: cv.pdf] done");
    expect(plainText("see [the docs](https://example.com) now")).toBe("see the docs now");
  });

  it("falls back to the start when the match was inside a file", () => {
    const s = searchSnippet(`Made it. <aikhane-file name="x.md">${"secret ".repeat(100)}</aikhane-file>`, "secret");
    expect(s).toBe("Made it. [file: x.md]");
  });
});
