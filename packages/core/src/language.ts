/**
 * Bangla and Banglish: which language a message is in, the style the reply should follow, the two-step
 * prompts (a thinker works out the answer in English, a Bangla model writes it), and a check for broken
 * Bangla (some models can't write it: other scripts, half-formed letters). Pure functions, no I/O.
 */

/** "bn": Bangla script. "banglish": Bangla written in English letters. */
export type ChatLanguage = "en" | "bn" | "banglish";

const BANGLA_LETTER = /[ঀ-৿]/g;
const LATIN_LETTER = /[A-Za-z]/g;

/**
 * Everyday Bangla words as people type them in English letters. Words that are also ordinary English
 * words ("take", "den", "chan", "tar", "mon") are left out, so English messages don't look like Banglish.
 */
const BANGLISH = new Set(
  (
    "ami amar amake amra amader amr tumi tomar tomake tomra tomader tmr tui tor toke apni apnar apnake apnara apnader " +
    "ora oder tara tader tini ke ki kii keno kno kemon kmn kothay kothai kobe kokhon koto koyta kon konta kar kake kivabe kibhabe kemne " +
    "ache achi acho achen ase asi aso asen achhe nai nei hobe hbe hoy hoi hoyeche hoise hoilo holo hocche hoche hosse hoite hote hoye " +
    "kori koro koren korbo korba korben korte korsi korchi korechi korlam korsilam korbe kore korle " +
    "bolo bolen bolbo bolte bollam bolchi bolse bolche boli jani jano janen janina jante janbo janao janan " +
    "dekho dekhi dekhen dekhte dekhbo dekhao dite dibo diben diye deo daw dao nite nibo niye nao khabo khai khete khawa " +
    "jabo jaite jete ashbo aschi ashen asbo ashe aste valo bhalo kharap sundor onek ekta ekto ektu kichu kisu shob sob sobai " +
    "shudhu sudhu kintu tai tahole tahle jodi karon jonno jnno theke moto ekhon ekhane okhane ekhn aj ajke kal kalke porshu " +
    "bhai vai bhaiya apu dada didi accha achha acha thik thikache lagbe lage laglo parbo pari paro paren parina chai chao chaile " +
    "dorkar shuru shesh bujhi bujhlam bujhte bujhao bujhaw likho lekho likhte porbo porte pora shikhte shikhbo shikhi kaj kaaj " +
    "kotha manush desh taka poisa khub beshi kom abar arekta aro ekhono kokhono shathe sathe songe kache upor niche bhitore baire " +
    "gelo gechi gese eseche esho ashun bosho thako thaki rakho rakhbo mone bhalobasha valobasa dhonnobad dhonyobad shuvo subho"
  ).split(/\s+/),
);

/** Asked for a language outright: "bangla te bolo", "বাংলায় লেখো", "in Bengali", "banglish e bolo", "in English". */
const ASK_BANGLISH =
  /\bbanglish(?:\s*(?:e|a|y|ey|te))?\s+(?:bolo|bol|bolen|lekho|likho|dao|den|uttor|answer|reply)\b|\b(?:answer|reply|write|talk|speak|respond)\s+(?:in|with)\s+banglish\b/i;
const ASK_BANGLA =
  /বাংলায়|বাংলাতে|\b(?:in|into)\s+(?:bangla|bengali|bangali)\b|\bbangla(?:\s*(?:y|te|tei|e|ey|i|ye))?\s+(?:bolo|bol|bolen|lekho|likho|dao|den|uttor|bujhao|answer|reply|koro)\b/i;
const ASK_ENGLISH = /ইংরেজিতে|ইংলিশে|\bin english\b|\benglish(?:\s*(?:e|a|y|ey|te))?\s+(?:bolo|bol|bolen|lekho|likho|dao|den|uttor)\b/i;

/**
 * The language a reply should be in. Bangla letters mean Bangla; enough Banglish words mean Banglish;
 * an outright ask wins. A short message with no language of its own ("ok", "thanks", "?") follows the
 * conversation's recent messages (newest last in `earlier`).
 */
export function detectLanguage(text: string, earlier: string[] = []): ChatLanguage {
  const own = languageOf(text);
  if (own) return own;
  for (const prev of earlier.slice(-3).reverse()) {
    const l = languageOf(prev);
    if (l) return l;
  }
  return "en";
}

