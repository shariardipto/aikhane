/**
 * How attached code is written into a message, and which files are never read. No VS Code here (tested on its own).
 */
import type { ContextChip } from "./protocol.ts";

/** Big enough for most files; the message limit is 32,000 characters in all. */
export const MAX_CONTEXT_CHARS = 24_000;

export interface ContextItem extends ContextChip {
  /** Path shown to the model, relative to the workspace. */
  path: string;
  language: string;
  text: string;
  /** Where a reply about it can be applied: the file, the range, and the text that was there. */
  target: { uri: string; range: [number, number, number, number] | null; original: string };
  /** For a problem: the error message and where it is. */
  problem?: string;
  truncated?: boolean;
}

/** .env files, keys, certificates and credentials stay on this computer (templates like .env.example are fine). */
export function isSecretFile(fsPath: string): boolean {
  const name = fsPath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return (
    (/^\.env(\..*)?$/.test(name) && !/^\.env\.(example|sample|template)(\..*)?$/.test(name)) ||
    /\.(pem|key|p12|pfx|keystore|jks|ppk)$/.test(name) ||
    /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/.test(name) ||
    /^(credentials|secrets?)(\.[a-z]+)?$/.test(name) ||
    name === ".npmrc" ||
    name === ".netrc" ||
    name === ".dev.vars"
  );
}

export function cap(text: string): { text: string; truncated: boolean } {
  return text.length > MAX_CONTEXT_CHARS ? { text: text.slice(0, MAX_CONTEXT_CHARS), truncated: true } : { text, truncated: false };
}

/** The message as sent: what was typed, then each attached piece in a fenced block with where it's from. */
export function buildMessage(text: string, items: ContextItem[]): string {
  const parts = [text.trim()];
  for (const item of items) {
    const where =
      item.kind === "file"
        ? `File \`${item.path}\``
        : item.kind === "problem"
          ? `Problem in \`${item.path}\`: ${item.problem}\nThe code around it (lines ${(item.target.range?.[0] ?? 0) + 1}–${(item.target.range?.[2] ?? 0) + 1})`
          : `Selected code from \`${item.path}\` (lines ${item.label.split(":").pop()})`;
    const note = item.truncated ? "\n(Only the first part of the file is included: it's long.)" : "";
    // A fence longer than any run of backticks in the code, so code containing ``` can't end it early.
    const longest = Math.max(2, ...[...item.text.matchAll(/`+/g)].map((m) => m[0].length));
    const fence = "`".repeat(longest + 1);
    parts.push(`${where}:${note}\n${fence}${item.language}\n${item.text}\n${fence}`);
  }
  return parts.filter(Boolean).join("\n\n");
}
