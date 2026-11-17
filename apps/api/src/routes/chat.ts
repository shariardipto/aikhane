import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  BANGLA_STYLE,
  CODE_WORKSPACE_PROMPT,
  AGENT_PROMPT,
  agentInstructions,
  FILE_OUTPUT_PROMPT,
  FILE_TEXT_PROMPT,
  wantsFile,
  optimizeMessages,
  SUMMARY_PROMPT,
  summaryInput,
  type OptimizeResult,
  IMAGE_READER_PROMPT,
  imageReaderRequest,
  imageReadingNote,
  checkAllowance,
  computeCostMicros,
  decryptSecret,
  detectLanguage,
  draftInstructions,
  estimateTokens,
  fitToContext,
  guardIdentity,
  IDENTITY_REPLIES,
  IDENTITY_SYSTEM_PROMPT,
  identityBrief,
  identityQuestionKind,
  importEncryptionKey,
  looksBroken,
  messageTokens,
  modelKey,
  modelNames,
  openChatStream,
  providerCost,
  replyLanguage,
  weightedTokens,
  writerInput,
  writerInstructions,
  type AttemptLog,
  type ChatMessage,
  type ContentPart,
  type KeyCandidate,
  type RouteCandidate,
  type StreamEvent,
  type WindowStatus,
} from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { ChatRequestSchema, parseFileBlocks, visibleUserText, type ChatNotice, type ChatStreamEvent, type FileBlock, type WebSource } from "@repo/shared";
import {
  ApiError,
  needUser,
  type AppEnv,
  keyReporter,
  loadRoutes,
  recordKeySuccess,
  getActivePlan,
  planLimits,
  cheapestPlanWith,
  limitMessage,
  loadWindows,
  reserveUsage,
  settleUsage,
  usageInfo,
  clientIp,
  hashIp,
  ensureCategoryModels,
  GUEST_PLAN_ID,
  saveQuotaReadings,
  attachmentLimits,
  fileKey,
  textKey,
  toBase64,
  getTokenSaverSettings,
  historyBudgetFor,
  buildOutputFile,
  MAX_FILES_PER_REPLY,
  type BuiltFile,
  type PdfService,
  getToolKeys,
  getToolsSettings,
  searchBrief,
  searchQuery,
  toolLimit,
  toolReady,
  toolUsedToday,
  toSources,
  runWebSearch,
  type SearchSourceId,
  type FileStore,
  isEditorSession,
} from "@repo/server";
import { createImageReply } from "./image.ts";

const HISTORY_LIMIT = 40;
/** Earlier messages whose images still go to the model; older images become a short note. */
const IMAGE_HISTORY_MESSAGES = 4;
/** Most earlier images sent along with a message. */
const IMAGE_HISTORY_LIMIT = 4;
const IMAGE_NOTE = "[The user shared an image here earlier.]";
/** In the history, in place of a picture made with Create image. */
const CREATED_IMAGE_NOTE = "[You made the picture the user described above. It was shown to them.]";
/** Said to the model when the user's images couldn't be shown to it. */
const IMAGE_SKIPPED_NOTE = "[The user attached an image, but it can't be shown to you here. Say so if they ask about it.]";
/** Earlier messages whose files' text still goes to the model; older files are mentioned by name. */
const FILE_HISTORY_MESSAGES = 6;
/** Share of the model's context that attached files' text may use. */
const FILE_CONTEXT_SHARE = 0.6;
/** Sent to the model (not saved) when a message is only images / only files. */
const IMAGE_ONLY_PROMPT = "Describe this image.";
const FILES_ONLY_PROMPT = "Look at the attached files and tell me what's in them.";
/** Messages per day from one network (IP) across all guests, so clearing cookies doesn't reset the limit. */
const DEFAULT_GUEST_IP_DAILY_LIMIT = 40;
/**
 * A Bangla / Banglish reply is held back until this much of it has arrived and checked for broken text;
 * if it's broken and another Bangla model is left, that model answers instead (the user never sees it).
 */
const BANGLA_CHECK_CHARS = 160;

export const chatRoutes = new Hono<AppEnv>();

/**
 * POST /api/chat  { mode?, conversationId?, modelId, content, tool?, attachmentIds?, images?, history? }
 * Streams the reply as server-sent events (see ChatStreamEvent in @repo/shared).
 *
 * Guests' chats are never stored: no conversation or message rows. Their browser sends the
 * conversation so far in `history`, and a reload starts fresh. Usage is still counted and logged
 * (without any message text) so guest limits work.
 *
 * Which models answer: the chosen effort's assigned models, in either workspace (Chat or Code; the Code
 * workspace adds coding instructions). The Code effort (Coding pool, Max) is only picked in the Code
 * workspace. Except:
 *  - guests who pick Fast are answered by the Guest pool;
 *  - messages with images go to the chosen category's image-reading models, or to the Vision pool
 *    when it has none (the Code effort keeps its Coding models: a Vision model reads the images to them);
 *  - Bangla and Banglish messages go to the models the admin marked as writing Bangla well. With the
 *    category's "two-step" Bangla mode, one of its other models works out the answer in English first,
 *    then a Bangla model writes it in Bangla / Banglish.
 *
 * Attached files (uploaded first with POST /api/attachments): images are shown to models that can see
 * them; documents are read as text, trimmed to fit the model; anything else is mentioned by name. A file
 * a model can't use never fails the message: the reply comes with a "notice" event saying what was skipped.
 */
