/**
 * Files in replies. When a message asks for a file, the model is told how to make one: write the file's
 * contents between <aikhane-file name="…"> and </aikhane-file>, and AiKhane turns that block into a real
 * file (see packages/server/src/services/file-output.ts) shown as a card with Download. Guests can't get
 * files (they're asked to sign up), so they get the text-only instructions. Only for file requests: the
 * instructions cost tokens, so ordinary messages don't carry them.
 */

export const FILE_OUTPUT_PROMPT =
  "Files: when the user wants a file, make it by writing its complete contents between <aikhane-file name=\"NAME.EXT\"> and </aikhane-file> (one block per file; the extension sets the type). AiKhane turns each block into a real file the user downloads. Types: .pdf and .docx (write the document in Markdown: headings, lists, tables), .xlsx (write CSV; the first row is the header), .csv, .md, .txt, .json, .html, and code files (.py, .js…). Give the file a short, clear name. Before the block, say in one line what the file is; don't repeat its contents outside the block. PowerPoint files can't be made: offer a PDF or Word document instead. Never write download links like sandbox:/.";

/** For guests (files need an account): the contents as text to copy. */
export const FILE_TEXT_PROMPT =
  'Files: you can\'t create, attach or send files here, and you have no download links. When the user wants a file, write its full contents in your reply so they can copy it: data or code (CSV, JSON, HTML, a script, a config…) in one fenced code block marked with its type (for example ```csv); a document (letter, report, CV, notes…) as a well-formatted answer with headings, lists and tables. Never write links like sandbox:/ or "download here".';

/** File types and formats people ask for by name. */
const FORMATS = /\b(pdf|docx?|csv|tsv|xlsx?|excel|spreadsheets?|sheet|pptx?|powerpoint|slides?|json|yaml|yml|xml|markdown|\.md|txt)\b/i;
/** "file" / "document" with a making or saving verb: "make a file", "export as document", "file banao". */
const FILE_WORD = /\b(files?|documents?|downloads?|downloadable|word)\b/i;
const MAKING =
  /\b(make|create|generate|build|write|export|save|convert|give|send|download|produce|prepare|turn|banao|banai|baniye|bana|banate|dao|den|diye|kore|koro|lagbe)\b/i;
/** Bangla: ফাইল, পিডিএফ, এক্সেল, ওয়ার্ড, ডকুমেন্ট, সিএসভি, ডাউনলোড. */
const BANGLA = /(ফাইল|পিডিএফ|এক্সেল|ওয়ার্ড|ওয়ার্ড|ডকুমেন্ট|সিএসভি|ডাউনলোড|স্প্রেডশিট)/;

/** Does this message ask for a file (or a document to save)? */
export function wantsFile(message: string): boolean {
  const text = message.slice(0, 2_000);
  if (FORMATS.test(text) || BANGLA.test(text)) return true;
  return FILE_WORD.test(text) && MAKING.test(text);
}
