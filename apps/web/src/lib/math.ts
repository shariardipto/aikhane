/**
 * Math in replies. Models write it several ways: \( … \) and \[ … \], $…$ and $$…$$. The chat renders
 * $$…$$ only (with KaTeX), so a "$5 and $10" price is never mistaken for math. This turns the other forms
 * into $$…$$, outside code. A single-dollar span counts as math only when it looks like it: no space just
 * inside the dollars, not starting with a digit, and a math sign in it (\ ^ _ { } =), or a single letter.
 */

/** Text outside code: fenced blocks and inline code spans are left exactly as written. */
function outsideCode(text: string, fn: (prose: string) => string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let prose: string[] = [];
  const flush = () => {
    if (prose.length) out.push(inlineOutsideCode(prose.join("\n"), fn));
    prose = [];
  };
  for (const line of text.split("\n")) {
    const marker = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else if (marker) {
      flush();
      fence = marker;
      out.push(line);
    } else prose.push(line);
  }
  flush();
  return out.join("\n");
}

function inlineOutsideCode(text: string, fn: (prose: string) => string): string {
  return text
    .split(/(`+[^`]*?`+)/)
    .map((part, i) => (i % 2 === 1 ? part : fn(part)))
    .join("");
}

const MATHY = /[\\^_{}=]/;

/** Converts \( \), \[ \] and math-looking $…$ to $$…$$ (outside code). */
export function normalizeMath(text: string): string {
  if (!/[\\$]/.test(text)) return text;
  return outsideCode(text, (prose) =>
    prose
      .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `\n$$\n${body.trim()}\n$$\n`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$$${body.trim()}$$`)
      .replace(/(^|[^$\\])\$(?!\$)([^\s$](?:[^$\n]{0,198}[^\s$])?)\$(?![$\d])/g, (m, before: string, body: string) =>
        !/^\d/.test(body) && (MATHY.test(body) || /^[a-zA-Z]$/.test(body)) ? `${before}$$${body}$$` : m,
      ),
  );
}

/** Whether a (normalised) reply has math to render. */
export const hasMath = (text: string) => text.includes("$$");
