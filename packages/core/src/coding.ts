/**
 * The Code workspace: instructions every effort gets there (Fast, Smart, Expert and Code), and the
 * image-reading step the Code effort uses when its own models can't see images.
 */

/** Added to the instructions of every message sent from the Code workspace, whatever the effort. */
export const CODE_WORKSPACE_PROMPT =
  "You are working in AiKhane's Code workspace, helping with programming. Give complete, working code in fenced code blocks marked with the language, with short explanations of what it does and why. Point out bugs, edge cases and security problems you notice. When a request is ambiguous, ask one short question before writing a lot of code. Explain in the user's language; keep code, identifiers and commands as they are.";

/** Told to the image-reading model: what it writes is all the coding model will know about the images. */
export const IMAGE_READER_PROMPT =
  'You read images for a programming assistant that can\'t see them. For each image, in order, write a heading ("Image 1", "Image 2"…), then:\n' +
  "1. Every piece of visible text exactly as written: code, error messages, stack traces, terminal output, logs, file names, line numbers, URLs and settings. Put code and terminal text in fenced code blocks; keep spacing and indentation.\n" +
  "2. A short description of anything that isn't text (a page layout, an interface, a diagram, a chart), with the details a developer would need.\n" +
  "Don't explain, fix or answer anything, and don't guess at text you can't read: write [unreadable].";

/** What the image-reading model is asked, with where each image came from. */
export function imageReaderRequest(sources: Array<"this message" | "earlier">): string {
  const list = sources.map(
    (s, i) => `Image ${i + 1}: ${s === "this message" ? "attached to the user's latest message" : "shared earlier in the conversation"}`,
  );
  return `Read ${sources.length === 1 ? "this image" : `these ${sources.length} images`}.\n${list.join("\n")}`;
}

/** Put into the user's message for the coding model, in place of the images it can't see. */
export function imageReadingNote(text: string): string {
  return `[The user's images, read for you by an image-reading model (you can't see them yourself; rely on this):]\n${text.trim()}`;
}
