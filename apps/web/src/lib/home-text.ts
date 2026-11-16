/**
 * Copy for the public site (home page header/footer, shared by the legal pages).
 * Kept apart from the app dictionary because it is long-form marketing text.
 * Rule from the owner: never name AI models or how the platform works behind the scenes.
 */
import type { Lang } from "./i18n.tsx";

interface Item {
  title: string;
  body: string;
}

const en = {
  nav: { features: "Features", plans: "Plans", faq: "FAQ", signIn: "Sign in", start: "Start chatting", openChat: "Open chat" },
  hero: {
    kicker: "AI assistant · Made for Bangladesh",
    soft: "Every AI,",
    italic: "right here.",
    body: "AiKhane helps you write, learn, code and plan, in Bangla or English. Start free in your browser. No payment, no sign-up needed.",
    primary: "Start chatting free",
    secondary: "See plans",
    trust: ["Free to start", "No card needed", "Pay with local MFS or Bank"],
  },
  demo: {
    you: "You",
    question: "How did Bangladesh win independence in 1971? Explain in simple Bangla.",
  },
  features: {
    kicker: "What you can do",
    soft: "One assistant,",
    italic: "for everyday work.",
    items: [
      { title: "Write", body: "Emails, CVs, applications, posts and stories, drafted in seconds in the tone you want." },
      { title: "Learn", body: "Clear explanations of any topic, with examples. Helpful for classes, exams and assignments." },
      { title: "Code", body: "Write, explain and fix code step by step, from your first program to real projects." },
      { title: "Plan", body: "Trips, budgets, study routines and business ideas, organised into clear next steps." },
      { title: "Translate", body: "Move between Bangla and English naturally, keeping the meaning, not just the words." },
      { title: "Summarise", body: "Paste long notes, articles or reports and get the key points in seconds." },
    ] as Item[],
  },
  local: {
    kicker: "Made for Bangladesh",
    soft: "Built around",
    italic: "how you live and pay.",
    items: [
      { title: "Bangla and English", body: "Ask in Bangla, English or a mix of both. The whole app works in both languages." },
      { title: "Pay the local way", body: "bKash, Nagad, Rocket, bank transfer or Bangla QR, with prices in taka. No international card needed." },
      { title: "No auto-renewal", body: "Plans are 30-day passes. Nothing renews or charges you by itself." },
      { title: "Works anywhere", body: "Use it on your phone or computer, right in the browser. Nothing to install." },
    ] as Item[],
  },
  steps: {
    kicker: "How it works",
    soft: "Three steps,",
    italic: "no paperwork.",
    items: [
      { title: "Just start", body: "Open AiKhane and type your question. You don't need an account to try it." },
      { title: "Sign up free", body: "Create a free account to save your chats and get more messages every day." },
      { title: "Upgrade when you need more", body: "Choose a plan for bigger limits and more features. Pay with what you already use." },
    ] as Item[],
  },
  plans: {
    kicker: "Plans",
    soft: "Start free,",
    italic: "upgrade any time.",
    freeName: "Free",
    freePoints: ["Daily messages with fair limits", "Your chat history, saved", "Bangla and English"],
    perDays: "/ {n} days",
    usageVsFree: "{n}× the usage of Free",
    resetsEvery: "Fresh allowance every 5 hours",
    coding: "Code effort for harder programming tasks",
    compare: "Compare plans",
  },
  trust: {
    kicker: "Privacy",
    soft: "Your chats",
    italic: "stay yours.",
    items: [
      { title: "Private to you", body: "Your conversations are tied to your account. Delete any chat whenever you like." },
      { title: "Never sold", body: "No ads, and we never sell your personal information." },
      { title: "Protected", body: "Encrypted connections, protected passwords and bot protection keep your account safe." },
    ] as Item[],
    link: "Read the privacy policy",
  },
  faq: {
    kicker: "FAQ",
    soft: "Questions,",
    italic: "answered.",
    items: [
      { title: "Is AiKhane free?", body: "Yes. You can chat for free every day within fair limits. Paid plans raise the limits and add more features." },
      {
        title: "Do I need an account?",
        body: "No. You can start chatting right away as a guest. Guest chats aren't saved and disappear when you reload. Create a free account to keep your chats and get more messages.",
      },
      {
        title: "How do I pay?",
        body: "Pick a plan, send the amount by bKash, Nagad, Rocket, bank transfer or Bangla QR, then enter your transaction ID. We check payments by hand, usually within 1 to 6 hours, and your plan starts as soon as yours is confirmed.",
      },
      { title: "Does my plan renew by itself?", body: "No. Every plan is a 30-day pass. When it ends, you're back on the free plan until you buy again." },
      { title: "Can AiKhane make mistakes?", body: "Yes. AI can be wrong, so check important information, especially about health, law or money." },
      { title: "Is my data safe?", body: "Your conversations stay with your account and we never sell your data. The privacy policy explains the details." },
      { title: "Does it understand Bangla?", body: "Yes. Ask in Bangla, English or a mix of both." },
    ] as Item[],
  },
  feedback: {
    kicker: "Feedback",
    soft: "Tell us what",
    italic: "you think.",
    body: "Ideas, things you like, problems: we read every message, and they shape what we build next.",
    button: "Send feedback",
    bug: "Something not working in a chat? Press the flag under any reply.",
  },
  cta: { soft: "Ready when", italic: "you are.", body: "No sign-up. Just ask.", button: "Start chatting" },
  footer: {
    tagline: "Every AI, right here.",
    product: "Product",
    legal: "Legal",
    contact: "Contact",
    start: "Start chatting",
    plans: "Plans",
    signIn: "Sign in",
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    refund: "Refund Policy",
    whatsapp: "Message us on WhatsApp",
    rights: "© {year} AiKhane. All rights reserved",
  },
};

