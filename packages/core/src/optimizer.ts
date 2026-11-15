/**
 * The token saver: trims what a chat request re-sends, with no AI call. It works on the finished message
 * list (system, earlier messages, this message), so it fits every workspace, effort, plan and provider.
 *
 *   1. Tidy: line endings, zero-width spaces, whitespace-only lines and runs of blank lines. Never inside
 *      fenced code, never a line's indentation or its own spaces, never Bangla joiners (ZWJ / ZWNJ).
 *   2. Files the AI made: older versions of a file (an <aikhane-file> block) in earlier replies become one
 *      line; the newest version of each file keeps its contents, so "change the table in it" still works.
 *   3. Earlier attachments: their text shares a budget (newest first). A file this message names by name
 *      keeps its full text.
 *   4. History budget: the newest earlier messages always stay whole; older ones are added while they fit,
 *      the first that doesn't is shortened, and the rest drop off. A summary of the older part, when there
 *      is one, goes at the end of the instructions.
 *
 * It returns the estimated tokens before and after (characters ÷ 4, the same estimate the limits use), so
 * savings are measured, not assumed. It never returns more tokens than it was given.
 */
import { messageTokens } from "./context.ts";
import type { ChatMessage, ContentPart } from "./providers/openai-compatible.ts";

export type OptimizerMode = "OFF" | "MEASURE" | "ON";

export interface OptimizeOptions {
  /** Tokens for earlier messages (the instructions and this message aren't counted). */
  historyBudget: number;
  /** Tokens for the text of files attached to earlier messages. */
  fileBudget: number;
  /** The newest earlier messages that always stay whole. */
  keepRecent?: number;
  /** A summary of the conversation's older part, added when older messages drop off. */
  summary?: string | null;
}

export interface OptimizeResult {
  messages: ChatMessage[];
  /** Estimated input tokens before and after. */
  before: number;
  after: number;
  /** Earlier messages left out (the oldest ones). */
  dropped: number;
  /** Whether the summary was added. */
  summarized: boolean;
}

