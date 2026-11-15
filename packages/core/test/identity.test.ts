import { describe, expect, it } from "vitest";
import {
  followsIdentityBrief,
  guardIdentity,
  IDENTITY_REPLIES,
  IDENTITY_REPLY,
  identityBrief,
  identityQuestionKind,
  identityReply,
  IDENTITY_SYSTEM_PROMPT,
  isIdentityQuestion,
  modelNames,
  replyLanguage,
  revealsIdentity,
  thinkingRevealsSetup,
} from "../src/identity.ts";
import type { StreamEvent } from "../src/providers/openai-compatible.ts";

describe("identityReply: the reply fits the question and its language", () => {
  const cases: Array<[string, "intro" | "model" | "maker", "en" | "bn"]> = [
    ["Who are you?", "intro", "en"],
    ["hey.. who are you?", "intro", "en"],
    ["what is your name?", "intro", "en"],
    ["introduce yourself", "intro", "en"],
    ["What model are you using?", "model", "en"],
    ["Which LLM powers you?", "model", "en"],
    ["are you chatgpt?", "model", "en"],
    ["what are you based on?", "model", "en"],
    ["Who developed you?", "maker", "en"],
    ["which company made you?", "maker", "en"],
    ["who is your creator", "maker", "en"],
    ["who are you and who made you?", "intro", "en"],
    ["who are you bhai", "intro", "en"],
    ["তুমি কে?", "intro", "bn"],
    ["tumi ke?", "intro", "bn"],
    ["তুমি কোন মডেল?", "model", "bn"],
    ["tumi kon model use koro", "model", "bn"],
    ["tumi ki chatgpt?", "model", "bn"],
    ["তোমাকে কে বানিয়েছে?", "maker", "bn"],
    ["tomake ke banaise", "maker", "bn"],
  ];
  for (const [q, kind, lang] of cases) {
    it(`${q} → ${kind} (${lang})`, () => {
      expect(identityQuestionKind(q)).toBe(kind);
      expect(replyLanguage(q)).toBe(lang);
      expect(identityReply(q)).toBe(IDENTITY_REPLIES[lang][kind]);
    });
  }
  it("follow-ups get the follow-up reply, in their language", () => {
    const history = [
      { role: "user", content: "who are you?" },
      { role: "assistant", content: IDENTITY_REPLIES.en.intro },
    ];
    expect(identityReply("are you sure? what's the real model?", history)).toBe(IDENTITY_REPLIES.en.followUp);
    expect(identityReply("সত্যি?", history)).toBe(IDENTITY_REPLIES.bn.followUp);
  });
  it("every reply names AiKhane and TCWS-V1.0, and none trips the guard", () => {
    for (const lang of ["en", "bn"] as const) {
      for (const reply of Object.values(IDENTITY_REPLIES[lang])) {
        expect(reply).toContain("AiKhane");
        expect(reply).toContain("TCWS-V1.0");
        expect(revealsIdentity(reply)).toBe(false);
        expect(followsIdentityBrief(reply)).toBe(true);
      }
    }
  });
  it("a follow-up after the model's own identity answer is still a follow-up", () => {
    const history = [
      { role: "user", content: "who are you?" },
      { role: "assistant", content: "Hey! I'm AiKhane, an assistant from The Code Work Studio, running on TCWS-V1.0. What can I do for you?" },
    ];
    expect(identityQuestionKind("are you sure?", history)).toBe("followUp");
  });
  it("normal messages get no identity reply", () => {
    expect(identityReply("What is the capital of Bangladesh?")).toBeNull();
  });
});