chatRoutes.post("/", async (c) => {
  const user = needUser(c);
  const parsed = ChatRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", parsed.error.issues[0]?.message ?? "Invalid request.");
  const { modelId, content } = parsed.data;
  const inlineImages = parsed.data.images ?? [];
  const attachmentIds = [...new Set(parsed.data.attachmentIds ?? [])];
  const prisma = c.var.prisma;
  const now = new Date();
  const files: FileStore | undefined = c.env.FILES;
  const limits = attachmentLimits(c.env);
  /** Told to the app after "meta": files the model couldn't use as they are. */
  const notices: ChatNotice[] = [];

  // ── 1. Who can send this? ──
  // Guests (no account) skip phone verification but get the small "guest" plan.
  const isGuest = Boolean(user.isAnonymous);
  // Incognito (signed-in users): like a guest chat, nothing is saved; the app sends the chat so far.
  const incognito = !isGuest && parsed.data.incognito === true;
  const conversationId = isGuest || incognito ? undefined : parsed.data.conversationId; // these have no saved conversations
  // Phone verification temporarily skipped for email-only sign-up.
  // if (!isGuest && c.env.REQUIRE_PHONE_VERIFICATION !== "false" && !user.phoneNumberVerified) {
  //   throw new ApiError(403, "phone_required", "Verify your phone number to start chatting.");
  // }
  const ipHash = await hashIp(clientIp(c.req.raw.headers), c.env.BETTER_AUTH_SECRET);
  const tool = parsed.data.tool;
  if (isGuest && tool) {
    throw new ApiError(403, "forbidden", tool === "image" ? "Sign up free to create images." : "Sign up free to search the web.", { signupRequired: true });
  }

  // Guests can't attach anything (images included): the app asks them to sign up, and this holds whatever
  // a client sends. Limits are checked here too, whatever the app did.
  if (isGuest && (attachmentIds.length || inlineImages.length || parsed.data.history?.some((m) => m.images?.length))) {
    throw new ApiError(403, "forbidden", "Sign up free to attach photos and files.", { signupRequired: true });
  }
  if (attachmentIds.length + inlineImages.length > limits.maxFiles) {
    throw new ApiError(400, "too_many_files", "You've attached more files than one message can take.");
  }
  if (inlineImages.some((url) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4) > limits.maxBytes)) {
    throw new ApiError(413, "file_too_large", "This file is too large to attach.");
  }
  const attached = attachmentIds.length
    ? await prisma.attachment.findMany({
        where: { id: { in: attachmentIds }, userId: user.id, messageId: null },
        select: { id: true, name: true, mime: true, kind: true, bytes: true, parts: true, note: true, textChars: true, storageKey: true, expiresAt: true },
      })
    : [];
  if (attached.length !== attachmentIds.length) {
    throw new ApiError(400, "bad_request", "Some attached files are no longer available. Attach them again.");
  }
  if (attached.length && !files) throw new ApiError(503, "storage_unavailable", "Attaching files isn't available right now.");
  attached.sort((a, b) => attachmentIds.indexOf(a.id) - attachmentIds.indexOf(b.id));

  await ensureCategoryModels(prisma);
  const model = await prisma.model.findUnique({ where: { id: modelId } });
  // Both workspaces are open to everyone, and Fast, Smart and Expert answer in either. The Code effort
  // (the Coding pool, Max by default) is picked only in the Code workspace. Other hidden pools (Guest,
  // Vision) are never picked directly.
  const mode = parsed.data.mode ?? "chat";
  const inCode = mode === "code";
  // The coding agent (the VS Code extension): Code workspace only.
  const agent = parsed.data.agent;
  if (agent && !inCode) throw new ApiError(400, "bad_request", "The coding agent works only in the Code workspace.");
  const isCodeEffort = model?.category === "CODING";
  if (!model?.enabled || (model.menu === "HIDDEN" && !isCodeEffort)) throw new ApiError(404, "model_not_found", "That model isn't available.");
  if (isCodeEffort && !inCode) throw new ApiError(400, "bad_request", "The Code effort works only in the Code workspace.");
  if (incognito && inCode) throw new ApiError(400, "bad_request", "Incognito chats are only in Chat.");
  // A code editor (VS Code, Cursor…) signs in for the Code workspace only: no Chat, no images.
  if (isEditorSession(c.var.session) && (!inCode || tool === "image")) {
    throw new ApiError(403, "forbidden", "Only the Code workspace works in VS Code. Open AiKhane in your browser for Chat and images.");
  }

  // Which plan includes it is checked here, on the server: a direct API call can't skip it.
  const { plan } = await getActivePlan(prisma, user.id, now, { isGuest });
  const included = await prisma.planModel.findUnique({ where: { planId_modelId: { planId: plan.id, modelId } } });
  if (!included) {
    const upgradeTo = isGuest ? null : await cheapestPlanWith(prisma, model.id);
    throw new ApiError(
      403,
      "model_locked",
      isGuest
        ? `Sign up free to use ${model.displayName}.`
        : isCodeEffort
          ? `The Code effort is included in the ${upgradeTo?.name ?? "Max"} plan.`
          : `${model.displayName} isn't included in the ${plan.name} plan.`,
      { planId: plan.id, signupRequired: isGuest, upgradeTo },
    );
  }
  if (!isGuest && !plan.attachments && (attachmentIds.length || inlineImages.length)) {
    throw new ApiError(403, "forbidden", `Attaching files isn't included in the ${plan.name} plan.`, { planId: plan.id, upgrade: true });
  }

  const recent = await prisma.requestLog.count({
    where: { userId: user.id, createdAt: { gte: new Date(now.getTime() - 60_000) } },
  });
  if (recent >= plan.perMinute) throw new ApiError(429, "rate_limited", "You're sending messages too fast. Wait a few seconds.");

  if (isGuest) {
    const ipLimit = Number(c.env.GUEST_IP_DAILY_LIMIT) || DEFAULT_GUEST_IP_DAILY_LIMIT;
    const fromThisNetwork = await prisma.requestLog.count({
      where: { ipHash, createdAt: { gte: new Date(now.getTime() - 86_400_000) }, planId: GUEST_PLAN_ID },
    });
    if (fromThisNetwork >= ipLimit) {
      throw new ApiError(429, "limit_reached", "Guest messages for today are used up on this network. Sign up free to keep chatting.", {
        window: "GUEST_NETWORK",
        resetsAt: null,
        signupRequired: true,
      });
    }
  }

  // Create image: the message describes a picture; the reply is the picture (see routes/image.ts).
  if (tool === "image") {
    if (inCode) throw new ApiError(400, "bad_request", "Create image isn't available in the Code workspace.");
    if (incognito) throw new ApiError(400, "bad_request", "Create image isn't available in incognito chats.");
    if (attachmentIds.length || inlineImages.length) {
      throw new ApiError(400, "bad_request", "Create image works from a description. Remove the attached files first.");
    }
    const existing = conversationId ? await prisma.conversation.findFirst({ where: { id: conversationId, userId: user.id }, select: { id: true } }) : null;
    if (conversationId && !existing) throw new ApiError(404, "not_found", "Conversation not found.");
    return createImageReply(c, { user, isGuest, plan, model, content, conversation: existing, title: makeTitle(content), ipHash, now });
  }

  // ── 2. Build the prompt ──
  let conversation = conversationId ? await prisma.conversation.findFirst({ where: { id: conversationId, userId: user.id } }) : null;
  if (conversationId && !conversation) throw new ApiError(404, "not_found", "Conversation not found.");
  if (conversation && (conversation.mode === "CODE") !== inCode) {
    throw new ApiError(
      400,
      "bad_request",
      conversation.mode === "CODE" ? "This conversation belongs to the Code workspace." : "This conversation belongs to Chat.",
    );
  }

  const turns: Turn[] =
    isGuest || incognito
      ? (parsed.data.history ?? [])
          .slice(-HISTORY_LIMIT)
          .map((m) => ({ role: m.role, content: m.content, images: m.images ?? [], hadImages: Boolean(m.images?.length), files: [] }))
      : conversation
        ? await loadHistory(prisma, files, conversation.id, now)
        : [];
  keepRecentImages(turns);

  // This message: images for models that see, other files as text (or a note).
  const current: Turn = { role: "user", content: "", images: [...inlineImages], hadImages: inlineImages.length > 0, files: [] };
  for (const a of attached) {
    if (a.kind === "IMAGE") {
      current.hadImages = true;
      const url = await imageUrl(files, a);
      if (url) current.images.push(url);
    } else {
      const f = await fileForModel(files, a, true, now);
      current.files.push(f);
      if (f.note === "no_text" || f.note === "not_readable") notices.push({ code: f.note, file: f.name });
    }
  }
  const imageCount = inlineImages.length + attached.filter((a) => a.kind === "IMAGE").length;
  const fileCount = current.files.length;

  // ── 3. Pick the models that answer ──
  // Guests pick "Fast"; the Guest pool answers them (unless the admin turned the Guest pool off).
  let serving = model;
  if (isGuest && model.category === "FAST") {
    serving = (await prisma.model.findFirst({ where: { category: "GUEST", enabled: true } })) ?? model;
  }
  // Images: the chosen category's image-reading models, else the Vision pool. Earlier images alone
  // don't fail a message: without an image-reading model they're dropped and the chat goes on as text.
  // The Code effort always answers with Coding models: when they can't see images, a Vision model reads
  // the images into text first (imageReader, after the usage is reserved) and the Coding model answers.
  let routes: RouteCandidate[] | null = null;
  let imageReader: { model: NonNullable<typeof model>; routes: RouteCandidate[] } | null = null;
  if (current.images.length || turns.some((t) => t.images.length)) {
    const own = await loadRoutes(prisma, serving.id, { vision: true });
    // Routes whose every connection can't serve that model (e.g. refused for the account) don't count.
    if (own.some((r) => r.keys.length > 0)) {
      routes = own;
    } else {
      const vision = await prisma.model.findFirst({ where: { category: "VISION", enabled: true } });
      const visionRoutes = vision ? await loadRoutes(prisma, vision.id) : [];
      const allowed = vision ? await prisma.planModel.findUnique({ where: { planId_modelId: { planId: plan.id, modelId: vision.id } } }) : null;
      if (vision && visionRoutes.length && allowed) {
        if (isCodeEffort) imageReader = { model: vision, routes: visionRoutes };
        else {
          serving = vision;
          routes = visionRoutes;
        }
      } else if (own.length) {
        routes = own; // image-reading models exist but none can answer right now: the router reports "busy"
      } else {
        // Nothing here can see images (or this plan can't use the Vision pool): answer without them.
        if (current.images.length) notices.push({ code: vision && visionRoutes.length ? (isGuest ? "images_signup" : "images_locked") : "images_not_read" });
        current.images = [];
        for (const t of turns) t.images = [];
      }
    }
  }

  // Usage: (input + output tokens) × the multiplier of the effort the user picked (Fast 1×, Smart 2×,
  // Expert 3×…), taken from the 5-hour and weekly windows. A quick check here turns users away early;
  // the real check is the atomic reservation just before the model is called (see reserveUsage).
  const usageLimits = planLimits(plan);
  const multiplier = Math.max(1, model.usageMultiplier);
  const limitReached = (blockedBy: WindowStatus) =>
    new ApiError(429, "limit_reached", isGuest ? "You've used your free guest messages for now. Sign up free to keep chatting." : limitMessage(blockedBy), {
      window: blockedBy.kind,
      resetsAt: blockedBy.resetsAt?.toISOString() ?? null,
      signupRequired: isGuest,
    });
  const allowance = checkAllowance(usageLimits, await loadWindows(prisma, user.id), now);
  if (!allowance.allowed) throw limitReached(allowance.blockedBy);

  // Every category (Fast, Smart, Expert, Code and the hidden Guest and Vision pools) presents itself
  // as AiKhane.
  const branded = Boolean(serving.category) || serving.menu === "MAIN";
  // Identity questions ("who are you?", "which model is this?", follow-ups) go to the selected model
  // like any message, with the About brief added to its instructions: every model gives the same facts,
  // in its own words. A message with files is about the files ("who is this?"), so it gets no brief.
  // The coding agent's messages can start with action results (file contents, command output): only what the
  // person wrote counts for these checks.
  const own = (role: string, text: string) => (agent && role === "user" ? (visibleUserText(text) ?? "") : text);
  const ownContent = own("user", content);
  const identityKind =
    branded && !imageCount && !fileCount && ownContent.trim()
      ? identityQuestionKind(
          ownContent,
          turns.map((t) => ({ role: t.role, content: own(t.role, t.content) })),
        )
      : null;
  // Bangla script or Banglish ("ami kal ki korbo"); a short follow-up keeps the conversation's language.
  const chatLanguage = detectLanguage(
    ownContent,
    turns.filter((t) => t.role === "user").map((t) => own(t.role, t.content)),
  );
  const bangla = chatLanguage === "en" ? null : chatLanguage;
  const language = bangla || replyLanguage(ownContent) === "bn" ? "bn" : "en";

  // Bangla and Banglish go to the models marked as writing Bangla well. Two-step: the category's other
  // models work out the answer in English first (not for pictures or "who are you" questions, which stay
  // direct). Without a Bangla model that can answer right now, the usual models answer.
  let twoStep: { draftRoutes: RouteCandidate[] } | null = null;
  if (bangla) {
    routes ??= await loadRoutes(prisma, serving.id);
    const banglaRoutes = routes.filter((r) => r.bangla);
    if (banglaRoutes.some((r) => r.keys.length > 0)) {
      const draftRoutes = routes.filter((r) => !r.bangla);
      const hasImages = current.images.length > 0 || turns.some((t) => t.images.length > 0);
      // (Not for the coding agent: rewriting the reply would break its actions.)
      if (serving.banglaMode === "TWO_STEP" && !agent && !identityKind && !hasImages && draftRoutes.some((r) => r.keys.length > 0)) {
        twoStep = { draftRoutes };
      }
      routes = banglaRoutes;
    }
  }

  // Web search (the "+" menu): search first and give the model the pages to cite; the app shows them as
  // sources. When it can't search (off, today's searches used up, the search failed) the reply still
  // comes, with a notice saying it didn't search.
  let sources: WebSource[] = [];
  let searchText: string | null = null;
  let searched = false;
  let searchSource: SearchSourceId | null = null;
  if (tool === "search" && content) {
    const state = await getToolsSettings(prisma);
    if (!toolReady(state, "search")) notices.push({ code: "search_off" });
    else if ((await toolUsedToday(prisma, user.id, "search", now)) >= toolLimit(state.settings, plan.id, isGuest, "search"))
      notices.push({ code: "search_limit" });
    else {
      // Your search server, then the Hugging Face backup, then Wikipedia (see runWebSearch): the first that answers.
      const keys = await getToolKeys(prisma, c.env.ENCRYPTION_KEY);
      const previousQuestion = [...turns].reverse().find((t) => t.role === "user")?.content;
      const found = await runWebSearch(prisma, state, keys, searchQuery(content, previousQuestion), { now });
      if (found.failures.length) console.warn("chat: search sources failed", found.failures);
      if (found.source) {
        searched = true;
        searchSource = found.source;
        searchText = searchBrief(found.results, now);
        sources = toSources(found.results);
      } else notices.push({ code: "search_failed" });
    }
  }

  const instructions = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join("\n\n");
  // Asked for a file (PDF, Word, Excel, CSV…): signed-in users get a real file; guests are asked to sign up.
  // (Not for the coding agent: it makes files in the project with its write action.)
  const asksForFile = !agent && Boolean(content) && wantsFile(content);
  if (asksForFile && isGuest) notices.push({ code: "files_signup" });
  // The token saver (Dashboard → Tokens & capacity): OFF, MEASURE (sent as before, savings measured) or ON.
  const saver = await getTokenSaverSettings(prisma);
  const saving = saver.mode === "ON";
  // Instructions that are the same on every message of this chat, and ones that change from message to message.
  const fixedInstructions = [
    branded ? IDENTITY_SYSTEM_PROMPT : null,
    // The Code workspace: coding instructions for every effort (which models answer doesn't change).
    inCode ? (agent ? AGENT_PROMPT : CODE_WORKSPACE_PROMPT) : null,
    serving.systemPrompt,
  ];
  const changingInstructions = [
    // Asked for a file (PDF, CSV, Excel…): how to answer so the app's download buttons work. Only then.
    asksForFile ? (isGuest ? FILE_TEXT_PROMPT : FILE_OUTPUT_PROMPT) : null,
    identityKind ? identityBrief(identityKind, language) : null,
    searchText,
    agent ? agentInstructions(agent.mode, agent.project) : null,
  ];
  /**
   * The instructions with one more part (how to write Bangla, the thinker's notes…). ON puts the fixed parts
   * first and the changing ones last, so providers that cache a prompt's start can reuse it; otherwise the
   * order is the one chats have always used.
   */
  const systemWith = (extra: string | null) =>
    saving
      ? instructions(...fixedInstructions, extra, ...changingInstructions)
      : instructions(
          fixedInstructions[0],
          fixedInstructions[1],
          changingInstructions[0],
          fixedInstructions[2],
          changingInstructions[1],
          changingInstructions[2],
          changingInstructions[3],
          extra,
        );
  current.content = content || (current.files.length ? FILES_ONLY_PROMPT : IMAGE_ONLY_PROMPT);
  fitFiles(turns, current, Math.max(8_000, Math.floor((serving.contextWindow - serving.maxOutputTokens) * 4 * FILE_CONTEXT_SHARE)), notices);
  /** What the token saver did to the request that answers (MEASURE: what it would have done). */
  let trimmed: (OptimizeResult & { ms: number; historyCount: number }) | null = null;
  /** The conversation with these instructions, trimmed to fit the model (and by the token saver when it's on). */
  const conversationWith = (system: string): ChatMessage[] => {
    const full = fitToContext(
      [...(system ? [{ role: "system" as const, content: system }] : []), ...turns.map((t) => toChatMessage(t)), toChatMessage(current, true)],
      serving.contextWindow - serving.maxOutputTokens,
    );
    if (saver.mode === "OFF") return full;
    try {
      const started = performance.now();
      const result = optimizeMessages(full, {
        historyBudget: historyBudgetFor(saver, serving.category),
        fileBudget: saver.fileBudget,
        summary: saving && saver.summaries ? conversation?.summary : null,
      });
      trimmed = { ...result, ms: performance.now() - started, historyCount: full.filter((m) => m.role !== "system").length - 1 };
      return saving ? result.messages : full;
    } catch (err) {
      // Never block a chat: send it as it was.
      console.warn("chat: token saver failed, sending the full request", err);
      trimmed = null;
      return full;
    }
  };
  // What the answering model gets: for Bangla / Banglish, also how to write it. (Two-step replaces it
  // with the writer's input once the draft is ready.)
  const answerSystem = systemWith(bangla ? BANGLA_STYLE[bangla] : null);
  let messages = conversationWith(answerSystem);

  // ── 4. Route it ──
  const upstream = new AbortController();
  c.req.raw.signal.addEventListener("abort", () => upstream.abort(), { once: true });
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  // The reply's message id: the app gets it in "meta", and the request log keeps it (bug reports and ratings find it).
  const assistantMessageId = crypto.randomUUID();
  /** The token saver's numbers for the log (none when it's off). */
  const saverLog = () =>
    saver.mode === "OFF" || !trimmed
      ? {}
      : {
          optimizerMode: saver.mode,
          promptTokensBefore: trimmed.before,
          promptTokensAfter: trimmed.after,
          historyDropped: trimmed.dropped,
          optimizeMs: Math.round(trimmed.ms),
        };
  /** Facts every log row for this message shares (never any message text). */
  const logBase = () => ({
    id: requestId,
    messageId: assistantMessageId,
    userId: user.id,
    planId: plan.id,
    requestedModelId: model.id,
    modelId: serving.id,
    mode: inCode ? ("CODE" as const) : ("CHAT" as const),
    incognito,
    premium: false,
    ipHash,
    imageCount,
    fileCount,
    startedAt: new Date(startedAt),
  });
  /** One row per provider call, failed ones included. */
  const attemptRows = (attempts: AttemptLog[]) =>
    attempts.map((a) => ({
      requestId,
      providerId: a.providerId,
      keyId: a.keyId,
      providerModelId: a.providerModelId,
      upstreamModel: a.upstreamModel,
      modelKey: modelKey(a.upstreamModel),
      kind: a.kind,
      httpStatus: a.status,
      ms: a.ms,
      message: a.kind === "ok" ? null : (a.message?.slice(0, 300) ?? null),
      createdAt: new Date(a.at),
    }));
  /** Rate limits the providers reported in their headers: saved for the capacity view. */
  const saveLimits = async (attempts: AttemptLog[]) => {
    for (const a of attempts) {
      if (!a.limits?.length) continue;
      await saveQuotaReadings(prisma, { keyId: a.keyId, providerId: a.providerId, providerModelId: a.providerModelId, limits: a.limits }).catch((err) =>
        console.warn("chat: couldn't save rate limits", err),
      );
    }
  };

  /** Opens a reply stream from the first of these routes that answers. */
  const openRoutes = async (list: RouteCandidate[], prompt: ChatMessage[] = messages, maxTokens = serving.maxOutputTokens) => {
    const encryptionKey = await importEncryptionKey(c.env.ENCRYPTION_KEY);
    return openChatStream({
      routes: list,
      request: { messages: prompt, maxTokens },
      decryptKey: (k) => decryptSecret(encryptionKey, k.encryptedKey),
      reporter: keyReporter(prisma),
      signal: upstream.signal,
    });
  };

  /** Calls the model through its routes; logs and throws if every provider fails. */
  const openUpstream = async () => {
    routes ??= await loadRoutes(prisma, serving.id);
    const opened = await openRoutes(routes);
    if (opened.ok) return opened;

    // Record what the provider actually said (e.g. "not_found 404: model … does not exist"), so the
    // admin's Request logs show the real reason instead of a generic "providers_unavailable".
    const last = opened.attempts.at(-1);
    const reason = !routes.length
      ? "no_routes: no enabled route with an enabled provider"
      : !last
        ? "no_keys: every key for this model is resting, invalid or over its daily limit"
        : `${last.kind}${last.status ? ` ${last.status}` : ""}: ${last.message ?? ""}`;
    const errorKind =
      opened.error.code === "aborted"
        ? "aborted"
        : !routes.length
          ? "no_routes"
          : !last
            ? "no_keys"
            : opened.error.code === "bad_request"
              ? "bad_request"
              : last.kind;
    await prisma.$transaction([
      prisma.requestLog.create({
        data: {
          ...logBase(),
          ...saverLog(),
          conversationId: conversation?.id ?? null,
          status: opened.error.code === "aborted" ? "ABORTED" : "ERROR",
          errorCode: opened.error.code === "aborted" ? "aborted" : reason.slice(0, 200),
          errorKind,
          httpStatus: last?.status ?? null,
          providerId: last?.providerId ?? null,
          providerKeyId: last?.keyId ?? null,
          providerModelId: last?.providerModelId ?? null,
          upstreamModel: last?.upstreamModel ?? null,
          modelKey: last ? modelKey(last.upstreamModel) : null,
          attempts: readerAttempts.length + draftAttempts.length + opened.attempts.length,
          latencyMs: Date.now() - startedAt,
          language: bangla,
        },
      }),
      // The image reader's and two-step Bangla thinker's calls too (they may have worked before the answer failed).
      ...(readerAttempts.length + draftAttempts.length + opened.attempts.length
        ? [prisma.requestAttempt.createMany({ data: attemptRows([...readerAttempts, ...draftAttempts, ...opened.attempts]) })]
        : []),
    ]);
    await saveLimits([...readerAttempts, ...draftAttempts, ...opened.attempts]);
    // The provider's own wording (often naming the real model) stays in the admin's request logs; the
    // user gets AiKhane's.
    if (opened.error.code === "bad_request") {
      throw new ApiError(400, "upstream_error", "This message couldn't be answered. Try making it shorter or attaching fewer files.");
    }
    if (opened.error.code === "aborted") throw new ApiError(503, "providers_unavailable", "The request was cancelled.");
    // No Coding models assigned yet: the app shows Code as "not available yet", so this is a direct call.
    if (isCodeEffort && !routes.length) throw new ApiError(503, "providers_unavailable", "The Code effort isn't available yet. Pick Fast, Smart or Expert.");
    throw new ApiError(503, "providers_unavailable", "This model is busy right now. Try again in a moment.");
  };

  // ── Usage: reserve an estimate atomically before any model is called ──
  // (prompt + up to 1,000 tokens of reply, × the multiplier; twice for two-step Bangla). Messages sent at
  // the same moment are checked one after another, so they can't all slip past the limit. After the
  // reply, settleUsage swaps the estimate for the real amount; with no reply, nothing is charged.
  const promptEstimate = messages.reduce((n, m) => n + messageTokens(m), 0);
  const reserved = await reserveUsage(
    prisma,
    user.id,
    usageLimits,
    weightedTokens(promptEstimate, Math.min(serving.maxOutputTokens, 1000), multiplier) * (twoStep ? 2 : 1),
    now,
  );
  if (!reserved.allowed) throw limitReached(reserved.blockedBy);
  const reservation = reserved.reservation;

  // ── Two-step Bangla, step 1: one of the category's other models works out the answer in English ──
  // (the user sees "Thinking…"). Then the Bangla models write it from the draft. If no thinker gives a
  // draft, the Bangla models answer the conversation directly.
  /** The thinker's calls, logged with the request; its tokens count like the reply's. */
  const draftAttempts: AttemptLog[] = [];
  /** The Code effort's image reader: its calls are logged with the request, its tokens count like the reply's. */
  const readerAttempts: AttemptLog[] = [];
  let readout: {
    text: string;
    usage: { inputTokens: number; outputTokens: number; costUsd?: number } | null;
    inputEstimate: number;
    route: RouteCandidate;
    key: KeyCandidate;
  } | null = null;
  let draft: {
    text: string;
    usage: { inputTokens: number; outputTokens: number; costUsd?: number } | null;
    inputEstimate: number;
    route: RouteCandidate;
    key: KeyCandidate;
  } | null = null;
  let answer: Awaited<ReturnType<typeof openUpstream>>;
  try {
    // ── The Code effort with images its models can't see: a Vision model reads them into text ──
    // (this message's images and the recent earlier ones, in order). The Coding model answers from that
    // reading. If nothing can be read, the reply comes without the images and a notice says so.
    if (imageReader) {
      const earlier = turns.flatMap((t) => t.images);
      const sourcesOf = [...earlier.map(() => "earlier" as const), ...current.images.map(() => "this message" as const)];
      const readTurn: Turn = { role: "user", content: imageReaderRequest(sourcesOf), images: [...earlier, ...current.images], hadImages: true, files: [] };
      const prompt: ChatMessage[] = [{ role: "system", content: IMAGE_READER_PROMPT }, toChatMessage(readTurn, true)];
      const opened = await openRoutes(imageReader.routes, prompt, Math.min(imageReader.model.maxOutputTokens, 2_000));
      readerAttempts.push(...opened.attempts);
      let text = "";
      let usage: { inputTokens: number; outputTokens: number; costUsd?: number } | null = null;
      let failed: string | null = null;
      if (opened.ok) {
        for await (const e of opened.events) {
          if (e.type === "text") text += e.text;
          else if (e.type === "usage") usage = { inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUsd: e.costUsd };
          else if (e.type === "error") {
            failed = e.message;
            break;
          }
        }
      }
      if (opened.ok && text.trim() && !failed) {
        readout = { text, usage, inputEstimate: prompt.reduce((n, m) => n + messageTokens(m), 0), route: opened.route, key: opened.key };
        current.content = `${current.content}\n\n${imageReadingNote(text)}`;
        current.hadImages = false; // the reading stands in for them
      } else {
        const last = readerAttempts.at(-1);
        if (last && opened.ok) Object.assign(last, { kind: "server", message: `image reader: ${failed ?? "empty reply"}`.slice(0, 300) });
        if (current.images.length) notices.push({ code: "images_not_read" });
      }
      current.images = [];
      for (const t of turns) t.images = [];
      messages = conversationWith(answerSystem);
    }

    if (twoStep && bangla) {
      const prompt = conversationWith(systemWith(draftInstructions(bangla)));
      let remaining = twoStep.draftRoutes;
      while (remaining.length && !draft && !upstream.signal.aborted) {
        const opened = await openRoutes(remaining, prompt);
        draftAttempts.push(...opened.attempts);
        if (!opened.ok) break;
        let text = "";
        let usage: { inputTokens: number; outputTokens: number; costUsd?: number } | null = null;
        let failed: string | null = null;
        for await (const e of opened.events) {
          if (e.type === "text") text += e.text;
          else if (e.type === "usage") usage = { inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUsd: e.costUsd };
          else if (e.type === "error") {
            failed = e.message;
            break;
          }
        }
        if (text.trim() && !failed) {
          draft = { text, usage, inputEstimate: prompt.reduce((n, m) => n + messageTokens(m), 0), route: opened.route, key: opened.key };
        } else {
          // Connected but gave nothing usable: the next thinker after it tries.
          const last = draftAttempts.at(-1);
          if (last) Object.assign(last, { kind: "server", message: `draft: ${failed ?? "empty reply"}`.slice(0, 300) });
          remaining = remaining.slice(remaining.findIndex((r) => r.routeId === opened.route.routeId) + 1);
        }
      }
      if (draft) {
        // Step 2's input: the user's message and the draft, with the writer's instructions.
        messages = [
          { role: "system", content: instructions(branded ? IDENTITY_SYSTEM_PROMPT : null, writerInstructions(bangla)) },
          { role: "user", content: writerInput(current.content, draft.text) },
        ];
      } else twoStep = null;
    }

    // Every reply on these modes goes through guardIdentity, which swaps in the fixed AiKhane reply if the
    // model introduces itself as another AI anyway. An answer to an identity question must also follow the
    // brief (name AiKhane, no other AI); if it doesn't, the fixed reply for that question is shown instead.
    answer = await openUpstream();
  } catch (err) {
    // No reply will come (every model busy, or the request was cancelled): give the estimate back.
    await settleUsage(prisma, reservation, 0).catch((e) => console.warn("chat: couldn't return reserved usage", e));
    throw err;
  }
  /** Calls to models that connected but sent back nothing; logged with the request. */
  const emptyAttempts: AttemptLog[] = [];

  /**
   * Free models sometimes connect and then send back nothing, or only broken "thinking". Nothing has
   * reached the user yet, so the next model in the mode gets the message instead. While a later model
   * could still take over, thinking and usage are held until the reply starts: a failed model's
   * thinking is never shown and its tokens aren't charged.
   */
  async function* answerWithFallback(): AsyncGenerator<StreamEvent> {
    for (;;) {
      const current = answer;
      const all = routes ?? [];
      const later = all.slice(all.findIndex((r) => r.routeId === current.route.routeId) + 1);
      const held: StreamEvent[] = [];
      let heldText = "";
      let started = false;
      let failure: string | null = null;
      for await (const e of current.events) {
        if (started || !later.length) yield e;
        else if (e.type === "text") {
          held.push(e);
          heldText += e.text;
          // Bangla / Banglish is let out once enough has arrived to see it isn't broken text.
          if (!bangla || heldText.length >= BANGLA_CHECK_CHARS) {
            if (bangla && looksBroken(heldText, bangla)) {
              failure = "broken Bangla text";
              break;
            }
            started = true;
            yield* held.splice(0);
          }
        } else if (e.type === "error") {
          failure = e.message;
          break;
        } else held.push(e);
      }
      // A short reply ended before the check: check what came.
      if (!started && !failure && bangla && heldText.trim()) {
        if (looksBroken(heldText, bangla)) failure = "broken Bangla text";
        else started = true;
      }
      if (started || !later.length || upstream.signal.aborted) return void (yield* held);

      const last = current.attempts.at(-1);
      if (last) emptyAttempts.push(...current.attempts.slice(0, -1), { ...last, kind: "server", message: (failure ?? "empty reply").slice(0, 300) });
      const next = await openRoutes(later);
      if (!next.ok) {
        emptyAttempts.push(...next.attempts);
        yield { type: "error", message: failure ?? "every model in this mode sent back an empty reply" };
        return;
      }
      answer = next;
    }
  }

  const replyEvents = answerWithFallback();
  // The names of the models that may answer ("flint", "recursive"…), so the guard catches them too.
  const names = modelNames([...(routes ?? []), ...(draft ? [draft.route] : [])].map((r) => r.upstreamModel));
  const events: AsyncIterable<StreamEvent> = !branded
    ? replyEvents
    : identityKind
      ? guardIdentity(replyEvents, { reply: IDENTITY_REPLIES[language][identityKind], identityAnswer: true, names })
      : guardIdentity(replyEvents, { reply: IDENTITY_REPLIES[language].intro, names });

  const isNewConversation = !conversation;
  if (!isGuest && !incognito) {
    conversation ??= await prisma.conversation.create({
      data: { userId: user.id, title: content ? makeTitle(content) : makeTitle(attached[0]?.name ?? "Image"), modelId, mode: inCode ? "CODE" : "CHAT" },
    });
  }
  const conv = conversation; // null for guests and incognito chats: nothing is saved
  const userMessageId = crypto.randomUUID();

  // Keep the request alive until the reply is saved, even if the user disconnects.
  let markSaved!: () => void;
  /** The token saver’s running summary, written after the reply (the request stays open until it’s done). */
  let summaryJob: Promise<unknown> | null = null;
  c.var.defer(new Promise<void>((resolve) => (markSaved = resolve)));

  // ── 5. Stream it, then save and charge ──
  return streamSSE(c, async (stream) => {
    stream.onAbort(() => upstream.abort());
    const send = async (event: ChatStreamEvent) => {
      if (stream.aborted || stream.closed) return;
      await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
    };
    /** Swaps the reserved estimate for what this reply used (once; nothing if saving fails first). */
    let settled = false;
    const settle = async (tokens: number) => {
      if (settled) return;
      settled = true;
      await settleUsage(prisma, reservation, tokens).catch((err) => console.warn("chat: couldn't settle usage", err));
    };

    let text = "";
    let reasoning = "";
    let usage: { inputTokens: number; outputTokens: number; costUsd?: number; cachedTokens?: number } | null = null;
    let ttftMs: number | null = null;
    let finishReason: "stop" | "error" | "aborted" = "stop";
    let errorMessage: string | null = null;

    // The app only says that the model is thinking (then "Thinking complete"), never what it thinks.
    let thinkingShown = false;
    const showThinking = async () => {
      if (thinkingShown) return;
      thinkingShown = true;
      await send({ type: "thinking" });
    };

    try {
      await send({ type: "meta", conversationId: conv?.id ?? null, messageId: assistantMessageId, model: { id: model.id, name: model.displayName } });
      if (notices.length) await send({ type: "notice", notices });
      if (sources.length) await send({ type: "sources", sources });
      if (draft) await showThinking(); // two-step: the answer was worked out first
      for await (const event of events) {
        if (event.type === "text") {
          ttftMs ??= Date.now() - startedAt;
          text += event.text;
          await send({ type: "delta", text: event.text });
        } else if (event.type === "reasoning") {
          reasoning += event.text;
          await showThinking();
        } else if (event.type === "usage") {
          usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens, costUsd: event.costUsd, cachedTokens: event.cachedTokens };
        } else {
          finishReason = "error";
          errorMessage = event.message;
          break;
        }
      }
    } catch (err) {
      finishReason = upstream.signal.aborted ? "aborted" : "error";
      errorMessage = err instanceof Error ? err.message : String(err);
    }

    try {
      const produced = text.length > 0;
      // The reply's call, and for two-step Bangla the thinker's too: both count, for the user's allowance
      // and for costs (the row's tokens include the draft's; draftInputTokens/draftOutputTokens say how many).
      const replyIn = usage?.inputTokens ?? messages.reduce((n, m) => n + messageTokens(m), 0);
      const replyOut = usage?.outputTokens ?? estimateTokens(text + reasoning);
      const draftIn = draft ? (draft.usage?.inputTokens ?? draft.inputEstimate) : 0;
      const draftOut = draft ? (draft.usage?.outputTokens ?? estimateTokens(draft.text)) : 0;
      // The Code effort's image reading counts too.
      const readIn = readout ? (readout.usage?.inputTokens ?? readout.inputEstimate) : 0;
      const readOut = readout ? (readout.usage?.outputTokens ?? estimateTokens(readout.text)) : 0;
      const inputTokens = replyIn + draftIn + readIn;
      const outputTokens = replyOut + draftOut + readOut;
      // What the user is charged: all the tokens × the effort's multiplier (nothing when no reply came).
      const weighted = produced ? weightedTokens(inputTokens, outputTokens, multiplier) : 0;
      await settle(weighted);
      // Premium cost is real money: charge it whenever the provider reports usage.
      const costMicros = produced || usage ? computeCostMicros(serving.inputPriceMicros, serving.outputPriceMicros, inputTokens, outputTokens) : 0;
      // What we pay the provider (free models and keyless connections cost nothing).
      const pricingOf = (key: KeyCandidate, route: RouteCandidate) =>
        key.keyless ? { free: true, inputPriceMicros: null, outputPriceMicros: null } : route.pricing;
      const replyCost =
        produced || usage
          ? providerCost(pricingOf(answer.key, answer.route), replyIn, replyOut, usage?.costUsd)
          : { status: "FREE" as const, inputMicros: 0, outputMicros: 0 };
      const draftCost = draft ? providerCost(pricingOf(draft.key, draft.route), draftIn, draftOut, draft.usage?.costUsd) : null;
      const readCost = readout ? providerCost(pricingOf(readout.key, readout.route), readIn, readOut, readout.usage?.costUsd) : null;
      const parts = [replyCost, ...(draftCost ? [draftCost] : []), ...(readCost ? [readCost] : [])];
      const statuses = parts.map((p) => p.status);
      const cost = {
        status: statuses.includes("UNKNOWN") ? ("UNKNOWN" as const) : statuses.includes("KNOWN") ? ("KNOWN" as const) : ("FREE" as const),
        inputMicros: parts.reduce((n, p) => n + p.inputMicros, 0),
        outputMicros: parts.reduce((n, p) => n + p.outputMicros, 0),
      };
      const errorKind = finishReason === "aborted" ? "aborted" : produced ? null : errorMessage ? "stream_error" : "empty_reply";
      const finishedAt = new Date();
      const retention = new Date(now.getTime() + limits.retentionDays * 86_400_000);
      const inlineRows = conv && produced ? await storeInlineImages(files, user.id, inlineImages, retention) : [];
      // Files the model made (<aikhane-file> blocks): built now; stored with the reply in saved chats,
      // sent to the tab only in incognito (never stored). Guests can't get files.
      const fileBlocks =
        !isGuest && produced && finishReason !== "aborted"
          ? parseFileBlocks(text)
              .filter((b) => b.closed)
              .slice(0, MAX_FILES_PER_REPLY)
          : [];
      const made: Array<{ block: FileBlock; file?: BuiltFile; id?: string }> = [];
      if (fileBlocks.length) {
        const pdf = await pdfService(prisma, c.env.ENCRYPTION_KEY);
        for (const block of fileBlocks) {
          try {
            made.push({ block, file: await buildOutputFile(block, pdf) });
          } catch (err) {
            console.warn(`chat: couldn't make ${block.name}`, err instanceof Error ? err.message : err);
            made.push({ block });
          }
        }
      }
      const fileRows = conv ? await storeOutputFiles(files, user.id, made, retention) : [];

      await prisma.$transaction([
        ...(!conv
          ? [] // guest: the exchange isn't stored
          : produced
            ? [
                prisma.message.create({
                  data: {
                    id: userMessageId,
                    conversationId: conv.id,
                    role: "USER",
                    content,
                    createdAt: now,
                    attachments: inlineRows.length ? { create: inlineRows } : undefined,
                  },
                }),
                ...(attachmentIds.length
                  ? [
                      prisma.attachment.updateMany({
                        where: { id: { in: attachmentIds }, userId: user.id, messageId: null },
                        data: { messageId: userMessageId, draftId: null },
                      }),
                    ]
                  : []),
                prisma.message.create({
                  data: {
                    id: assistantMessageId,
                    conversationId: conv.id,
                    role: "ASSISTANT",
                    content: text,
                    reasoning: reasoning || null,
                    ...(sources.length ? { sources: sources.map((s) => ({ title: s.title, url: s.url })) } : {}),
                    modelId: model.id,
                    inputTokens,
                    outputTokens,
                    weightedTokens: weighted,
                    createdAt: finishedAt,
                    attachments: fileRows.length ? { create: fileRows } : undefined,
                  },
                }),
                prisma.conversation.update({ where: { id: conv.id }, data: { modelId: model.id, updatedAt: finishedAt } }),
              ]
            : isNewConversation
              ? [prisma.conversation.delete({ where: { id: conv.id } })]
              : []),
        prisma.requestLog.create({
          data: {
            ...logBase(),
            ...saverLog(),
            cachedTokens: usage?.cachedTokens ?? null,
            conversationId: conv?.id ?? null,
            identityQuestion: identityKind !== null,
            tool: searched ? "search" : null,
            toolSource: searchSource,
            providerId: answer.route.providerId,
            providerKeyId: answer.key.id,
            providerModelId: answer.route.providerModelId,
            upstreamModel: answer.route.upstreamModel,
            modelKey: modelKey(answer.route.upstreamModel),
            status: finishReason === "aborted" ? "ABORTED" : produced ? "OK" : "ERROR",
            errorCode: produced ? null : (errorMessage ?? "empty_reply").slice(0, 200),
            errorKind,
            attempts: readerAttempts.length + draftAttempts.length + emptyAttempts.length + answer.attempts.length,
            inputTokens,
            outputTokens,
            tokensEstimated: !usage || Boolean(draft && !draft.usage) || Boolean(readout && !readout.usage),
            effort: model.id,
            multiplier,
            weightedTokens: weighted,
            costMicros,
            inputCostMicros: cost.inputMicros,
            outputCostMicros: cost.outputMicros,
            costStatus: cost.status,
            latencyMs: finishedAt.getTime() - startedAt,
            ttftMs,
            language: bangla,
            banglaBroken: bangla && produced ? looksBroken(text, bangla) : null,
            ...(draft
              ? {
                  draftProviderId: draft.route.providerId,
                  draftUpstreamModel: draft.route.upstreamModel,
                  draftInputTokens: draftIn,
                  draftOutputTokens: draftOut,
                }
              : {}),
            ...(readout
              ? {
                  readerProviderId: readout.route.providerId,
                  readerUpstreamModel: readout.route.upstreamModel,
                  readerInputTokens: readIn,
                  readerOutputTokens: readOut,
                }
              : {}),
          },
        }),
        ...(readerAttempts.length + draftAttempts.length + emptyAttempts.length + answer.attempts.length
          ? [prisma.requestAttempt.createMany({ data: attemptRows([...readerAttempts, ...draftAttempts, ...emptyAttempts, ...answer.attempts]) })]
          : []),
      ]);
      if (produced) {
        await recordKeySuccess(prisma, answer.key, replyIn + replyOut, finishedAt, {
          providerModelId: answer.route.providerModelId,
          latencyMs: ttftMs ?? finishedAt.getTime() - startedAt,
        });
        if (draft) await recordKeySuccess(prisma, draft.key, draftIn + draftOut, finishedAt, { providerModelId: draft.route.providerModelId });
      }
      // The image reader worked even if the reply didn't.
      if (readout) await recordKeySuccess(prisma, readout.key, readIn + readOut, finishedAt, { providerModelId: readout.route.providerModelId });

      // The files, before "done": a stored file for saved chats, the bytes for incognito.
      for (const m of made) {
        if (!m.file) await send({ type: "file", name: m.block.name, note: "failed" });
        else if (m.id)
          await send({
            type: "file",
            name: m.block.name,
            attachment: { id: m.id, name: m.file.name, mime: m.file.mime, kind: m.file.kind, bytes: m.file.bytes.length, readable: "none", expired: false },
            note: m.file.note,
          });
        else
          await send({
            type: "file",
            name: m.block.name,
            inline: { name: m.file.name, mime: m.file.mime, bytes: m.file.bytes.length, data: toBase64(m.file.bytes) },
            note: m.file.note,
          });
      }

      // ON with summaries: the messages that just dropped off go into the chat's running summary, written
      // by a Fast model after the reply (the user doesn't wait for it, and it isn't charged to them).
      if (saving && saver.summaries && conv && produced && trimmed && trimmed.dropped > 0) {
        const left = turns.slice(0, Math.max(0, turns.length - (trimmed.historyCount - trimmed.dropped)));
        const fresh = left.filter((t) => t.at && (!conversation?.summaryUntil || t.at > conversation.summaryUntil));
        if (fresh.length) {
          // Runs after "done" is sent; the request (and its database connection) stays open until it's written.
          summaryJob = writeSummary(prisma, c.env.ENCRYPTION_KEY, {
            conversationId: conv.id,
            requestId,
            previous: conversation?.summary ?? null,
            turns: fresh,
          }).catch((err) => console.warn("chat: couldn't write the summary", err));
        }
      }

      if (produced) {
        // With the user's usage after this reply, so the app updates without a reload.
        const allowanceNow = usageInfo(plan, await loadWindows(prisma, user.id), new Date());
        await send({ type: "done", usage: { inputTokens, outputTokens }, weightedTokens: weighted, allowance: allowanceNow, finishReason });
      } else if (finishReason !== "aborted") {
        // The provider's error text stays in the request log (it can name the real model).
        await send({
          type: "error",
          code: "upstream_error",
          message: errorMessage ? "The reply stopped before it started. Try again." : "The model returned an empty reply. Try again.",
        });
      }
      // After the reply is out: provider-reported limits for the capacity view.
      await saveLimits([...readerAttempts, ...draftAttempts, ...emptyAttempts, ...answer.attempts]);
    } catch (err) {
      console.error("chat: failed to save the exchange", err);
      await send({ type: "error", code: "internal", message: "Your reply couldn't be saved." }).catch(() => {});
    } finally {
      await settle(0); // only if it wasn't settled above
      // Incognito: this message's files go as soon as the reply is done (nothing of the chat is kept).
      if (incognito && attached.length)
        await deleteFiles(prisma, files, user.id, attached).catch((err) => console.warn("chat: couldn't delete incognito files", err));
      if (summaryJob) void summaryJob.finally(() => markSaved());
      else markSaved();
    }
  });
});

