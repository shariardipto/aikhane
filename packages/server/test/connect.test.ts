import { describe, expect, it } from "vitest";
import {
  challengeFor,
  editorMayUse,
  finishEditorConnect,
  formatCode,
  isChallenge,
  isEditor,
  isEditorSession,
  startEditorConnect,
} from "../src/services/connect.ts";

/** Just enough of the database: verification rows, users and sessions, in memory. */
function fakeDb(user: Record<string, unknown> | null) {
  const verifications: Array<{ id: string; identifier: string; value: string; expiresAt: Date }> = [];
  const sessions: Array<Record<string, unknown>> = [];
  const db = {
    verification: {
      create: async ({ data }: { data: (typeof verifications)[number] }) => void verifications.push(data),
      findFirst: async ({ where }: { where: { identifier: string } }) => verifications.find((v) => v.identifier === where.identifier) ?? null,
      delete: async ({ where }: { where: { id: string } }) =>
        void verifications.splice(
          verifications.findIndex((v) => v.id === where.id),
          1,
        ),
    },
    user: { findUnique: async () => user },
    session: {
      create: async ({ data }: { data: Record<string, unknown> }) => (sessions.push(data), data),
      // The device limit: only this account's sign-ins, none expired.
      findMany: async () => sessions.map((s) => ({ ...s, createdAt: new Date(), deviceHash: null, city: null, country: null })),
      deleteMany: async () => ({ count: 0 }),
      update: async () => ({}),
    },
  };
  return { db: db as never, verifications, sessions };
}

const USER = { id: "u1", name: "Rafi", email: "rafi@example.test", isAnonymous: false, banned: false, banExpires: null, deactivatedAt: null, role: "user" };
const VERIFIER = "v".repeat(20) + "erifier-0123456789_abcdefghij";
const request = new Request("https://aikhane.test/api/connect/exchange", {
  headers: { "user-agent": "AiKhane-VSCode/0.1.0 (Windows; VS Code)", "cf-connecting-ip": "203.0.113.9" },
});

describe("connecting a code editor", () => {
  it("makes a one-time code and a link that opens the right editor", async () => {
    const { db } = fakeDb(USER);
    const r = await startEditorConnect(db, { userId: "u1", state: "s".repeat(20), challenge: await challengeFor(VERIFIER), editor: "cursor" });
    expect(r.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(r.url).toBe(`cursor://aikhane.aikhane/auth?code=${r.code}&state=${"s".repeat(20)}`);
  });

  it("swaps the code and the verifier for a Code-only sign-in, once", async () => {
    const { db, sessions } = fakeDb(USER);
    const { code } = await startEditorConnect(db, { userId: "u1", state: "s".repeat(20), challenge: await challengeFor(VERIFIER), editor: "vscode" });
    const done = await finishEditorConnect(db, { code: code.toLowerCase(), verifier: VERIFIER, request });
    expect(done).toMatchObject({ ok: true, user: { email: "rafi@example.test" } });
    expect(sessions[0]).toMatchObject({ userId: "u1", client: "vscode", ipAddress: "203.0.113.9", userAgent: "AiKhane-VSCode/0.1.0 (Windows; VS Code)" });
    expect(await finishEditorConnect(db, { code, verifier: VERIFIER, request })).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses a code without the right verifier (and burns it)", async () => {
    const { db, sessions } = fakeDb(USER);
    const { code } = await startEditorConnect(db, { userId: "u1", state: "s".repeat(20), challenge: await challengeFor(VERIFIER), editor: "vscode" });
    expect(await finishEditorConnect(db, { code, verifier: "x".repeat(43), request })).toEqual({ ok: false, reason: "invalid" });
    expect(await finishEditorConnect(db, { code, verifier: VERIFIER, request })).toEqual({ ok: false, reason: "invalid" });
    expect(sessions).toHaveLength(0);
  });

  it("refuses an expired code, and accounts that can't sign in", async () => {
    const start = new Date("2026-11-16T10:00:00Z");
    let { db } = fakeDb(USER);
    let { code } = await startEditorConnect(db, { userId: "u1", state: "s".repeat(20), challenge: await challengeFor(VERIFIER), editor: "vscode" }, start);
    expect(await finishEditorConnect(db, { code, verifier: VERIFIER, request }, new Date(start.getTime() + 11 * 60_000))).toEqual({
      ok: false,
      reason: "expired",
    });
    for (const bad of [{ ...USER, isAnonymous: true }, { ...USER, banned: true }, { ...USER, deactivatedAt: new Date() }, null]) {
      ({ db } = fakeDb(bad));
      ({ code } = await startEditorConnect(db, { userId: "u1", state: "s".repeat(20), challenge: await challengeFor(VERIFIER), editor: "vscode" }));
      expect(await finishEditorConnect(db, { code, verifier: VERIFIER, request })).toEqual({ ok: false, reason: "account" });
    }
  });

  it("lets an editor's sign-in use only the Code workspace's endpoints", () => {
    const yes: Array<[string, string]> = [
      ["GET", "/api/me"],
      ["GET", "/api/me/usage"],
      ["GET", "/api/models"],
      ["POST", "/api/chat"],
      ["GET", "/api/conversations"],
      ["GET", "/api/conversations/abc"],
      ["PATCH", "/api/conversations/abc"],
      ["DELETE", "/api/conversations/abc"],
      ["POST", "/api/attachments"],
      ["GET", "/api/attachments/abc"],
    ];
    const no: Array<[string, string]> = [
      ["PATCH", "/api/me/preferences"],
      ["DELETE", "/api/conversations"],
      ["GET", "/api/billing/options"],
      ["POST", "/api/billing/payments"],
      ["GET", "/api/devices"],
      ["DELETE", "/api/devices/abc"],
      ["POST", "/api/support/messages"],
      ["POST", "/api/connect/start"],
      ["POST", "/api/image"],
    ];
    for (const [m, p] of yes) expect(editorMayUse(m, p), `${m} ${p}`).toBe(true);
    for (const [m, p] of no) expect(editorMayUse(m, p), `${m} ${p}`).toBe(false);
  });

  it("checks what it's given", async () => {
    expect(isEditor("cursor") && isEditor("vscode") && !isEditor("javascript") && !isEditor("http")).toBe(true);
    expect(isChallenge(await challengeFor(VERIFIER))).toBe(true);
    expect(isEditorSession({ client: "vscode" }) && !isEditorSession({ client: null }) && !isEditorSession(null)).toBe(true);
    expect(formatCode("ABCD2345")).toBe("ABCD-2345");
  });
});
