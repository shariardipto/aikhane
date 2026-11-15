import { describe, expect, it } from "vitest";
import { estimateSize, looksVision, parseModelList, referenceFor } from "../src/discovery.ts";
import { buildChatRequest, imageCount, messageText, resolveEndpoint } from "../src/providers/openai-compatible.ts";
import { fitToContext } from "../src/context.ts";

describe("parseModelList", () => {
  it("reads OpenRouter's rich format: price, context, vision, tools, moderation, free", () => {
    const models = parseModelList({
      data: [
        {
          id: "google/gemma-4-31b-it:free",
          name: "Google: Gemma 4 31B (free)",
          context_length: 262144,
          architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
          pricing: { prompt: "0", completion: "0" },
          top_provider: { context_length: 262144, max_completion_tokens: 8192, is_moderated: false },
          supported_parameters: ["tools", "max_tokens"],
        },
        {
          id: "anthropic/claude-sonnet-5.5",
          name: "Anthropic: Claude Sonnet 5.5",
          architecture: { input_modalities: ["text", "image", "file"], output_modalities: ["text"] },
          pricing: { prompt: "0.000002", completion: "0.00001" },
          top_provider: { context_length: 1000000, max_completion_tokens: 128000, is_moderated: true },
        },
        // OpenRouter's "endpoints" field is unrelated to Cohere's list of supported APIs
        {
          id: "deepseek/deepseek-v4.1-flash",
          name: "DeepSeek V4.1 Flash",
          endpoints: ["/api/v1/models/deepseek/deepseek-v4.1-flash/endpoints"],
          architecture: { output_modalities: ["text"] },
        },
        { id: "google/gemini-3.1-flash-image", architecture: { output_modalities: ["image", "text"] } },
        { id: "openai/gpt-image-2", architecture: { output_modalities: ["image"] } },
      ],
    });
    expect(models.map((m) => m.upstreamId)).toEqual(["anthropic/claude-sonnet-5.5", "deepseek/deepseek-v4.1-flash", "google/gemma-4-31b-it:free"]);
    const gemma = models[2]!;
    expect(gemma).toMatchObject({
      displayName: "Google: Gemma 4 31B (free)",
      contextWindow: 262144,
      maxOutput: 8192,
      free: true,
      vision: true,
      tools: true,
      moderated: false,
    });
    const claude = models[0]!;
    expect(claude.inputPricePerM).toBeCloseTo(2);
    expect(claude.outputPricePerM).toBeCloseTo(10);
    expect(claude.free).toBe(false);
    expect(claude.moderated).toBe(true);
  });

  it("reads plain OpenAI-style lists and drops non-chat models", () => {
    const models = parseModelList({
      data: [
        { id: "moonshotai/kimi-k2.6", owned_by: "moonshotai" },
        { id: "nvidia/nv-embedqa-mistral-7b-v2" },
        { id: "meta/llama-guard-4-12b" },
        { id: "whisper-large-v3" },
        { id: "nvidia/nemotron-3.5-content-safety" },
        { id: "playai-tts" },
        { id: "llama-3.3-70b-versatile", context_window: 131072 },
      ],
    });
    expect(models.map((m) => m.upstreamId)).toEqual(["llama-3.3-70b-versatile", "moonshotai/kimi-k2.6"]);
    expect(models[0]!.contextWindow).toBe(131072);
    expect(models[1]!).toMatchObject({ ownedBy: "moonshotai", free: null, vision: null });
  });

  it("handles Mistral capabilities, Gemini's models/ prefix, Ollama, Cohere and Cloudflare shapes", () => {
    expect(
      parseModelList({
        data: [
          { id: "pixtral-large-latest", max_context_length: 131072, capabilities: { completion_chat: true, vision: true } },
          { id: "mistral-embed", capabilities: { completion_chat: false } },
        ],
      }).map((m) => [m.upstreamId, m.vision]),
    ).toEqual([["pixtral-large-latest", true]]);
    expect(parseModelList({ data: [{ id: "models/gemini-2.5-flash" }] })[0]!.upstreamId).toBe("gemini-2.5-flash");
    expect(parseModelList({ models: [{ name: "gpt-oss:120b" }] })[0]!.upstreamId).toBe("gpt-oss:120b");
    expect(
      parseModelList({
        models: [
          { name: "command-a-03-2025", endpoints: ["chat", "generate"], context_length: 256000 },
          { name: "embed-v4.0", endpoints: ["embed"] },
        ],
      }).map((m) => m.upstreamId),
    ).toEqual(["command-a-03-2025"]);
    expect(
      parseModelList({
        result: [
          {
            name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            task: { name: "Text Generation" },
            properties: [{ property_id: "context_window", value: "24000" }],
          },
          { name: "@cf/black-forest-labs/flux-1-schnell", task: { name: "Text-to-Image" } },
        ],
      }).map((m) => [m.upstreamId, m.contextWindow]),
    ).toEqual([["@cf/meta/llama-3.3-70b-instruct-fp8-fast", 24000]]);
  });
});

