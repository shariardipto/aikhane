import { describe, expect, it } from "vitest";
import {
  checkImagePrompt,
  checkSearchServers,
  cleanServerKey,
  saveToolsSettings,
  DEFAULT_TOOLS,
  dhakaDay,
  generateImage,
  getToolsSettings,
  imageMime,
  parseGuard,
  searchBrief,
  searchQuery,
  toolLimit,
  webSearch,
  isAdultSite,
  runWebSearch,
  searchSourceIds,
  searxngSearch,
  wikipediaSearch,
  type ToolsSettings,
  type ToolsState,
} from "../src/services/tools.ts";
import type { PrismaClient } from "@repo/db";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** A fetch that records the call and answers with `response`. */
function fakeFetch(response: () => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return response();
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const image: ToolsSettings["image"] = { enabled: true, accountId: "acc123", model: "@cf/black-forest-labs/flux-1-schnell" };

describe("daily allowance", () => {
  it("days run midnight to midnight in Dhaka (UTC+6)", () => {
    const { start, end } = dhakaDay(new Date("2026-11-12T17:30:00Z")); // 23:30 in Dhaka
    expect(start.toISOString()).toBe("2026-11-11T18:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-12T18:00:00.000Z");
    expect(dhakaDay(new Date("2026-11-12T18:00:00Z")).start.toISOString()).toBe("2026-11-12T18:00:00.000Z"); // just past midnight
  });
  it("plans get their own numbers, unknown plans the free ones, guests none", () => {
    expect(toolLimit(DEFAULT_TOOLS, "pro", false, "image")).toBe(25);
    expect(toolLimit(DEFAULT_TOOLS, "custom-plan", false, "search")).toBe(DEFAULT_TOOLS.limits.free!.search);
    expect(toolLimit(DEFAULT_TOOLS, "pro", true, "image")).toBe(0);
  });
});

describe("safety check (Llama Guard)", () => {
  it("reads both answer forms", () => {
    expect(parseGuard({ result: { response: { safe: false, categories: ["S4"] } } })).toEqual({ safe: false, categories: ["S4"] });
    expect(parseGuard({ result: { response: "safe" } })).toEqual({ safe: true, categories: [] });
    expect(parseGuard({ result: { response: "unsafe\nS1,S10" } })).toEqual({ safe: false, categories: ["S1", "S10"] });
    expect(() => parseGuard({ result: {} })).toThrow();
  });
  it("calls the guard model on the image account, asking for JSON", async () => {
    const f = fakeFetch(() => Response.json({ result: { response: { safe: true, categories: [] } }, success: true }));
    expect(await checkImagePrompt(image, "tok", "a cat", f.fn)).toEqual({ safe: true, categories: [] });
    expect(f.calls[0]!.url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/run/@cf/meta/llama-guard-3-8b");
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(f.calls[0]!.init.body)).response_format).toEqual({ type: "json_object" });
  });
});

