import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildMessage, isSecretFile, MAX_CONTEXT_CHARS, cap, type ContextItem } from "../src/message.ts";
import { challengeFor, createState, createVerifier, normalizeCode } from "../src/pkce.ts";
import { readEvents } from "../src/sse.ts";
import { countdown, noticeTitle, resetLine, usageNotice } from "../src/usage-notice.ts";

describe("signing in (PKCE)", () => {
  it("makes a verifier and state the server accepts, and the challenge the server checks", () => {
    const verifier = createVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/); // the server's isVerifier
    expect(createState()).toMatch(/^[A-Za-z0-9_-]{16,128}$/); // isState
    const challenge = challengeFor(verifier);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/); // isChallenge
    // The server computes base64url(SHA-256(verifier)) too.
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("reads the code however it's typed", () => {
    expect(normalizeCode("abcd2345")).toBe("ABCD-2345");
    expect(normalizeCode(" AbCd-2345 ")).toBe("ABCD-2345");
    expect(normalizeCode("ABCD 2345")).toBe("ABCD-2345");
    expect(normalizeCode("ABC-234")).toBeNull();
    expect(normalizeCode("")).toBeNull();
  });
});

describe("reading the streamed reply", () => {
  const stream = (chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    });

  it("gets every event, even when lines arrive in pieces", async () => {
    const events: unknown[] = [];
    await readEvents(
      stream([
        'data: {"type":"meta","conversationId":"c1"}\n\n',
        'data: {"type":"del',
        'ta","text":"Hi"}\r\n\r\n',
        "data: not json\n\n",
        'data: {"type":"done"}',
      ]),
      (e) => events.push(e),
    );
    expect(events).toEqual([{ type: "meta", conversationId: "c1" }, { type: "delta", text: "Hi" }, { type: "done" }]);
  });
});

describe("what's sent with a message", () => {
  const item = (over: Partial<ContextItem>): ContextItem => ({
    id: "1",
    kind: "selection",
    label: "app.ts:10-12",
    path: "src/app.ts",
    language: "typescript",
    text: "const a = 1;",
    target: { uri: "file:///src/app.ts", range: [9, 0, 11, 5], original: "const a = 1;" },
    ...over,
  });

  it("never reads secret files", () => {
    for (const p of [
      ".env",
      ".env.local",
      ".env.production",
      "apps/api/.dev.vars",
      "C:\\keys\\server.pem",
      "id_rsa",
      "id_ed25519.pub",
      "credentials.json",
      "secrets.yaml",
      ".npmrc",
    ])
      expect(isSecretFile(p), p).toBe(true);
    for (const p of ["src/env.ts", "environment.ts", ".env.example", ".env.sample", ".env.template.md", "README.md", "keyboard.ts", "app.tsx"])
      expect(isSecretFile(p), p).toBe(false);
  });

  it("writes the question, then each attached piece in a fenced block saying where it's from", () => {
    const msg = buildMessage("  Why is this slow? ", [item({}), item({ kind: "file", label: "util.ts", path: "src/util.ts", text: "export {};" })]);
    expect(msg).toBe(
      "Why is this slow?\n\nSelected code from `src/app.ts` (lines 10-12):\n```typescript\nconst a = 1;\n```\n\nFile `src/util.ts`:\n```typescript\nexport {};\n```",
    );
  });

  it("describes a problem with where it is, and works with nothing typed", () => {
    const msg = buildMessage("", [
      item({ kind: "problem", problem: "Cannot find name 'x'. (line 11)", target: { uri: "u", range: [0, 0, 30, 0], original: "" } }),
    ]);
    expect(msg.startsWith("Problem in `src/app.ts`: Cannot find name 'x'. (line 11)\nThe code around it (lines 1–31):")).toBe(true);
  });

  it("uses a longer fence when the code itself has ``` in it", () => {
    const msg = buildMessage("", [item({ language: "md", text: "```js\nx\n```" })]);
    expect(msg).toContain("````md\n```js\nx\n```\n````");
  });

  it("caps very long files and says so", () => {
    const { text, truncated } = cap("x".repeat(MAX_CONTEXT_CHARS + 10));
    expect(text.length).toBe(MAX_CONTEXT_CHARS);
    expect(truncated).toBe(true);
    expect(buildMessage("", [item({ kind: "file", truncated: true })])).toContain("Only the first part of the file is included");
  });
});

describe("the usage notice", () => {
  const win = (kind: "FIVE_HOUR" | "WEEKLY", percentUsed: number, resetsAt: string | null = null) => ({ kind, percentUsed, resetsAt });

  it("stays hidden until 10% or less is left", () => {
    expect(usageNotice([win("FIVE_HOUR", 89), win("WEEKLY", 40)])).toBeNull();
    expect(usageNotice([])).toBeNull();
    const n = usageNotice([win("FIVE_HOUR", 90), win("WEEKLY", 40)]);
    expect(n && noticeTitle(n)).toBe("10% of your 5-hour limit left");
  });

  it("talks about the limit closest to running out, or the used-up one that frees up last", () => {
    expect(usageNotice([win("FIVE_HOUR", 92), win("WEEKLY", 96)])).toMatchObject({ kind: "WEEKLY", left: 4, reached: false });
    expect(usageNotice([win("FIVE_HOUR", 100, "2026-11-16T10:00:00Z"), win("WEEKLY", 97)])).toMatchObject({ kind: "FIVE_HOUR", reached: true });
    const both = usageNotice([win("FIVE_HOUR", 100, "2026-11-16T10:00:00Z"), win("WEEKLY", 100, "2026-11-20T00:00:00Z")]);
    expect(both && noticeTitle(both)).toBe("You've reached your weekly limit");
    // Almost used up still says 1% left, not 0%.
    expect(usageNotice([win("WEEKLY", 99.7)])).toMatchObject({ left: 1, reached: false });
  });

  it("counts down to the reset", () => {
    expect(countdown(2 * 86400e3 + 4 * 3600e3 + 59e3)).toBe("2d 4h");
    expect(countdown(84 * 60e3 + 30e3)).toBe("1h 24m");
    expect(countdown(24 * 60e3 + 5e3)).toBe("24m 05s");
    expect(countdown(41_200)).toBe("42s");
    const now = Date.parse("2026-11-16T09:00:00Z");
    const n = usageNotice([win("FIVE_HOUR", 95, "2026-11-16T10:30:00Z")])!;
    expect(resetLine(n, now)).toMatch(/^Resets in 1h 30m · /);
    expect(resetLine(n, Date.parse("2026-11-16T10:30:00Z"))).toBe("Resetting…");
    expect(resetLine({ ...n, resetsAt: null }, now)).toBe("");
  });
});
