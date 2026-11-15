import { describe, expect, it } from "vitest";
import { BANGLA_STYLE, detectLanguage, draftInstructions, looksBroken, writerInput, writerInstructions } from "../src/language.ts";

describe("detectLanguage", () => {
  it("Bangla script, also with the English words people mix in", () => {
    expect(detectLanguage("ইন্টারনেট কীভাবে কাজ করে?")).toBe("bn");
    expect(detectLanguage("আমার React app এ login কাজ করছে না, কেন?")).toBe("bn");
  });
  it("Banglish", () => {
    expect(detectLanguage("ami kal theke gym shuru korte chai, ekta routine bolo")).toBe("banglish");
    expect(detectLanguage("tumi ke?")).toBe("banglish");
    expect(detectLanguage("kemon acho")).toBe("banglish");
  });
  it("English stays English, even with a Bangla-looking name in it", () => {
    expect(detectLanguage("How does the internet work?")).toBe("en");
    expect(detectLanguage("Ami is my friend and she lives in Dhaka")).toBe("en");
    expect(detectLanguage("Please take the den key and give it to Dao")).toBe("en");
  });
  it("an outright ask wins", () => {
    expect(detectLanguage("explain recursion, bangla te bolo")).toBe("bn");
    expect(detectLanguage("Explain recursion in Bengali")).toBe("bn");
    expect(detectLanguage("এটা ইংরেজিতে বলো")).toBe("en");
    expect(detectLanguage("photosynthesis ki? banglish e bolo")).toBe("banglish");
  });
  it("short follow-ups keep the conversation's language", () => {
    expect(detectLanguage("ok", ["ইন্টারনেট কীভাবে কাজ করে?"])).toBe("bn");
    expect(detectLanguage("thanks!", ["ami kal theke gym shuru korte chai"])).toBe("banglish");
    expect(detectLanguage("?", ["How does it work?"])).toBe("en");
    expect(detectLanguage("hi")).toBe("en");
  });
  it("code and links don't count", () => {
    expect(detectLanguage("```\nami tumi kemon\n```\nWhat does this code print?")).toBe("en");
  });
});

describe("looksBroken", () => {
  it("catches what free models produced (from real replies)", () => {
    expect(looksBroken("তাই dôibar আমার ব্যাকরণ, বানান বা অভিব্যক্তি unnatural লাগতে পারে।", "bn")).toBe(true);
    expect(looksBroken("কিন্তু তুমি যেসব cụ্শ語句 বা শব্দে problema দালে", "bn")).toBe(true);
    expect(looksBroken("আমার মূল কাজ লেখা বান্ানা, কোডিং সহায়তা।", "bn")).toBe(true);
    expect(looksBroken("এটা খুব ভালোআইডিয়া नमस्ते", "bn")).toBe(true);
  });
  it("leaves good Bangla alone, English words and code included", () => {
    expect(looksBroken("হ্যাঁ, আমি AiKhane। আমি লেখা, কোডিং আর অনুবাদে সাহায্য করতে পারি।", "bn")).toBe(false);
    expect(looksBroken("React app এ login ঠিক করতে নিচের কোডটা দেখো:\n```js\nconst 名前 = 1;\n```", "bn")).toBe(false);
    expect(looksBroken("ami thik achi, tumi kemon acho?", "banglish")).toBe(false);
    expect(looksBroken("anything 語句", "en")).toBe(false);
  });
  it("Banglish: other scripts and accented letters are broken", () => {
    expect(looksBroken("ami thik achi, tumi kemon acho? 語句", "banglish")).toBe(true);
    expect(looksBroken("tumi dôibar bolo", "banglish")).toBe(true);
  });
});

describe("prompts", () => {
  it("the style rule, the draft note and the writer's instructions name the right language", () => {
    expect(BANGLA_STYLE.bn).toMatch(/Bangladesh/);
    expect(BANGLA_STYLE.banglish).toMatch(/English letters/);
    expect(draftInstructions("bn")).toMatch(/plain English/);
    expect(writerInstructions("banglish")).toMatch(/Banglish/);
    expect(writerInstructions("bn")).toContain(BANGLA_STYLE.bn);
    expect(writerInput("প্রশ্ন", "draft")).toBe("The user's message:\nপ্রশ্ন\n\nDraft answer:\ndraft");
  });
});