describe("generateImage", () => {
  it("FLUX: base64 JPEG inside JSON", async () => {
    const f = fakeFetch(() => Response.json({ result: { image: b64(JPEG) }, success: true }));
    const out = await generateImage(image, "tok", "a red apple", f.fn);
    expect(out.mime).toBe("image/jpeg");
    expect(out.bytes).toEqual(JPEG);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ prompt: "a red apple", steps: 4 });
  });
  it("Phoenix: the picture itself, asked for in JSON with its size and steps", async () => {
    const f = fakeFetch(() => new Response(JPEG, { headers: { "content-type": "image/jpeg" } }));
    const out = await generateImage({ ...image, model: "@cf/leonardo/phoenix-1.0" }, "tok", "x", f.fn);
    expect(out.mime).toBe("image/jpeg");
    expect(f.calls[0]!.url.endsWith("/accounts/acc123/ai/run/@cf/leonardo/phoenix-1.0")).toBe(true);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ prompt: "x", width: 1024, height: 1024, num_steps: 25 });
  });
  it("FLUX.2: form fields (fetch sets the multipart type), base64 picture back", async () => {
    const f = fakeFetch(() => Response.json({ result: { image: b64(PNG) }, success: true }));
    const out = await generateImage({ ...image, model: "@cf/black-forest-labs/flux-2-dev" }, "tok", "a cat", f.fn);
    expect(out.mime).toBe("image/png");
    const body = f.calls[0]!.init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(Object.fromEntries(body.entries())).toEqual({ prompt: "a cat", width: "1024", height: "1024", steps: "20" });
    expect((f.calls[0]!.init.headers as Record<string, string>)["content-type"]).toBeUndefined();
  });
  it("the admin's Test makes a small picture; a retired model falls back to FLUX.1 schnell", async () => {
    const f = fakeFetch(() => Response.json({ result: { image: b64(PNG) } }));
    await generateImage({ ...image, model: "@cf/leonardo/lucid-origin" }, "tok", "x", f.fn, { size: 512, steps: 4 });
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ prompt: "x", width: 512, height: 512, steps: 4 });
    await generateImage({ ...image, model: "@cf/bytedance/stable-diffusion-xl-lightning" }, "tok", "x", f.fn);
    expect(f.calls[1]!.url.endsWith("/@cf/black-forest-labs/flux-1-schnell")).toBe(true);
    expect(JSON.parse(String(f.calls[1]!.init.body))).toEqual({ prompt: "x", steps: 4 });
  });
  it("errors carry Cloudflare's message", async () => {
    const f = fakeFetch(() => Response.json({ errors: [{ message: "Authentication error" }], success: false }, { status: 401 }));
    await expect(generateImage(image, "bad", "x", f.fn)).rejects.toThrow(/401: Authentication error/);
  });
  it("refuses a reply that isn't a picture", async () => {
    const f = fakeFetch(() => Response.json({ result: { image: btoa("not an image") } }));
    await expect(generateImage(image, "tok", "x", f.fn)).rejects.toThrow(/wasn't a picture/);
    expect(imageMime(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe("web search", () => {
  it("sends the key as a bearer token and keeps results with web addresses", async () => {
    const f = fakeFetch(() =>
      Response.json({
        results: [
          { title: "Dhaka weather", url: "https://example.com/w", content: "Sunny,\n 31°C", published_date: "2026-11-12" },
          { title: "No link", url: "javascript:alert(1)", content: "x" },
        ],
      }),
    );
    const out = await webSearch({ enabled: true, maxResults: 5 }, "tvly-key", "dhaka weather", f.fn);
    expect(out).toEqual([{ title: "Dhaka weather", url: "https://example.com/w", content: "Sunny, 31°C", published: "2026-11-12" }]);
    expect(f.calls[0]!.url).toBe("https://api.tavily.com/search");
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tvly-key");
    expect(JSON.parse(String(f.calls[0]!.init.body))).toMatchObject({ query: "dhaka weather", max_results: 5, search_depth: "basic" });
  });
  it("a short follow-up is searched with the question before it", () => {
    expect(searchQuery("and tomorrow?", "weather in Dhaka today")).toBe("weather in Dhaka today and tomorrow?");
    expect(searchQuery("what is the population of Bangladesh in 2026", "anything")).toBe("what is the population of Bangladesh in 2026");
  });
  it("the brief numbers the pages and asks for inline citations", () => {
    const brief = searchBrief(
      [
        { title: "A", url: "https://a.example", content: "aaa" },
        { title: "B", url: "https://b.example", content: "bbb" },
      ],
      new Date("2026-11-12T10:00:00Z"),
    );
    expect(brief).toContain("[1] A\nhttps://a.example\naaa");
    expect(brief).toContain("[2] B");
    expect(brief).toContain("2026-11-12");
    expect(brief).toContain("cite it inline by its number");
  });
});

describe("search server keys", () => {
  it("a pasted .env line or quotes leave just the key", () => {
    const key = "d45bcdbf0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
    expect(cleanServerKey(`SEARCH_KEY=${key}`)).toBe(key);
    expect(cleanServerKey(`  search_key = "${key}" `)).toBe(key);
    expect(cleanServerKey(`'${key}'`)).toBe(key);
    expect(cleanServerKey(key)).toBe(key);
    expect(cleanServerKey("")).toBe("");
  });
});

describe("adult sites never reach users", () => {
  it("catches known sites and unmistakable words in the address", () => {
    for (const url of [
      "https://xhamster.com/videos/x",
      "https://www.pornhub.com/",
      "https://de.xhamster2.com/",
      "https://sex.com/a",
      "https://www.xvideos.com/",
      "https://onlyfans.com/u",
    ]) {
      expect(isAdultSite(url)).toBe(true);
    }
  });
  it("leaves ordinary sites alone", () => {
    for (const url of [
      "https://www.essex.ac.uk/",
      "https://middlesex.gov.uk/",
      "https://en.wikipedia.org/wiki/Dhaka",
      "https://www.prothomalo.com/",
      "https://sussex.edu/",
    ]) {
      expect(isAdultSite(url)).toBe(false);
    }
  });
});

describe("SearXNG", () => {
  it("asks for JSON with strict SafeSearch, sends the headers, drops adult and non-web results", async () => {
    const f = fakeFetch(() =>
      Response.json({
        results: [
          { title: "Dhaka - Wikipedia", url: "https://en.wikipedia.org/wiki/Dhaka", content: "Dhaka is the capital.", publishedDate: null },
          { title: "spam", url: "https://xhamster.com/x", content: "x" },
          { title: "odd", url: "ftp://files.example/x", content: "x" },
        ],
        unresponsive_engines: [],
      }),
    );
    const out = await searxngSearch("https://search.example/", { "X-AiKhane-Key": "k" }, "capital of Bangladesh", 5, 5000, f.fn);
    expect(out).toEqual([{ title: "Dhaka - Wikipedia", url: "https://en.wikipedia.org/wiki/Dhaka", content: "Dhaka is the capital.", published: undefined }]);
    const url = new URL(f.calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://search.example/search");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ q: "capital of Bangladesh", format: "json", safesearch: "2" });
    expect((f.calls[0]!.init.headers as Record<string, string>)["X-AiKhane-Key"]).toBe("k");
  });
  it("no results because engines refused counts as a failure; a refused request is explained", async () => {
    const blocked = fakeFetch(() =>
      Response.json({
        results: [],
        unresponsive_engines: [
          ["google", "CAPTCHA"],
          ["duckduckgo", "CAPTCHA"],
        ],
      }),
    );
    await expect(searxngSearch("https://s.example", {}, "x", 5, 5000, blocked.fn)).rejects.toThrow(/2 search engines didn.t answer/);
    const refused = fakeFetch(() => new Response("<html>", { status: 403 }));
    await expect(searxngSearch("https://s.example", {}, "x", 5, 5000, refused.fn)).rejects.toThrow(/403/);
  });
});

describe("Wikipedia", () => {
  it("Bangla questions go to Bangla Wikipedia; articles come in search order", async () => {
    const f = fakeFetch(() =>
      Response.json({
        query: {
          pages: [
            { title: "পদ্মা সেতু", fullurl: "https://bn.wikipedia.org/wiki/x", extract: "বিবরণ", index: 2 },
            { title: "ঢাকা", fullurl: "https://bn.wikipedia.org/wiki/y", extract: "রাজধানী", index: 1 },
          ],
        },
      }),
    );
    const out = await wikipediaSearch("ঢাকা কোথায়", 5, undefined, f.fn);
    expect(out.map((r) => r.title)).toEqual(["ঢাকা", "পদ্মা সেতু"]);
    expect(f.calls[0]!.url.startsWith("https://bn.wikipedia.org/w/api.php?")).toBe(true);
    expect((f.calls[0]!.init.headers as Record<string, string>)["user-agent"]).toMatch(/AiKhane/);
  });
});

describe("runWebSearch: your server, then the Hugging Face backup, then Wikipedia", () => {
  const state = (over: Partial<ToolsState["settings"]["search"]> = {}): ToolsState => ({
    settings: {
      ...DEFAULT_TOOLS,
      search: { ...DEFAULT_TOOLS.search, enabled: true, primaryUrl: "https://main.example", spaceUrl: "https://me-search.hf.space", ...over },
    },
    hasCloudflareToken: false,
    hasTavilyKey: false,
    hasPrimaryKey: true,
    hasSpaceKey: true,
  });
  const keys = { cloudflareToken: null, tavilyKey: null, primaryKey: "k", spaceKey: "ks" };
  /** An in-memory stand-in for the settings table (health records). */
  const fakePrisma = () => {
    const rows = new Map<string, unknown>();
    const prisma = {
      setting: {
        findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
        upsert: async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => void rows.set(where.key, create.value),
      },
    };
    return { prisma: prisma as unknown as PrismaClient, rows };
  };
  const answer = (url: string) => Response.json({ results: [{ title: url, url: `https://${new URL(url).hostname}/page`, content: "c" }] });
  const encryptionKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

  it("uses the order set up", () => {
    expect(searchSourceIds(state())).toEqual(["primary", "space", "wikipedia"]);
    expect(searchSourceIds(state({ wikipedia: false, spaceUrl: "" }))).toEqual(["primary"]);
    expect(searchSourceIds(state({ primaryUrl: "" }))).toEqual(["space", "wikipedia"]);
  });
  it("falls over to the Hugging Face backup with its own key, rests the dead server for 2 minutes, records health", async () => {
    const { prisma, rows } = fakePrisma();
    const sent: Array<[string, string | undefined]> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent.push([new URL(url).hostname, (init.headers as Record<string, string>)["X-AiKhane-Key"]]);
      if (url.startsWith("https://main.example")) throw new TypeError("connection refused");
      return answer(url);
    }) as unknown as typeof fetch;
    const now = new Date("2026-11-12T10:00:00Z");
    const first = await runWebSearch(prisma, state(), keys, "q", { now, fetch: fetchFn });
    expect(first.source).toBe("space");
    expect(first.failures.map((x) => x.source)).toEqual(["primary"]);
    expect(sent).toEqual([
      ["main.example", "k"],
      ["me-search.hf.space", "ks"],
    ]);
    const health = rows.get("tools.searchHealth") as Record<string, { ok: boolean; failingSince: string }>;
    expect(health.primary!.ok).toBe(false);
    expect(health.primary!.failingSince).toBe(now.toISOString());
    expect(health.space!.ok).toBe(true);

    sent.length = 0;
    const again = await runWebSearch(prisma, state(), keys, "q", { now: new Date(now.getTime() + 60_000), fetch: fetchFn });
    expect(again.source).toBe("space");
    expect(sent.map(([host]) => host)).toEqual(["me-search.hf.space"]); // the main server rests

    sent.length = 0;
    await runWebSearch(prisma, state(), keys, "q", { now: new Date(now.getTime() + 3 * 60_000), fetch: fetchFn });
    expect(sent[0]![0]).toBe("main.example"); // tried again after 2 minutes
  });
  it("the 5-minute check asks every server at once, each with its own key", async () => {
    const { prisma, rows } = fakePrisma();
    const key = encryptionKey();
    await saveToolsSettings(prisma, key, state().settings, { primaryKey: "k", spaceKey: "ks" });
    const sent: Array<[string, string | undefined]> = [];
    let inFlight = 0;
    let most = 0;
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent.push([url, (init.headers as Record<string, string>)["X-AiKhane-Key"]]);
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return url.includes("hf.space") ? new Response("down", { status: 503 }) : new Response("OK");
    }) as unknown as typeof fetch;
    const out = await checkSearchServers(prisma, key, new Date("2026-11-12T14:00:00Z"), fetchFn);
    expect(out).toEqual({ primary: "ok", space: "health check: 503" });
    expect(most).toBe(2);
    expect(sent.sort()).toEqual([
      ["https://main.example/healthz", "k"],
      ["https://me-search.hf.space/healthz", "ks"],
    ]);
    const health = rows.get("tools.searchHealth") as Record<string, { ok: boolean }>;
    expect([health.primary!.ok, health.space!.ok]).toEqual([true, false]);
  });
  it("a removed source (the old Render backup) leaves nothing behind", async () => {
    const { prisma, rows } = fakePrisma();
    rows.set("tools", { settings: { search: { ...DEFAULT_TOOLS.search, backupUrl: "https://old.onrender.com" } }, secrets: { backupKey: "encrypted" } });
    const loaded = await getToolsSettings(prisma);
    expect("backupUrl" in loaded.settings.search).toBe(false);
    await saveToolsSettings(prisma, encryptionKey(), loaded.settings, { primaryKey: "k" });
    const saved = rows.get("tools") as { settings: { search: object }; secrets: object };
    expect(Object.keys(saved.secrets)).toEqual(["primaryKey"]);
    expect("backupUrl" in saved.settings.search).toBe(false);
  });
  it("Wikipedia when every server fails; nothing at all is a clean empty answer", async () => {
    const { prisma } = fakePrisma();
    const wiki = (async (url: string) =>
      url.includes("wikipedia.org")
        ? Response.json({ query: { pages: [{ title: "Dhaka", fullurl: "https://en.wikipedia.org/wiki/Dhaka", extract: "Capital.", index: 1 }] } })
        : new Response("down", { status: 502 })) as unknown as typeof fetch;
    const out = await runWebSearch(prisma, state(), keys, "Dhaka", { now: new Date("2026-11-12T11:00:00Z"), fetch: wiki });
    expect(out.source).toBe("wikipedia");
    const none = await runWebSearch(prisma, state({ wikipedia: false }), keys, "Dhaka", {
      now: new Date("2026-11-12T12:00:00Z"),
      fetch: (async () => new Response("down", { status: 502 })) as unknown as typeof fetch,
    });
    expect(none.source).toBeNull();
    expect(none.results).toEqual([]);
  });
});
