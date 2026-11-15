import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildMessage, isSecretFile, MAX_CONTEXT_CHARS, cap, type ContextItem } from "../src/message.ts";
import { challengeFor, createState, createVerifier, normalizeCode } from "../src/pkce.ts";
import { readEvents } from "../src/sse.ts";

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
      stream(['data: {"type":"meta","conversationId":"c1"}\n\n', 'data: {"type":"del', 'ta","text":"Hi"}\r\n\r\n', "data: not json\n\n", 'data: {"type":"done"}']),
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
    for (const p of [".env", ".env.local", ".env.production", "apps/api/.dev.vars", "C:\\keys\\server.pem", "id_rsa", "id_ed25519.pub", "credentials.json", "secrets.yaml", ".npmrc"])
      expect(isSecretFile(p), p).toBe(true);
    for (const p of ["src/env.ts", "environment.ts", ".env.example", ".env.sample", ".env.template.md", "README.md", "keyboard.ts", "app.tsx"]) expect(isSecretFile(p), p).toBe(false);
  });

  it("writes the question, then each attached piece in a fenced block saying where it's from", () => {
    const msg = buildMessage("  Why is this slow? ", [item({}), item({ kind: "file", label: "util.ts", path: "src/util.ts", text: "export {};" })]);
    expect(msg).toBe("Why is this slow?\n\nSelected code from `src/app.ts` (lines 10-12):\n```typescript\nconst a = 1;\n```\n\nFile `src/util.ts`:\n```typescript\nexport {};\n```");
  });

  it("describes a problem with where it is, and works with nothing typed", () => {
    const msg = buildMessage("", [item({ kind: "problem", problem: "Cannot find name 'x'. (line 11)", target: { uri: "u", range: [0, 0, 30, 0], original: "" } })]);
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