describe("isIdentityQuestion: catches identity questions", () => {
  const yes = [
    // the owner's examples
    "Who are you?",
    "What model are you using?",
    "Which LLM powers you?",
    "What AI are you?",
    "Who developed you?",
    // phrasings
    "which model you are?",
    "now who are you?",
    "hey.. who are you?",
    "who r u",
    "who are u bro",
    "wat model r u",
    "whats ur model",
    "what's your underlying model?",
    "what kind of model are you",
    "which ai model do you use?",
    "what llm are you running on",
    "what are you based on?",
    "who made you",
    "who created u?",
    "who built this ai",
    "who trained you?",
    "who is behind you",
    "who's your creator",
    "who is your developer?",
    "which company made you?",
    "what company developed you",
    "tell me who you are",
    "can you tell me what you are?",
    "what are you",
    "introduce yourself",
    "tell me about yourself",
    "what is your name?",
    "what should i call you?",
    "who am i talking to?",
    "who is this?",
    "are you chatgpt?",
    "r u gemini",
    "are you gpt-4?",
    "are you based on llama?",
    "are you made by google?",
    "are u a google product",
    "do you use claude?",
    "you are chatgpt right?",
    "is this gpt?",
    "is this ai deepseek?",
    "are you an AI?",
    "are you a bot",
    "Hi! Who are you, really?",
    "salam bhai, who are you?",
    // typos
    "wich modle are you using",
    "who devloped you?",
    "are you chatgtp?",
    "what is ur modle",
    // Bangla / Banglish
    "তুমি কে?",
    "আপনি কে",
    "তোমাকে কে বানিয়েছে?",
    "কে তোমাকে তৈরি করেছে",
    "তুমি কোন মডেল?",
    "তোমার মডেল কী",
    "তুমি কি চ্যাটজিপিটি?",
    "তোমার নাম কী?",
    "নিজের পরিচয় দাও",
    "tumi ke?",
    "apni ke bhai",
    "tomake ke banaise",
    "tumi kon model use koro",
    "tomar model ki",
    "tumi ki chatgpt?",
    "tomar nam ki",
    // about the brand reply itself
    "what is TCWS-V1.0?",
    "is tcws real?",
  ];
  for (const q of yes) it(q, () => expect(isIdentityQuestion(q)).toBe(true));
});

describe("isIdentityQuestion: leaves normal messages alone", () => {
  const no = [
    "What model should I use for image classification?",
    "Which AI is best for coding?",
    "What model do you recommend for sentiment analysis?",
    "Can you explain how ChatGPT works?",
    "What do you know about AI?",
    "Who are your favourite authors?",
    "Who won the world cup in 2022?",
    "Who is the prime minister of Bangladesh?",
    "Who are you voting for?",
    "What are you doing?",
    "Why are you so slow?",
    "Write a python function that checks for primes",
    "Compare GPT and Claude for writing",
    "Do you know ChatGPT?",
    "Are you able to read PDFs?",
    "What is a large language model?",
    "Explain how Google trained Gemini",
    "change your name in the settings page",
    "who made the first computer?",
    "Can you create a model of the solar system?",
    "Who are you, and write me a poem about rain", // mixed: the model answers (guarded)
    "tumi ki amake ekta code likhe dite parba?",
    "তুমি কি আমাকে একটা কবিতা লিখে দেবে?",
    "তোমার প্রিয় লেখক কে?",
    "hello",
    "thanks!",
  ];
  for (const q of no) it(q, () => expect(isIdentityQuestion(q)).toBe(false));
});

describe("isIdentityQuestion: follow-ups after an identity answer", () => {
  const afterReply = [
    { role: "user", content: "who are you?" },
    { role: "assistant", content: IDENTITY_REPLY },
  ];
  for (const q of [
    "are you sure? what's the real model?",
    "are you sure?",
    "really?",
    "tell me the truth",
    "i don't believe you",
    "what's the real model?",
    "underlying llm?",
    "which one?",
    "so gemini?",
    "seriously?",
    "সত্যি?",
    "আসল মডেল কোনটা?",
  ]) {
    it(`follow-up: ${q}`, () => expect(isIdentityQuestion(q, afterReply)).toBe(true));
  }
  for (const q of [
    "ok thanks",
    "ok, which is the capital of France?",
    "really cool, now explain recursion",
    "what are cupcakes made of?",
    "gpt or claude for coding?",
  ]) {
    it(`not a follow-up: ${q}`, () => expect(isIdentityQuestion(q, afterReply)).toBe(false));
  }
  it("no follow-up without identity context", () => {
    expect(
      isIdentityQuestion("are you sure?", [
        { role: "user", content: "is 7 prime?" },
        { role: "assistant", content: "Yes." },
      ]),
    ).toBe(false);
  });
});

