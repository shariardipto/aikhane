import { describe, expect, it } from "vitest";
import { fitToContext, type ChatMessage } from "../src/index.ts";

const long = "x".repeat(400); // ~100 tokens

describe("fitToContext", () => {
  it("keeps everything when it fits", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "how are you" },
    ];
    expect(fitToContext(messages, 1000)).toEqual(messages);
  });

  it("drops the oldest turns first and keeps the system prompt and newest message", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "be nice" },
      { role: "user", content: long },
      { role: "assistant", content: long },
      { role: "user", content: long },
      { role: "assistant", content: long },
      { role: "user", content: "latest" },
    ];
    const fitted = fitToContext(messages, 250);
    expect(fitted[0]).toEqual({ role: "system", content: "be nice" });
    expect(fitted.at(-1)).toEqual({ role: "user", content: "latest" });
    expect(fitted[1]?.role).toBe("user"); // never starts with an assistant turn
    expect(fitted.length).toBeLessThan(messages.length);
  });

  it("never drops the newest message even if it alone is too big", () => {
    const fitted = fitToContext([{ role: "user", content: long }], 10);
    expect(fitted).toHaveLength(1);
  });
});