const KEEP_RECENT = 4;
/** A message that doesn't fit is shortened when at least this many tokens are left for it. */
const MIN_SHORTENED = 300;
/** A question brought along with its kept reply is shortened to about this many tokens. */
const QUESTION_TOKENS = 250;
const FENCE = /^\s*(```|~~~)/;
const FILE_BLOCK = /<aikhane-file name="([^"]+)">[\s\S]*?(?:<\/aikhane-file>|$)/g;
const ATTACHED = /\[Attached file: (.+?) \((.*?)\)\]\n([\s\S]*?)\n\[End of \1\](\n\[Only the first [^\]]*\])?/g;

const cost = (m: ChatMessage) => messageTokens(m) + 4;
const total = (list: readonly ChatMessage[]) => list.reduce((n, m) => n + cost(m), 0);

/** A message's text, changed by `fn` (only the text parts of a message with images). */
function mapText(m: ChatMessage, fn: (text: string) => string): ChatMessage {
  if (typeof m.content === "string") return { ...m, content: fn(m.content) };
  return { ...m, content: m.content.map((p): ContentPart => (p.type === "text" ? { ...p, text: fn(p.text) } : p)) };
}

const textOf = (m: ChatMessage) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n"));

/**
 * Removes formatting that only costs tokens: \r\n → \n, zero-width spaces and byte-order marks, spaces on
 * otherwise empty lines, more than one empty line in a row, empty lines at the start and spaces at the end.
 * Fenced code is left exactly as it is, and so is every line's indentation and wording.
 */
export function tidy(text: string): string {
  const out: string[] = [];
  let inFence = false;
  let blanks = 0;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (inFence) {
      out.push(raw);
      if (FENCE.test(raw)) inFence = false;
      continue;
    }
    const line = raw.replace(/[​﻿]/g, "");
    if (FENCE.test(line)) {
      inFence = true;
      blanks = 0;
      out.push(line);
      continue;
    }
    if (line.trim() === "") {
      if (++blanks === 1) out.push("");
      continue;
    }
    blanks = 0;
    out.push(line);
  }
  return out.join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
}

/** Earlier versions of files the AI made become one line; the newest version of each keeps its contents. */
function collapseOldFiles(history: ChatMessage[]): ChatMessage[] {
  const newest = new Map<string, number>(); // file name → index of the last reply that has it
  history.forEach((m, i) => {
    if (m.role !== "assistant") return;
    for (const match of textOf(m).matchAll(FILE_BLOCK)) newest.set(match[1]!, i);
  });
  if (!newest.size) return history;
  return history.map((m, i) =>
    m.role !== "assistant"
      ? m
      : mapText(m, (text) =>
          text.replace(FILE_BLOCK, (block, name: string) => (newest.get(name) === i ? block : `[file: ${name} (an earlier version, left out)]`)),
        ),
  );
}

/** "Report 2.pdf" is named in "fix the table in report 2" and in "report 2.pdf". */
const named = (name: string, message: string) => {
  const m = message.toLowerCase();
  const full = name.toLowerCase();
  const stem = full.replace(/\.[a-z0-9]+$/, "");
  return m.includes(full) || (stem.length >= 3 && m.includes(stem));
};

/** Earlier attachments' text shares `budget` tokens, newest first; files this message names keep theirs. */
function capEarlierFiles(history: ChatMessage[], budget: number, current: string): ChatMessage[] {
  let left = budget * 4; // characters
  const out = [...history];
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i]!.role !== "user") continue;
    out[i] = mapText(out[i]!, (text) =>
      text.replace(ATTACHED, (block, name: string, label: string, body: string) => {
        if (named(name, current)) return block;
        if (body.length <= left) {
          left -= body.length;
          return block;
        }
        if (left >= 800) {
          const shown = left;
          left = 0;
          return `[Attached file: ${name} (${label})]\n${body.slice(0, shown)}\n[End of ${name}]\n[Only the first ${shown.toLocaleString("en-US")} of ${body.length.toLocaleString("en-US")} characters of ${name} are included.]`;
        }
        return `[The user attached ${name} (${label}) earlier in the conversation.]`;
      }),
    );
  }
  return out;
}

/** The first part of a long earlier message that fits in `tokens`. */
function shorten(m: ChatMessage, tokens: number): ChatMessage | null {
  if (typeof m.content !== "string") return null; // messages with images are kept whole or left out
  const chars = Math.max(0, tokens * 4 - 80);
  return { ...m, content: `${m.content.slice(0, chars)}\n[…the rest of this earlier message is left out]` };
}

/** Trims a chat request; see the file comment. `messages` is system + earlier messages + this message. */
export function optimizeMessages(messages: readonly ChatMessage[], options: OptimizeOptions): OptimizeResult {
  const before = total(messages);
  const system = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system").map((m) => mapText(m, tidy));
  const current = rest.pop();
  if (!current) return { messages: [...messages], before, after: before, dropped: 0, summarized: false };

  let history = collapseOldFiles(rest);
  history = capEarlierFiles(history, options.fileBudget, textOf(current));

  // Newest first: the last few always stay; older ones while they fit; the first that doesn't is shortened.
  const keep = options.keepRecent ?? KEEP_RECENT;
  const kept: ChatMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    const c = cost(m);
    if (kept.length < keep || used + c <= options.historyBudget) {
      kept.unshift(m);
      used += c;
      continue;
    }
    const left = options.historyBudget - used;
    const short = left >= MIN_SHORTENED ? shorten(m, left) : null;
    if (short) kept.unshift(short);
    break;
  }
  // A reply kept without its question: bring the question too (shortened if long), so the pair stays together.
  const start = history.length - kept.length;
  if (kept[0]?.role === "assistant" && start > 0) {
    const question = history[start - 1]!;
    const short = cost(question) <= QUESTION_TOKENS ? question : shorten(question, QUESTION_TOKENS);
    if (short) kept.unshift(short);
  }
  // Providers want the conversation to start with the user.
  while (kept[0]?.role === "assistant") kept.shift();
  const dropped = history.length - kept.length;

  const summary = dropped > 0 && options.summary?.trim() ? options.summary.trim() : null;
  const note = summary ? `Earlier in this conversation (older messages aren't shown; this is a summary of them): ${summary}` : null;
  const instructions = note
    ? system.length
      ? [{ ...system[0]!, content: `${textOf(system[0]!)}\n\n${note}` }, ...system.slice(1)]
      : [{ role: "system" as const, content: note }]
    : system;

  const result = [...instructions, ...kept, current];
  const after = total(result);
  // Never send more than the original.
  if (after > before) return { messages: [...messages], before, after: before, dropped: 0, summarized: false };
  return { messages: result, before, after, dropped, summarized: Boolean(note) };
}

/** Instructions for writing the running summary of a long chat (one short call, after a reply). */
export const SUMMARY_PROMPT =
  "You keep a running summary of a chat between a user and AiKhane, used when older messages no longer fit. In at most 120 words, keep what matters later: facts, names, numbers, decisions, the user's goals and preferences, and anything still to do. Start from the previous summary when there is one. Write plain sentences in the conversation's language. No greeting, no commentary, nothing that wasn't said.";

/** What the summary call reads: the previous summary and the messages to add (files as names). */
export function summaryInput(previous: string | null, turns: ReadonlyArray<{ role: "user" | "assistant"; content: string }>): string {
  const lines = turns.map((t) => {
    const text = tidy(t.content.replace(FILE_BLOCK, (_b, name: string) => `[file: ${name}]`));
    return `${t.role === "user" ? "User" : "AiKhane"}: ${text.length > 2_000 ? `${text.slice(0, 2_000)}…` : text}`;
  });
  return `${previous ? `Previous summary: ${previous}\n\n` : ""}Messages to add:\n${lines.join("\n\n")}`;
}