/** A file in a message, as the model will get it. */
interface TurnFile {
  name: string;
  /** "PDF, 12 pages, 1.2 MB", "spreadsheet, 3 sheets, 40 KB"… */
  label: string;
  text: string | null;
  /** Why only the name is given: no readable text, unreadable type, deleted, or from too long ago. */
  note: "no_text" | "not_readable" | "expired" | "earlier" | null;
  cut?: { shown: number; total: number };
}

/** One message. `images` are data URLs; `hadImages` stays true when its images were dropped. */
interface Turn {
  role: "user" | "assistant";
  content: string;
  images: string[];
  hadImages: boolean;
  files: TurnFile[];
  /** When it was written (saved chats only). */
  at?: Date;
}

interface FileRow {
  id: string;
  name: string;
  mime: string;
  kind: string;
  bytes: number;
  parts: number | null;
  note: string | null;
  textChars: number | null;
  storageKey: string | null;
  expiresAt: Date | null;
}

const KIND_LABEL: Record<string, string> = {
  IMAGE: "image",
  DOCUMENT: "document",
  TEXT: "text file",
  SPREADSHEET: "spreadsheet",
  PRESENTATION: "presentation",
  ARCHIVE: "archive",
  AUDIO: "audio",
  VIDEO: "video",
  OTHER: "file",
};
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

