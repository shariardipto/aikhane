import { describe, expect, it } from "vitest";
import { findKeys, guessPlatform, looksLikeApiKey, stripJsonc } from "./key-import.ts";

const GROQ = "gsk_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4";
const GEMINI = "AIza" + "SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";
const OPENROUTER = "sk-or-v1-" + "0123456789abcdef0123456789abcdef";
const PLAIN = "a1b2c3d4e5f6a7b8c9d0e1f2";

describe("findKeys", () => {
  it("reads .env with export, quotes and comments", () => {
    const env = [
      "# my keys",
      `export GROQ_API_KEY="${GROQ}" # main account`,
      `GEMINI_KEY_2='${GEMINI}'`,
      `OPENROUTER_API_KEY=${OPENROUTER}`,
      "DEBUG=true",
      "PORT=3000",
      "BASE_URL=https://example.com/v1",
    ].join("\n");
    expect(findKeys(env, ".env").map((k) => [k.platform, k.name])).toEqual([
      ["groq", "GROQ_API_KEY"],
      ["gemini", "GEMINI_KEY_2"],
      ["openrouter", "OPENROUTER_API_KEY"],
    ]);
  });

  it("recognises a provider from the key format even without a name", () => {
    const keys = findKeys(`${GROQ}\n${GEMINI}\n${PLAIN}\n`, "keys.txt");
    expect(keys.map((k) => k.platform)).toEqual(["groq", "gemini", null]);
  });

  it("reads JSONC with comments, trailing commas, nested objects and arrays", () => {
    const jsonc = `{
      // free accounts
      "groq": ["${GROQ}", "${GROQ.replace("a1", "z9")}"],
      "providers": { "mistral": { "apiKey": "${PLAIN}" } }, /* paid below */
      "url": "https://not-a-key.example.com/v1",
    }`;
    const keys = findKeys(jsonc, "keys.jsonc");
    expect(keys.map((k) => k.platform)).toEqual(["groq", "groq", "mistral"]);
    expect(stripJsonc('{"a":"http://x//y", /* c */ "b":1,}')).toBe('{"a":"http://x//y",  "b":1}');
  });

  it("reads JSON records with platform + key", () => {
    const json = JSON.stringify({ keys: [{ platform: "cerebras", key: PLAIN, label: "acct 1" }] });
    expect(findKeys(json, "export.json")).toEqual([{ key: PLAIN, platform: "cerebras", name: "acct 1", source: "export.json" }]);
  });

  it("reads CSV with and without a header", () => {
    expect(findKeys(`platform,key,label\nmistral,${PLAIN},work\n`, "k.csv")[0]).toMatchObject({ platform: "mistral", name: "work" });
    expect(findKeys(`groq,${GROQ}\n`, "k.csv")[0]).toMatchObject({ platform: "groq", key: GROQ });
  });

  it("reads keys from markdown bullets and code blocks", () => {
    const md = ["# Keys", "- `GROQ_API_KEY=" + GROQ + "`", "```", "NVIDIA_API_KEY=nvapi-" + "x".repeat(4) + "Ab12Cd34Ef56Gh78Ij90", "```"].join("\n");
    expect(findKeys(md, "notes.md").map((k) => k.platform)).toEqual(["groq", "nvidia"]);
  });

  it("matches your own providers by name and removes duplicates", () => {
    const keys = findKeys(`MOCK_API_KEY=${PLAIN}\nOTHER=${PLAIN}`, ".env", ["mock"]);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.platform).toBe("mock");
  });
});

describe("helpers", () => {
  it("rejects placeholders and non-keys", () => {
    for (const v of ["your-api-key-here", "xxxxxxxxxxxxxxxxxxxx", "https://api.groq.com/openai/v1", "true", "123456789012345678", "short1"]) {
      expect(looksLikeApiKey(v)).toBe(false);
    }
    expect(looksLikeApiKey(PLAIN)).toBe(true);
  });

  it("prefers the key format over the variable name", () => {
    expect(guessPlatform("GEMINI_KEY", GROQ)).toBe("groq");
  });
});