/** The message's own language, or null when it's too short to tell. */
function languageOf(text: string): ChatLanguage | null {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  if (ASK_BANGLISH.test(plain)) return "banglish";
  if (ASK_ENGLISH.test(plain)) return "en";
  if (ASK_BANGLA.test(plain)) return "bn";
  const bn = plain.match(BANGLA_LETTER)?.length ?? 0;
  const latin = plain.match(LATIN_LETTER)?.length ?? 0;
  if (bn >= 2 && bn >= latin * 0.25) return "bn";
  const words = plain.toLowerCase().match(/[a-z]+/g) ?? [];
  const hits = words.filter((w) => BANGLISH.has(w)).length;
  if (hits >= 2 && hits / words.length >= 0.12) return "banglish";
  if (hits >= 1 && words.length <= 3) return "banglish";
  if (words.length >= 4 || bn + latin >= 25) return "en";
  return null;
}

// ── Broken text ──

/**
 * Scripts that never belong in a Bangla / Banglish reply: Cyrillic, Devanagari (except "।" and "॥", the
 * full stops Bangla shares with it) and other Indic scripts, Thai, Japanese, Chinese, Korean, "�".
 */
const OTHER_SCRIPT = /[Ѐ-ӿऀ-ॣ०-ॿ਀-ൿ฀-๿぀-ヿ㐀-鿿가-힯�]/;
/** Latin letters with accents (ô, é, ạ…): Bangladeshi text doesn't use them. */
const ACCENTED_LATIN = /[À-ÖØ-öø-ɏḀ-ỿ]/;
/** Two vowel signs / hasanta in a row (e + aa is a legal way to write ো). */
const STACKED_SIGNS = /(?!ো)[া-্][া-্]/;
/** A vowel sign with no letter before it. */
const LONE_SIGN = /(?:^|[\s.,!?;:()"'])[া-ৌ]/;
/** English letters inside a Bangla word ("বানanaা"). */
const LATIN_INSIDE = /[ঀ-৿][A-Za-z]+[ঀ-৿]/;

/**
 * True when a Bangla / Banglish reply looks broken: words from other scripts, accented letters, or
 * half-formed Bangla letters. Code blocks and inline code are skipped (they can hold anything).
 */
export function looksBroken(text: string, language: ChatLanguage): boolean {
  if (language === "en") return false;
  const prose = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  if (OTHER_SCRIPT.test(prose) || ACCENTED_LATIN.test(prose)) return true;
  if (language === "bn") return STACKED_SIGNS.test(prose) || LONE_SIGN.test(prose) || LATIN_INSIDE.test(prose);
  return false;
}

// ── What the models are told ──

/** Added to the instructions when the reply should be in Bangla or Banglish. */
export const BANGLA_STYLE: Record<Exclude<ChatLanguage, "en">, string> = {
  bn:
    "The user is writing in Bangla. Reply in natural, everyday Bangla as people in Bangladesh write it: standard চলিত ভাষা, " +
    "warm and clear, not word-for-word translation and not stiff textbook language. Keep the English words Bangladeshis " +
    "normally use (app, file, code, internet, mobile…), write code, commands, links and names exactly as they are, and use " +
    "correct Bangla spelling. Write only Bangla and those English words, never letters or words from any other language.",
  banglish:
    "The user is writing Bangla in English letters (Banglish). Reply the same way: everyday Bangladeshi Bangla written in " +
    'English letters, the way people text each other (for example "ami thik achi, tumi kemon acho?"). Keep English words ' +
    "where people normally use them. Don't switch to Bangla script or to full English unless they ask, and never use words " +
    "from any other language.",
};

const LANGUAGE_NAME = { bn: "Bangla", banglish: "Banglish (Bangla in English letters)" } as const;

/** Two-step, step 1: the thinker works out the answer in English. */
export function draftInstructions(language: Exclude<ChatLanguage, "en">): string {
  return (
    `Note for this step: the user wrote in ${LANGUAGE_NAME[language]}. Work out the best possible answer to their latest ` +
    `message, but write it in clear, plain English: a writer will then put it into natural ${LANGUAGE_NAME[language]} for them. ` +
    "Keep code, commands, numbers, names, links and [n] source numbers exactly as they should appear in the final answer. " +
    "Don't mention this note or that the answer will be rewritten."
  );
}

/** Two-step, step 2: the Bangla model writes the final reply from the draft. */
export function writerInstructions(language: Exclude<ChatLanguage, "en">): string {
  return (
    `You are writing the final reply to the user's message in natural, everyday Bangladeshi ${LANGUAGE_NAME[language]}. ` +
    "Their message and a draft answer are given below. Rewrite the draft for them: keep its meaning, every fact and its " +
    "structure (headings, lists, tables, emphasis); keep code blocks, commands, numbers, names, links and [n] source numbers " +
    "exactly as they are; don't add or leave out information. Reply with the final answer only, and never mention the draft, " +
    "a translation or these instructions.\n\n" +
    BANGLA_STYLE[language]
  );
}

/** Two-step, step 2: what the writer gets as the user's turn. */
export function writerInput(question: string, draft: string): string {
  return `The user's message:\n${question}\n\nDraft answer:\n${draft}`;
}