function describeFile(a: FileRow): string {
  const type = a.mime === "application/pdf" ? "PDF" : (KIND_LABEL[a.kind] ?? "file");
  const unit = a.kind === "SPREADSHEET" ? "sheet" : a.kind === "PRESENTATION" ? "slide" : "page";
  return `${type}${a.parts ? `, ${a.parts} ${unit}${a.parts === 1 ? "" : "s"}` : ""}, ${fmtSize(a.bytes)}`;
}

/** An image attachment as a data URL for the model (null when the file is gone). */
async function imageUrl(
  store: FileStore | undefined,
  a: { mime: string; storageKey: string | null; expiresAt: Date | null; data?: Uint8Array | null },
): Promise<string | null> {
  if (a.expiresAt && a.expiresAt <= new Date()) return null;
  if (a.data) return `data:${a.mime};base64,${toBase64(a.data)}`;
  if (!a.storageKey || !store) return null;
  const object = await store.get(a.storageKey);
  return object ? `data:${a.mime};base64,${toBase64(new Uint8Array(await object.arrayBuffer()))}` : null;
}

/** Any other attachment as the model gets it: its text, or a note saying why only the name. */
async function fileForModel(store: FileStore | undefined, a: FileRow, withText: boolean, now: Date): Promise<TurnFile> {
  const base = { name: a.name, label: describeFile(a) };
  if (!a.storageKey || (a.expiresAt && a.expiresAt <= now)) return { ...base, text: null, note: "expired" };
  if (!withText) return { ...base, text: null, note: "earlier" };
  if (a.textChars && store) {
    const object = await store.get(textKey(a.storageKey));
    return object ? { ...base, text: await object.text(), note: null } : { ...base, text: null, note: "expired" };
  }
  return { ...base, text: null, note: a.note === "no_text" ? "no_text" : "not_readable" };
}

