import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../src/providers/openai-compatible.ts";
import { optimizeMessages, SUMMARY_PROMPT, summaryInput, tidy } from "../src/optimizer.ts";

const sys: ChatMessage = { role: "system", content: "You are AiKhane." };
const u = (content: string): ChatMessage => ({ role: "user", content });
const a = (content: string): ChatMessage => ({ role: "assistant", content });
const BIG = { historyBudget: 1_000_000, fileBudget: 1_000_000 };

describe("tidy", () => {
  it("removes only formatting that costs tokens", () => {
    expect(tidy("\n\nHello\r\n\r\n\r\n\r\nWorld   \n  \n\n")).toBe("Hello\n\nWorld");
    expect(tidy("a​b﻿")).toBe("ab");
  });

  it("never changes fenced code, indentation, a line's own spaces or Bangla joiners", () => {
    const code = "```python\ndef f():\n\n\n\n    return 1   \n```";
    expect(tidy(code)).toBe(code);
    expect(tidy("    indented first line\n  second")).toBe("    indented first line\n  second");
    expect(tidy("keep  two  spaces\n> quoted   text")).toBe("keep  two  spaces\n> quoted   text");
    const bangla = "র‍্যাব আর ক‌ষ"; // ZWJ and ZWNJ shape Bangla letters
    expect(tidy(bangla)).toBe(bangla);
  });
});

describe("optimizeMessages", () => {
  it("leaves a short chat alone (only tidied) and never adds tokens", () => {
    const msgs = [sys, u("hi"), a("Hello!"), u("what's 2+2?")];
    const r = optimizeMessages(msgs, BIG);
    expect(r.messages).toEqual(msgs);
    expect(r.dropped).toBe(0);
    expect(r.after).toBeLessThanOrEqual(r.before);
  });

  it("keeps the newest messages whole and drops the oldest beyond the budget, starting with the user", () => {
    const long = "x".repeat(4_000); // ~1,000 tokens each
    const msgs = [sys, u(`1 ${long}`), a(`2 ${long}`), u(`3 ${long}`), a(`4 ${long}`), u(`5 ${long}`), a(`6 ${long}`), u("now")];
    const r = optimizeMessages(msgs, { historyBudget: 2_500, fileBudget: 1_000, keepRecent: 2 });
    const rest = r.messages.filter((m) => m.role !== "system");
    expect(rest.at(-1)).toEqual(u("now"));
    expect(rest[0]!.role).toBe("user");
    expect(String(rest.at(-2)!.content).startsWith("6 ")).toBe(true);
    expect(String(rest.at(-3)!.content).startsWith("5 ")).toBe(true);
    expect(r.dropped).toBeGreaterThan(0);
    expect(r.after).toBeLessThan(r.before);
  });

  it("shortens the first message that doesn't fit instead of dropping it whole", () => {
    const msgs = [sys, u("q1"), a("a".repeat(8_000)), u("q2"), a("short answer"), u("now")];
    const r = optimizeMessages(msgs, { historyBudget: 1_200, fileBudget: 1_000, keepRecent: 2 });
    const shortened = r.messages.find((m) => String(m.content).includes("left out]"));
    expect(shortened?.role).toBe("assistant");
  });

  it("adds the summary only when older messages dropped off", () => {
    const long = "y".repeat(4_000);
    const msgs = [sys, u(long), a(long), u(long), a(long), u("now")];
    const trimmed = optimizeMessages(msgs, { historyBudget: 500, fileBudget: 500, keepRecent: 0, summary: "They planned a trip to Sylhet." });
    expect(trimmed.summarized).toBe(true);
    expect(String(trimmed.messages[0]!.content)).toContain("They planned a trip to Sylhet.");
    const whole = optimizeMessages([sys, u("hi"), a("hello"), u("now")], { ...BIG, summary: "unused" });
    expect(whole.summarized).toBe(false);
    expect(whole.messages[0]).toEqual(sys);
  });

  it("collapses earlier versions of a generated file and keeps the newest", () => {
    const v1 = '<aikhane-file name="plan.md">version one text</aikhane-file>';
    const v2 = '<aikhane-file name="plan.md">version two text</aikhane-file>';
    const r = optimizeMessages([sys, u("make plan"), a(`Here: ${v1}`), u("change it"), a(`Updated: ${v2}`), u("thanks")], BIG);
    const texts = r.messages.map((m) => String(m.content)).join("\n");
    expect(texts).not.toContain("version one text");
    expect(texts).toContain("[file: plan.md (an earlier version, left out)]");
    expect(texts).toContain("version two text");
  });

  it("caps earlier attachments' text, but keeps a file this message names", () => {
    const att = (name: string, body: string) => `[Attached file: ${name} (PDF, 2 pages)]\n${body}\n[End of ${name}]\n\nWhat's in it?`;
    const msgs = [
      sys,
      u(att("notes.pdf", "n".repeat(20_000))),
      a("It's notes."),
      u(att("cv.pdf", "c".repeat(20_000))),
      a("It's a CV."),
      u("summarise the notes again"),
    ];
    const r = optimizeMessages(msgs, { historyBudget: 1_000_000, fileBudget: 1_000 });
    const all = r.messages.map((m) => String(m.content)).join("\n");
    expect(all).toContain("n".repeat(20_000)); // named: kept whole
    expect(all).not.toContain("c".repeat(20_000)); // not named: capped
    expect(all).toMatch(/cv\.pdf/);
  });

  it("keeps images and the current message untouched", () => {
    const withImage: ChatMessage = {
      role: "user",
      content: [
        { type: "text", text: "what is this?\n\n\n\n" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AA" } },
      ],
    };
    const r = optimizeMessages([sys, withImage], BIG);
    const last = r.messages.at(-1)!;
    expect(Array.isArray(last.content) && last.content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AA" } });
  });
});

describe("summary call", () => {
  it("reads the previous summary and the new messages, files as names", () => {
    const text = summaryInput("They study physics.", [
      { role: "user", content: "make notes" },
      { role: "assistant", content: 'Sure <aikhane-file name="notes.md"># Long notes…</aikhane-file>' },
    ]);
    expect(text).toContain("Previous summary: They study physics.");
    expect(text).toContain("AiKhane: Sure [file: notes.md]");
    expect(text).not.toContain("Long notes");
    expect(SUMMARY_PROMPT).toMatch(/at most 120 words/);
  });
});