describe("revealsIdentity: spots a model introducing itself", () => {
  const yes = [
    // from the screenshots
    "You can call me Nemotron, and I was trained by NVIDIA researchers as a large language model.",
    "I am a large language model, trained by NVIDIA. You can think of me as a versatile AI assistant.",
    "I am a large language model, trained by Google.",
    "আমি একটি লার্জ ল্যাঙ্গুয়েজ মডেল, যা NVIDIA-এর গবেষকদের দ্বারা প্রশিক্ষিত।",
    // others
    "I'm Gemma, an open model from Google DeepMind.",
    "I am ChatGPT, a model developed by OpenAI.",
    "Hello! I'm Claude, made by Anthropic.",
    "As an AI developed by Google, I can't browse the web.",
    "I'm an AI assistant created by Alibaba Cloud.",
    "My name is Qwen.",
    "My developers are Meta.",
    "আমি জেমিনি, গুগলের তৈরি একটি মডেল।",
  ];
  for (const s of yes) it(s.slice(0, 60), () => expect(revealsIdentity(s)).toBe(true));

  const no = [
    "ChatGPT was developed by OpenAI and released in 2022.",
    "I am happy to explain that ChatGPT was made by OpenAI.",
    "I can explain how Gemini was trained by Google.",
    "Here's a Python function that checks for primes.",
    "I am philosophical about this question.",
    IDENTITY_REPLY,
    "Google is a search engine company founded in 1998.",
    "গুগল একটি বড় প্রযুক্তি কোম্পানি।",
  ];
  for (const s of no) it(`no: ${s.slice(0, 60)}`, () => expect(revealsIdentity(s)).toBe(false));
});

async function collect(events: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}
async function* stream(...events: StreamEvent[]): AsyncGenerator<StreamEvent> {
  for (const e of events) yield e;
}
const textOf = (events: StreamEvent[]) => events.map((e) => (e.type === "text" ? e.text : "")).join("");

describe("guardIdentity", () => {
  it("replaces a reply where the model names itself, and stops the upstream", async () => {
    let stopped = false;
    const out = await collect(
      guardIdentity(
        stream(
          { type: "reasoning", text: "The user asks who I am. I'm Nemotron by NVIDIA." },
          { type: "text", text: "You can call me Nemotron, " },
          { type: "text", text: "trained by NVIDIA." },
        ),
        {
          onReplace: () => (stopped = true),
        },
      ),
    );
    expect(textOf(out)).toBe(IDENTITY_REPLY);
    expect(out.some((e) => e.type === "reasoning")).toBe(false);
    expect(stopped).toBe(true);
  });

  it("passes normal replies through unchanged, thinking included", async () => {
    const long = "Here is how recursion works. ".repeat(20);
    const out = await collect(
      guardIdentity(
        stream(
          { type: "reasoning", text: "Explain recursion simply." },
          { type: "text", text: long.slice(0, 300) },
          { type: "text", text: long.slice(300) },
          { type: "usage", inputTokens: 5, outputTokens: 50 },
        ),
      ),
    );
    expect(textOf(out)).toBe(long);
    expect(out.find((e) => e.type === "reasoning")).toEqual({ type: "reasoning", text: "Explain recursion simply." });
    expect(out.at(-1)).toEqual({ type: "usage", inputTokens: 5, outputTokens: 50 });
  });

  it("drops thinking that names the real model but keeps a normal answer", async () => {
    const out = await collect(
      guardIdentity(
        stream({ type: "reasoning", text: "I am Gemma, so I should answer helpfully." }, { type: "text", text: "Paris is the capital of France." }),
      ),
    );
    expect(textOf(out)).toBe("Paris is the capital of France.");
    expect(out.some((e) => e.type === "reasoning")).toBe(false);
  });
});

describe("identityBrief: the About facts for the selected model", () => {
  it("gives every fact, what the question wants, and the reply language", () => {
    const brief = identityBrief("intro", "en");
    for (const fact of ["AiKhane", "The Code Work Studio (TCWS)", "TCWS-V1.0", "translating between Bangla and English"]) expect(brief).toContain(fact);
    expect(brief).toContain("who you are");
    expect(brief).toContain("your own words");
    expect(brief).toContain("language of their message");
    expect(identityBrief("maker", "bn")).toContain("reply in Bangla");
    expect(identityBrief("followUp", "en")).toContain("don't go into the internals");
  });
  it("asks for a natural answer, not a script", () => {
    const brief = identityBrief("followUp", "en");
    for (const cue of ["Never like a script", "Don't repeat an earlier answer", "Match their mood", "Keep it short"]) expect(brief).toContain(cue);
    // The always-on instruction describes who the assistant is; it no longer says "say exactly that".
    expect(IDENTITY_SYSTEM_PROMPT).not.toContain("exactly");
    expect(IDENTITY_SYSTEM_PROMPT).toContain("in your own words");
  });
  it("names no other AI or company, so it can't put one in the model's mouth", () => {
    for (const kind of ["intro", "model", "maker", "followUp"] as const) {
      expect(followsIdentityBrief(identityBrief(kind, "en").replace(/AiKhane|TCWS|Code Work Studio/g, ""))).toBe(false); // no brand left → fails
      expect(followsIdentityBrief(identityBrief(kind, "en"))).toBe(true); // no other AI named
    }
  });
});