/** A signed-in user's last messages, with the images and files of the most recent ones. */
async function loadHistory(prisma: PrismaClient, store: FileStore | undefined, conversationId: string, now: Date): Promise<Turn[]> {
  const rows = (
    await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: HISTORY_LIMIT,
      select: {
        id: true,
        role: true,
        content: true,
        createdAt: true,
        attachments: {
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true, mime: true, kind: true, bytes: true, parts: true, note: true, textChars: true, storageKey: true, expiresAt: true },
        },
      },
    })
  ).reverse();
  const imageFrom = rows.length - IMAGE_HISTORY_MESSAGES;
  const fileFrom = rows.length - FILE_HISTORY_MESSAGES;
  // Images saved before object storage keep their bytes in the database.
  const legacyIds = rows.slice(Math.max(0, imageFrom)).flatMap((r) => r.attachments.filter((a) => a.kind === "IMAGE" && !a.storageKey).map((a) => a.id));
  const legacy = new Map(
    legacyIds.length
      ? (await prisma.attachment.findMany({ where: { id: { in: legacyIds } }, select: { id: true, data: true } })).map((a) => [a.id, a.data])
      : [],
  );
  return Promise.all(
    rows.map(async (r, i): Promise<Turn> => {
      const pictures = r.attachments.filter((a) => a.kind === "IMAGE");
      // A reply that is a picture made with Create image: the model only needs to know it happened.
      if (r.role === "ASSISTANT" && pictures.length) {
        return { role: "assistant", content: r.content || CREATED_IMAGE_NOTE, images: [], hadImages: false, files: [], at: r.createdAt };
      }
      const images =
        i >= imageFrom
          ? (await Promise.all(pictures.map((a) => imageUrl(store, { ...a, data: legacy.get(a.id) ?? null })))).filter((u): u is string => Boolean(u))
          : [];
      // A reply's files are the blocks in its own text: not sent again.
      const others =
        r.role === "ASSISTANT" ? [] : await Promise.all(r.attachments.filter((a) => a.kind !== "IMAGE").map((a) => fileForModel(store, a, i >= fileFrom, now)));
      return { role: r.role === "USER" ? "user" : "assistant", content: r.content, images, hadImages: pictures.length > 0, files: others, at: r.createdAt };
    }),
  );
}

