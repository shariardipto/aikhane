import { describe, expect, it } from "vitest";
import { CODE_WORKSPACE_PROMPT, IMAGE_READER_PROMPT, imageReaderRequest, imageReadingNote } from "../src/coding.ts";

describe("Code workspace instructions", () => {
  it("ask for working code in fenced blocks, explained in the user's language", () => {
    expect(CODE_WORKSPACE_PROMPT).toMatch(/fenced code blocks/);
    expect(CODE_WORKSPACE_PROMPT).toMatch(/user's language/);
  });
});

describe("image reading for the Code effort", () => {
  it("tells the reader to copy text exactly and not to answer", () => {
    expect(IMAGE_READER_PROMPT).toMatch(/exactly as written/);
    expect(IMAGE_READER_PROMPT).toMatch(/Don't explain, fix or answer/);
    expect(IMAGE_READER_PROMPT).toMatch(/\[unreadable\]/);
  });

  it("says where each image came from, in order", () => {
    expect(imageReaderRequest(["this message"])).toBe("Read this image.\nImage 1: attached to the user's latest message");
    const two = imageReaderRequest(["earlier", "this message"]);
    expect(two.split("\n")).toEqual(["Read these 2 images.", "Image 1: shared earlier in the conversation", "Image 2: attached to the user's latest message"]);
  });

  it("hands the reading to the coding model as a marked note", () => {
    const note = imageReadingNote("  Image 1\n```\nTypeError: x is undefined\n```  \n");
    expect(note.startsWith("[The user's images, read for you by an image-reading model")).toBe(true);
    expect(note.endsWith("```")).toBe(true);
    expect(note).toContain("TypeError: x is undefined");
  });
});