export type HomeText = typeof en;

const bn: HomeText = {
  nav: { features: "ফিচার", plans: "প্ল্যান", faq: "প্রশ্নোত্তর", signIn: "সাইন ইন", start: "চ্যাট শুরু করো", openChat: "চ্যাটে যাও" },
  hero: {
    kicker: "এআই অ্যাসিস্ট্যান্ট · বাংলাদেশের জন্য",
    soft: "সব AI,",
    italic: "এইখানে।",
    body: "লেখা, পড়াশোনা, কোডিং আর পরিকল্পনায় সাহায্য করে AiKhane, বাংলায় বা ইংরেজিতে। ব্রাউজারেই ফ্রিতে শুরু করো। পেমেন্ট বা সাইন আপ লাগবে না।",
    primary: "ফ্রিতে চ্যাট শুরু করো",
    secondary: "প্ল্যান দেখো",
    trust: ["শুরু করা ফ্রি", "পেমেন্ট লাগবে না", "মোবাইল ব্যাংকিং বা ব্যাংকে পেমেন্ট"],
  },
  demo: {
    you: "তুমি",
    question: "১৯৭১ সালে বাংলাদেশ কীভাবে স্বাধীন হলো? সহজ ভাষায় বুঝিয়ে বলো।",
  },
  features: {
    kicker: "যা যা করতে পারো",
    soft: "একটাই অ্যাসিস্ট্যান্ট,",
    italic: "প্রতিদিনের সব কাজে।",
    items: [
      { title: "লেখা", body: "ইমেইল, সিভি, আবেদনপত্র, পোস্ট আর গল্প, তোমার পছন্দের ভঙ্গিতে, কয়েক সেকেন্ডে।" },
      { title: "শেখা", body: "যেকোনো বিষয়ের সহজ ব্যাখ্যা, উদাহরণসহ। ক্লাস, পরীক্ষা আর অ্যাসাইনমেন্টে কাজে লাগবে।" },
      { title: "কোড", body: "ধাপে ধাপে কোড লেখা, বোঝা আর ভুল ঠিক করা, প্রথম প্রোগ্রাম থেকে আসল প্রজেক্ট পর্যন্ত।" },
      { title: "পরিকল্পনা", body: "ভ্রমণ, বাজেট, পড়ার রুটিন আর ব্যবসার আইডিয়া, গুছিয়ে পরের ধাপসহ।" },
      { title: "অনুবাদ", body: "বাংলা আর ইংরেজির মধ্যে স্বাভাবিক অনুবাদ, শুধু শব্দ নয়, অর্থ ঠিক রেখে।" },
      { title: "সারাংশ", body: "লম্বা নোট, আর্টিকেল বা রিপোর্ট দাও, মূল কথাগুলো পাবে কয়েক সেকেন্ডে।" },
    ],
  },
  local: {
    kicker: "বাংলাদেশের জন্য বানানো",
    soft: "তোমার জীবন আর",
    italic: "পেমেন্টের ধরন মেনে।",
    items: [
      { title: "বাংলা আর ইংরেজি", body: "বাংলায়, ইংরেজিতে বা দুটো মিলিয়ে প্রশ্ন করো। পুরো অ্যাপটাই দুই ভাষায় চলে।" },
      { title: "দেশি উপায়ে পেমেন্ট", body: "বিকাশ, নগদ, রকেট, ব্যাংক ট্রান্সফার বা বাংলা কিউআর, দাম টাকায়। আন্তর্জাতিক কার্ড লাগবে না।" },
      { title: "অটো-রিনিউ নেই", body: "প্ল্যানগুলো ৩০ দিনের পাস। নিজে থেকে কিছু রিনিউ হয় না, টাকাও কাটে না।" },
      { title: "যেকোনো জায়গায়", body: "ফোন বা কম্পিউটারের ব্রাউজারেই চলে। কিছু ইনস্টল করতে হয় না।" },
    ],
  },
  steps: {
    kicker: "কীভাবে কাজ করে",
    soft: "তিনটি ধাপ,",
    italic: "কোনো ঝামেলা নেই।",
    items: [
      { title: "শুরু করে দাও", body: "AiKhane খুলে প্রশ্ন লেখো। চেষ্টা করে দেখতে অ্যাকাউন্ট লাগবে না।" },
      { title: "ফ্রি সাইন আপ", body: "চ্যাট সেভ রাখতে আর প্রতিদিন বেশি মেসেজ পেতে ফ্রি অ্যাকাউন্ট খোলো।" },
      { title: "দরকার হলে আপগ্রেড", body: "বড় লিমিট আর বেশি ফিচারের জন্য প্ল্যান নাও। পেমেন্ট করো যেভাবে তুমি অভ্যস্ত।" },
    ],
  },
  plans: {
    kicker: "প্ল্যান",
    soft: "ফ্রিতে শুরু,",
    italic: "যখন খুশি আপগ্রেড।",
    freeName: "ফ্রি",
    freePoints: ["ন্যায্য লিমিটে প্রতিদিন মেসেজ", "চ্যাট হিস্ট্রি সেভ থাকে", "বাংলা আর ইংরেজি"],
    perDays: "/ {n} দিন",
    usageVsFree: "ফ্রির চেয়ে {n} গুণ বেশি ব্যবহার",
    resetsEvery: "প্রতি ৫ ঘণ্টায় নতুন লিমিট",
    coding: "কঠিন প্রোগ্রামিংয়ের জন্য কোড মডেল",
    compare: "সব প্ল্যান মিলিয়ে দেখো",
  },
  trust: {
    kicker: "প্রাইভেসি",
    soft: "তোমার চ্যাট",
    italic: "শুধু তোমারই।",
    items: [
      { title: "শুধু তোমার জন্য", body: "তোমার কথোপকথন তোমার অ্যাকাউন্টের সাথেই থাকে। যেকোনো চ্যাট যখন খুশি মুছে ফেলো।" },
      { title: "কখনো বিক্রি নয়", body: "কোনো বিজ্ঞাপন নেই, আর তোমার ব্যক্তিগত তথ্য আমরা কখনো বিক্রি করি না।" },
      { title: "সুরক্ষিত", body: "এনক্রিপ্টেড কানেকশন, সুরক্ষিত পাসওয়ার্ড আর বট-প্রতিরোধ তোমার অ্যাকাউন্ট নিরাপদ রাখে।" },
    ],
    link: "প্রাইভেসি পলিসি পড়ো",
  },
  faq: {
    kicker: "প্রশ্নোত্তর",
    soft: "প্রশ্ন আছে?",
    italic: "উত্তর এখানে।",
    items: [
      { title: "AiKhane কি ফ্রি?", body: "হ্যাঁ। ন্যায্য লিমিটের মধ্যে প্রতিদিন ফ্রিতে চ্যাট করতে পারবে। পেইড প্ল্যানে লিমিট বাড়ে, ফিচারও বেশি।" },
      {
        title: "অ্যাকাউন্ট লাগবে?",
        body: "না। অতিথি হিসেবে সঙ্গে সঙ্গে চ্যাট শুরু করতে পারো। গেস্ট চ্যাট সেভ হয় না, রিলোড করলে মুছে যায়। চ্যাট সেভ রাখতে আর বেশি মেসেজ পেতে ফ্রি অ্যাকাউন্ট খোলো।",
      },
      {
        title: "পেমেন্ট করব কীভাবে?",
        body: "একটা প্ল্যান বেছে নাও, বিকাশ, নগদ, রকেট, ব্যাংক ট্রান্সফার বা বাংলা কিউআর দিয়ে টাকা পাঠাও, তারপর ট্রানজেকশন আইডি দাও। আমরা প্রতিটা পেমেন্ট হাতে মিলিয়ে দেখি, সাধারণত ১ থেকে ৬ ঘণ্টার মধ্যে। মিলে গেলেই প্ল্যান চালু হয়ে যায়।",
      },
      { title: "প্ল্যান কি নিজে থেকে রিনিউ হয়?", body: "না। প্রতিটা প্ল্যান ৩০ দিনের পাস। শেষ হলে আবার না কেনা পর্যন্ত তুমি ফ্রি প্ল্যানে ফিরে যাবে।" },
      { title: "AiKhane কি ভুল করতে পারে?", body: "হ্যাঁ। এআই ভুল করতে পারে, তাই জরুরি তথ্য, বিশেষ করে স্বাস্থ্য, আইন বা টাকাপয়সার বিষয়, যাচাই করে নিও।" },
      { title: "আমার তথ্য কি নিরাপদ?", body: "তোমার কথোপকথন তোমার অ্যাকাউন্টেই থাকে, আর আমরা তোমার তথ্য কখনো বিক্রি করি না। বিস্তারিত আছে প্রাইভেসি পলিসিতে।" },
      { title: "বাংলা বোঝে?", body: "হ্যাঁ। বাংলায়, ইংরেজিতে বা দুটো মিলিয়ে প্রশ্ন করো।" },
    ],
  },
  feedback: {
    kicker: "মতামত",
    soft: "তোমার মতামত",
    italic: "জানাও।",
    body: "আইডিয়া, যা ভালো লাগছে, বা কোনো সমস্যা: আমরা প্রতিটি মেসেজ পড়ি, আর এগুলো থেকেই ঠিক করি এরপর কী বানাব।",
    button: "মতামত পাঠাও",
    bug: "চ্যাটে কিছু ঠিকমতো কাজ করছে না? যেকোনো উত্তরের নিচের পতাকা চিহ্নে চাপ দাও।",
  },
  cta: { soft: "তুমি প্রস্তুত হলে,", italic: "আমরাও প্রস্তুত।", body: "সাইন আপও লাগবে না। শুধু জিজ্ঞেস করো।", button: "চ্যাট শুরু করো" },
  footer: {
    tagline: "সব AI, এইখানে।",
    product: "প্রোডাক্ট",
    legal: "আইনি তথ্য",
    contact: "যোগাযোগ",
    start: "চ্যাট শুরু করো",
    plans: "প্ল্যান",
    signIn: "সাইন ইন",
    terms: "ব্যবহারের শর্তাবলি",
    privacy: "প্রাইভেসি পলিসি",
    refund: "রিফান্ড পলিসি",
    whatsapp: "হোয়াটসঅ্যাপে মেসেজ দাও",
    rights: "© {year} AiKhane. সর্বস্বত্ব সংরক্ষিত",
  },
};

export const HOME_TEXT: Record<Lang, HomeText> = { en, bn };

/**
 * The sample answer in the hero's demo chat. Always Bangla: it shows off the language support. A Bangladesh topic
 * (the Liberation War), kept to dates nobody disputes and naming no one, so it stays neutral.
 */
export const DEMO_ANSWER = {
  lead: "দীর্ঘ নয় মাসের মুক্তিযুদ্ধের মধ্য দিয়ে ১৯৭১ সালে বাংলাদেশ স্বাধীন হয়।",
  steps: [
    "২৬ মার্চ স্বাধীনতার ঘোষণা আসে, শুরু হয় মুক্তিযুদ্ধ।",
    "মুক্তিযোদ্ধা আর সাধারণ মানুষ মিলে দেশজুড়ে লড়াই করেন।",
    "১৬ ডিসেম্বর পাকিস্তানি বাহিনী আত্মসমর্পণ করে, আসে বিজয়।",
  ],
  end: "তাই ২৬ মার্চ স্বাধীনতা দিবস, আর ১৬ ডিসেম্বর বিজয় দিবস।",
};

/** Fill "{name}" placeholders. */
export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