/** Keeps images only in the last few user messages, and at most IMAGE_HISTORY_LIMIT of them (newest first). */
function keepRecentImages(turns: Turn[]) {
  turns.forEach((t, i) => {
    if (i < turns.length - IMAGE_HISTORY_MESSAGES || t.role !== "user") t.images = [];
  });
  let left = IMAGE_HISTORY_LIMIT;
  for (const t of [...turns].reverse()) {
    t.images = t.images.slice(0, left);
    left -= t.images.length;
  }
}

/**
 * Trims attached files' text to fit the model: this message's files share most of the budget (shorter
 * files keep all of their text), earlier files share the rest. A cut file of this message gets a notice.
 */
function fitFiles(turns: Turn[], current: Turn, budget: number, notices: ChatNotice[]) {
  const share = (list: TurnFile[], total: number) => {
    let left = total;
    let n = list.length;
    for (const f of [...list].sort((a, b) => a.text!.length - b.text!.length)) {
      const allow = Math.floor(left / n--);
      if (f.text!.length > allow) {
        f.cut = { shown: allow, total: f.text!.length };
        f.text = allow >= 200 ? f.text!.slice(0, allow) : null;
        if (!f.text) f.note = "earlier";
      }
      left -= f.text?.length ?? 0;
    }
    return left;
  };
  const now = current.files.filter((f) => f.text);
  const earlier = turns.flatMap((t) => t.files).filter((f) => f.text);
  const left = share(now, Math.floor(budget * (earlier.length ? 0.75 : 1)));
  share(earlier, Math.floor(budget * 0.25) + Math.max(0, left));
  for (const f of now) if (f.cut) notices.push({ code: "cut", file: f.name });
}