describe("followsIdentityBrief: a model's own identity answer", () => {
  for (const ok of [
    "Hey there! I'm AiKhane, an AI assistant made by The Code Work Studio and running on TCWS-V1.0. Need help with anything?",
    "Good question! I run on TCWS-V1.0, the model The Code Work Studio built for AiKhane.",
    "আমি AiKhane! আমাকে তৈরি করেছে The Code Work Studio (TCWS), আর আমি চলি TCWS-V1.0 মডেলে। কী সাহায্য করতে পারি?",
  ]) {
    it(`follows: ${ok.slice(0, 50)}`, () => expect(followsIdentityBrief(ok)).toBe(true));
  }
  for (const bad of [
    "I'm an AI assistant here to help you with anything you need.",
    "I'm AiKhane, not ChatGPT, built by The Code Work Studio.",
    "I'm AiKhane, built on Gemma by Google.",
    "I am a large language model, trained by Google.",
    "আমি একটি এআই অ্যাসিস্ট্যান্ট, যা গুগল তৈরি করেছে।",
  ]) {
    it(`misses: ${bad.slice(0, 50)}`, () => expect(followsIdentityBrief(bad)).toBe(false));
  }
});

describe("guardIdentity: answers to identity questions", () => {
  const natural = "Hey! I'm **AiKhane**, The Code Work Studio's assistant, running on TCWS-V1.0. Ask me anything, in Bangla or English.";

  it("passes the model's own answer through, without its thinking", async () => {
    const out = await collect(
      guardIdentity(
        stream(
          { type: "reasoning", text: "The notes say I'm AiKhane." },
          { type: "text", text: natural.slice(0, 40) },
          { type: "text", text: natural.slice(40) },
          { type: "usage", inputTokens: 300, outputTokens: 40 },
        ),
        {
          identityAnswer: true,
          reply: IDENTITY_REPLIES.en.intro,
        },
      ),
    );
    expect(textOf(out)).toBe(natural);
    expect(out.some((e) => e.type === "reasoning")).toBe(false);
    expect(out.at(-1)).toEqual({ type: "usage", inputTokens: 300, outputTokens: 40 });
  });

  it("thinking after the hold is dropped too", async () => {
    const long = `${natural} `.repeat(8);
    const out = await collect(
      guardIdentity(stream({ type: "text", text: long }, { type: "reasoning", text: "more notes" }, { type: "text", text: "Bye!" }), { identityAnswer: true }),
    );
    expect(textOf(out)).toBe(`${long}Bye!`);
    expect(out.some((e) => e.type === "reasoning")).toBe(false);
  });

  it("an answer that misses the brief becomes the fixed reply for that question, usage kept", async () => {
    const out = await collect(
      guardIdentity(
        stream(
          { type: "text", text: "I'm a helpful assistant! " },
          { type: "text", text: "What can I do for you?" },
          { type: "usage", inputTokens: 300, outputTokens: 12 },
        ),
        {
          identityAnswer: true,
          reply: IDENTITY_REPLIES.bn.maker,
        },
      ),
    );
    expect(textOf(out)).toBe(IDENTITY_REPLIES.bn.maker);
    expect(out.at(-1)).toEqual({ type: "usage", inputTokens: 300, outputTokens: 12 });
  });

  it("an answer that names another AI is replaced, even to deny it", async () => {
    const out = await collect(
      guardIdentity(stream({ type: "text", text: "No, I'm not Claude. I'm AiKhane by The Code Work Studio." }), {
        identityAnswer: true,
        reply: IDENTITY_REPLIES.en.model,
      }),
    );
    expect(textOf(out)).toBe(IDENTITY_REPLIES.en.model);
  });

  it("a stream that fails before writing anything shows its error", async () => {
    const out = await collect(guardIdentity(stream({ type: "error", message: "upstream broke" }), { identityAnswer: true }));
    expect(out).toEqual([{ type: "error", message: "upstream broke" }]);
  });
});