describe("parseModelList: providers that label model kinds", () => {
  it("keeps LLM7 chat models and drops its image, video and audio models", () => {
    const models = parseModelList({
      data: [
        {
          id: "deepseek-v4-pro",
          model_type: "chat",
          schema_endpoints: ["openai"],
          tier: "pro",
          pricing: { input: 0.5, output: 1.5 },
          modalities: { input: ["text"], output: ["text"] },
          context_window: { tokens: 1_000_000 },
        },
        {
          id: "gemma4:31b",
          model_type: "chat",
          schema_endpoints: ["openai"],
          tier: "free",
          modalities: { input: ["text", "image"], output: ["text"] },
          context_window: { tokens: 131_072 },
        },
        { id: "gpt-image-2.5", model_type: "image", schema_endpoints: ["openai"], modalities: { input: ["text", "image"], output: ["image"] } },
        { id: "kling-v3.0-pro", model_type: "video", schema_endpoints: ["openai"] },
        { id: "Voxtral-Small-24B-2507", model_type: "audio_to_text", schema_endpoints: ["audio"], modalities: { input: ["audio"], output: ["text"] } },
      ],
    });
    expect(models.map((m) => m.upstreamId)).toEqual(["deepseek-v4-pro", "gemma4:31b"]);
    expect(models[0]).toMatchObject({ free: false, contextWindow: 1_000_000, vision: false });
    expect(models[1]).toMatchObject({ free: true, contextWindow: 131_072, vision: true });
  });

  it("keeps Pollinations text models, drops media and community wrappers, and reads paid_only", () => {
    const models = parseModelList({
      data: [
        {
          id: "anthropic/claude-haiku-4.5",
          category: "text",
          community: false,
          input_modalities: ["text", "image"],
          output_modalities: ["text"],
          supported_endpoints: ["/v1/chat/completions"],
          paid_only: true,
          context_length: 200_000,
        },
        {
          id: "amazon/nova-micro-v1",
          category: "text",
          community: false,
          input_modalities: ["text"],
          output_modalities: ["text"],
          supported_endpoints: ["/v1/chat/completions"],
          paid_only: false,
        },
        { id: "bytedance/seedream-5.0-pro", category: "image", output_modalities: ["image"], supported_endpoints: ["/v1/images/generations"] },
        { id: "alibaba/wan-3.0", category: "video", output_modalities: ["video", "audio"] },
        { id: "assemblyai/universal-2", category: "audio", output_modalities: ["text"], supported_endpoints: ["/v1/audio/transcriptions"] },
        { id: "community/someone/helper", category: "text", community: true, output_modalities: ["text"], supported_endpoints: ["/v1/chat/completions"] },
      ],
    });
    expect(models.map((m) => [m.upstreamId, m.free, m.vision])).toEqual([
      ["amazon/nova-micro-v1", true, false],
      ["anthropic/claude-haiku-4.5", false, true],
    ]);
  });
});

describe("model facts", () => {
  it("estimates size from the parameter count in the name", () => {
    expect(estimateSize("openai/gpt-oss-120b")).toBe("LARGE");
    expect(estimateSize("qwen-3-235b-a22b-instruct-2507")).toBe("LARGE");
    expect(estimateSize("mistralai/mistral-large-4-1t-a52b")).toBe("FRONTIER");
    expect(estimateSize("mixtral-8x22b")).toBe("LARGE");
    expect(estimateSize("google/gemma-4-31b-it")).toBe("MEDIUM");
    expect(estimateSize("llama-3.1-8b-instant")).toBe("SMALL");
    expect(estimateSize("claude-sonnet-5.5")).toBe("UNKNOWN");
  });
  it("hints vision from well-known names", () => {
    expect(looksVision("google/gemma-4-31b-it")).toBe(true);
    expect(looksVision("llama-3.2-90b-vision-instruct")).toBe(true);
    expect(looksVision("deepseek-ai/deepseek-v4.1-flash")).toBe(false);
  });
  it("finds catalog facts by provider + id, then by plain name across providers", () => {
    const exact = referenceFor("gemini", "gemini-2.5-pro");
    expect(exact).toMatchObject({ intelligenceRank: 1, size: "FRONTIER" });
    expect(referenceFor("openrouter", "openai/gpt-oss-120b:free")?.size).toBe("LARGE"); // matched by name
    expect(referenceFor("nvidia", "some-brand-new-model-2027")).toBeNull();
  });
});

describe("endpoints and images", () => {
  it("sends no Authorization header for keyless connections", () => {
    const { init } = buildChatRequest({ baseUrl: "https://api.kilo.ai/api/gateway/v1/", apiKey: "", model: "m", supportsStreamUsage: true }, { messages: [] });
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });
  it("puts Cloudflare's account id into the URL and sends only the token", () => {
    expect(resolveEndpoint("https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1", "acc123:tok456")).toEqual({
      baseUrl: "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1",
      apiKey: "tok456",
    });
    const { url, init } = buildChatRequest(
      { baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1", apiKey: "acc123:tok456", model: "@cf/x", supportsStreamUsage: false },
      { messages: [] },
    );
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok456");
  });
  it("counts images when fitting a conversation into the context window", () => {
    const withImage = {
      role: "user" as const,
      content: [
        { type: "text" as const, text: "what is this?" },
        { type: "image_url" as const, image_url: { url: "data:image/png;base64,AAAA" } },
      ],
    };
    expect(messageText(withImage.content)).toBe("what is this?");
    expect(imageCount(withImage.content)).toBe(1);
    const history = [{ role: "user" as const, content: "x".repeat(4000) }, { role: "assistant" as const, content: "ok" }, withImage];
    expect(fitToContext(history, 1500)).toEqual([withImage]); // the old 1000-token message had to go
  });
});