function fileBlock(f: TurnFile): string {
  const head = `${f.name} (${f.label})`;
  if (f.text) {
    const cut = f.cut
      ? `\n[Only the first ${f.cut.shown.toLocaleString("en-US")} of ${f.cut.total.toLocaleString("en-US")} characters of ${f.name} are included.]`
      : "";
    return `[Attached file: ${head}]\n${f.text}\n[End of ${f.name}]${cut}`;
  }
  switch (f.note) {
    case "expired":
      return `[The user attached ${head} earlier; the file has since been deleted.]`;
    case "earlier":
      return `[The user attached ${head} earlier in the conversation.]`;
    case "no_text":
      return `[Attached file: ${head}. It has no readable text (it may be a scanned image or empty).]`;
    default:
      return `[Attached file: ${head}. Its contents can't be read here; only its name is known.]`;
  }
}

/** Files first, then the user's words (models answer questions about a document better that way). */
function toChatMessage(t: Turn, current = false): ChatMessage {
  const imageNote = t.hadImages && !t.images.length ? (current ? IMAGE_SKIPPED_NOTE : IMAGE_NOTE) : "";
  const text = [...t.files.map(fileBlock), imageNote, t.content].filter(Boolean).join("\n\n");
  if (t.role !== "user" || !t.images.length) return { role: t.role, content: text };
  const parts: ContentPart[] = [
    ...(text ? [{ type: "text" as const, text }] : []),
    ...t.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
  ];
  return { role: "user", content: parts };
}