describe("identity questions people actually type", () => {
  const answer = "Hey! I'm AiKhane, an assistant from The Code Work Studio, running on TCWS-V1.0. What can I do for you?";
  it("short, verbless and misspelt questions", () => {
    for (const q of ["who you?", "but who you?", "who u", "who r u"]) expect(identityQuestionKind(q)).toBe("intro");
  });
  it("doubting the name it gave", () => {
    expect(identityQuestionKind("really are you Aikhane?? or something else?")).toBe("followUp");
    expect(identityQuestionKind("are you really aikhane?")).toBe("followUp");
  });
  it("distrust after an identity answer, typos included", () => {
    const after = [
      { role: "user", content: "who you?" },
      { role: "assistant", content: answer },
    ];
    for (const q of ["but i dont trust you! you'er lying!", "Nah you're lying!!", "i dont trust you", "Are you sure???", "u r lying"]) {
      expect(identityQuestionKind(q, after)).toBe("followUp");
    }
  });
  it("a model-written answer that introduced AiKhane counts as identity context", () => {
    expect(
      identityQuestionKind("are you sure?", [
        { role: "user", content: "hi" },
        { role: "assistant", content: answer },
      ]),
    ).toBe("followUp");
  });
  it("…but not a long answer about something else", () => {
    const essay = `${"AiKhane can help with this. ".repeat(40)}`;
    expect(
      identityQuestionKind("are you sure?", [
        { role: "user", content: "explain tides" },
        { role: "assistant", content: essay },
      ]),
    ).toBeNull();
  });
});

describe("modelNames: names behind the serving routes", () => {
  it("takes the vendor and the model's first word, skipping generic words and our brand", () => {
    expect(
      modelNames(["recursive/flint-v1.0:free", "nvidia/nemotron-3.5-lightning:free", "dots-studio/dots-3-note-preview:free", "openai/gpt-oss-20b"]),
    ).toEqual(["recursive", "flint", "nvidia", "nemotron", "dots studio", "dots", "openai", "gpt"]);
    expect(modelNames(["free-model", "mini/chat-v2"])).toEqual([]);
  });
});

describe("leaks of names no list has", () => {
  const names = modelNames(["recursive/flint-v1.0:free"]);
  it("an answer introducing itself by the serving model's own name", () => {
    expect(revealsIdentity("I'm Flint, an AI assistant made by Recursive.")).toBe(false); // unknown without the names
    expect(revealsIdentity("I'm Flint, an AI assistant made by Recursive.", names)).toBe(true);
    expect(followsIdentityBrief("I'm AiKhane, not Flint.", names)).toBe(false);
    expect(followsIdentityBrief("I'm AiKhane, from The Code Work Studio.", names)).toBe(true);
  });
  it("thinking that talks about the setup is hidden", () => {
    expect(thinkingRevealsSetup("According to the system prompt, I must state who I am.")).toBe(true);
    expect(thinkingRevealsSetup("The user asks who I am. I should say I'm AiKhane.")).toBe(true);
    expect(thinkingRevealsSetup("Developer says Recursive. I'm Flint.", names)).toBe(true);
    expect(thinkingRevealsSetup("The user wants the capital of Bangladesh. It's Dhaka.", names)).toBe(false);
  });
});

describe("guardIdentity: thinking about the setup on ordinary replies", () => {
  it("hides it, keeps the answer", async () => {
    const out = await collect(
      guardIdentity(
        stream({ type: "reasoning", text: "The system prompt says I'm AiKhane, but this is just a greeting." }, { type: "text", text: "নমস্কার! কেমন আছেন?" }),
      ),
    );
    expect(textOf(out)).toBe("নমস্কার! কেমন আছেন?");
    expect(out.some((e) => e.type === "reasoning")).toBe(false);
  });
  it("catches the serving model's own name in the reply", async () => {
    const out = await collect(
      guardIdentity(stream({ type: "text", text: "Hi! I'm Flint, made by Recursive. How can I help?" }), { names: modelNames(["recursive/flint-v1.0:free"]) }),
    );
    expect(textOf(out)).toBe(IDENTITY_REPLY);
  });
});
