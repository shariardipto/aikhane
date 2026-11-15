/**
 * Search chats: the query as it's matched, and the snippet shown under a result. Matching itself is a
 * case-insensitive "contains" in the database (trigram indexes), so English, Bangla and Banglish all work.
 */

/** Queries shorter than this aren't searched (too many matches to be useful). */
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;

/** The query as searched: trimmed, single spaces, at most 100 characters; null when too short. */
export function searchQuery(raw: string | null | undefined): string | null {
  const q = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_CHARS);
  return q.length >= SEARCH_MIN_CHARS ? q : null;
}

const FILE_BLOCK = /<aikhane-file name="([^"]+)">[\s\S]*?(?:<\/aikhane-file>|$)/g;

/** A message as plain text: files the AI made as "[file: name]", Markdown symbols dropped, one line. */
export function plainText(content: string): string {
  return content
    .replace(FILE_BLOCK, (_b, name: string) => `[file: ${name}]`)
    .replace(/^\s*(```|~~~)[^\n]*$/gm, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * About `width` characters of a message around the first match of `query`, with "…" where it was cut;
 * the start of the message when the match isn't in its plain text (e.g. it was inside a file).
 */
export function searchSnippet(content: string, query: string, width = 160): string {
  const text = plainText(content);
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (text.length <= width) return text;
  let start = at < 0 ? 0 : Math.max(0, at - Math.floor((width - query.length) / 3));
  if (start > 0) {
    const space = text.lastIndexOf(" ", start);
    if (space > 0 && start - space < 20) start = space + 1;
  }
  const end = Math.min(text.length, start + width);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}