/**
 * Adds messages to a chat's running summary (the token saver, ON with summaries): one short call to the Fast
 * models, logged on the request that triggered it and never charged to the user.
 */
async function writeSummary(
  prisma: PrismaClient,
  encryptionKeyBase64: string,
  job: { conversationId: string; requestId: string; previous: string | null; turns: Turn[] },
) {
  const routes = await loadRoutes(prisma, "fast");
  if (!routes.length) return;
  const encryptionKey = await importEncryptionKey(encryptionKeyBase64);
  const opened = await openChatStream({
    routes,
    request: {
      messages: [
        { role: "system", content: SUMMARY_PROMPT },
        { role: "user", content: summaryInput(job.previous, job.turns) },
      ],
      maxTokens: 400,
    },
    decryptKey: (k) => decryptSecret(encryptionKey, k.encryptedKey),
    reporter: keyReporter(prisma),
  });
  if (!opened.ok) return;
  let text = "";
  let usage: { inputTokens: number; outputTokens: number } | null = null;
  for await (const e of opened.events) {
    if (e.type === "text") text += e.text;
    else if (e.type === "usage") usage = { inputTokens: e.inputTokens, outputTokens: e.outputTokens };
    else if (e.type === "error") return;
  }
  const summary = text.trim().slice(0, 2_000);
  if (!summary) return;
  const until = job.turns.reduce((latest, t) => (t.at && t.at > latest ? t.at : latest), new Date(0));
  await prisma.$transaction([
    prisma.conversation.update({ where: { id: job.conversationId }, data: { summary, summaryUntil: until } }),
    prisma.requestLog.update({
      where: { id: job.requestId },
      data: { summaryInputTokens: usage?.inputTokens ?? null, summaryOutputTokens: usage?.outputTokens ?? null },
    }),
  ]);
}

/** Cloudflare Browser Run for PDFs: the account and token Create image uses (null when not set up). */
async function pdfService(prisma: PrismaClient, encryptionKey: string): Promise<PdfService | null> {
  const [state, keys] = await Promise.all([getToolsSettings(prisma), getToolKeys(prisma, encryptionKey)]);
  const accountId = state.settings.image.accountId.trim();
  return accountId && keys.cloudflareToken ? { accountId, token: keys.cloudflareToken, baseUrl: state.settings.image.baseUrl } : null;
}

/** The files a reply made, stored like attachments (kept for the retention period) and linked to it. */
async function storeOutputFiles(store: FileStore | undefined, userId: string, made: Array<{ file?: BuiltFile; id?: string }>, expiresAt: Date) {
  const rows = [];
  for (const m of made) {
    if (!m.file) continue;
    const id = crypto.randomUUID();
    const row = { id, userId, name: m.file.name, mime: m.file.mime, kind: m.file.kind, bytes: m.file.bytes.length, expiresAt };
    if (store) {
      const key = fileKey(userId, id);
      await store.put(key, m.file.bytes, { httpMetadata: { contentType: m.file.mime } });
      rows.push({ ...row, storageKey: key });
    } else rows.push({ ...row, data: new Uint8Array(m.file.bytes) }); // no object storage configured: keep it in the database
    m.id = id;
  }
  return rows;
}

/** Removes uploaded files (and their extracted text) from storage and the database. */
async function deleteFiles(prisma: PrismaClient, store: FileStore | undefined, userId: string, rows: Array<{ id: string; storageKey: string | null }>) {
  const keys = rows.flatMap((r) => (r.storageKey ? [r.storageKey, textKey(r.storageKey)] : []));
  if (store && keys.length) await store.delete(keys);
  await prisma.attachment.deleteMany({ where: { id: { in: rows.map((r) => r.id) }, userId, messageId: null } });
}

/** Images an API client sent inline (signed-in): stored like uploaded files, linked to the message. */
async function storeInlineImages(store: FileStore | undefined, userId: string, urls: string[], expiresAt: Date) {
  return Promise.all(
    urls.map(async (url, i) => {
      const mime = url.slice(5, url.indexOf(";"));
      const binary = atob(url.slice(url.indexOf(",") + 1));
      const data = new Uint8Array(binary.length);
      for (let j = 0; j < binary.length; j++) data[j] = binary.charCodeAt(j);
      const id = crypto.randomUUID();
      const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
      const row = { id, userId, name: `image-${i + 1}.${ext}`, mime, kind: "IMAGE" as const, bytes: data.length, expiresAt };
      if (!store) return { ...row, data }; // no object storage configured: keep it in the database
      const key = fileKey(userId, id);
      await store.put(key, data, { httpMetadata: { contentType: mime } });
      return { ...row, storageKey: key };
    }),
  );
}

function makeTitle(content: string): string {
  const firstLine =
    content
      .split("\n")
      .find((line) => line.trim())
      ?.trim() ?? "New chat";
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
}
