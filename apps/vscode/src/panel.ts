/**
 * The AiKhane panel: the Code workspace in the sidebar. Signed out, it offers Sign in; signed in, it shows the Code
 * chats (the same ones as on the website) and the chat itself.
 *
 * Every message goes to the coding agent: a reply can carry actions (read, search, edit, run…). The panel runs them
 * (agent/runner.ts), sends the results back, and goes on until a reply has no actions, the person rejects
 * something or presses Stop, or 25 steps have passed (then Continue). How edits happen is the mode: Ask before
 * edits, Edit automatically, or Plan (read only). Code blocks in replies can still be copied, inserted or applied.
 */
import * as vscode from "vscode";
import { ApiError, type Api } from "./api.ts";
import type { Auth } from "./auth.ts";
import { buildMessage, fileContext, isSecretFile, selectionContext, type ContextItem } from "./context.ts";
import { editorName, serverUrl } from "./environment.ts";
import type { AgentMode, ActionStatus, ChatListItem, FromPanel, ModelOption, PanelState, UiMessage, UiPart, UsageWindow } from "./protocol.ts";
import { AgentRunner, type ActionState } from "./agent/runner.ts";
import { describeProject } from "./agent/workspace.ts";
import {
  actionTitle,
  AGENT_MODES,
  AGENT_STEP_LIMIT,
  formatResults,
  RESULTS_MAX_CHARS,
  parseAgentReply,
  parseResults,
  visibleUserText,
  type ActionResult,
  type ResultStatus,
} from "@repo/shared/agent";

const MODEL_KEY = "aikhane.model";
const MODE_KEY = "aikhane.agentMode";
const SHOWN_STATUS: Record<ResultStatus, ActionStatus> = { ok: "done", failed: "failed", rejected: "rejected", skipped: "skipped", denied: "denied" };
const MAX_MESSAGE = 32_000;

type ChatEvent =
  | { type: "meta"; conversationId: string | null }
  | { type: "thinking" }
  | { type: "delta"; text: string }
  | { type: "done"; allowance?: UsageWindow[] }
  | { type: "error"; message: string }
  | { type: "other" };

interface Message extends Omit<UiMessage, "index" | "parts"> {
  /** The code this reply was about, so its code can be applied there. */
  target?: ContextItem["target"];
  /** Agent replies run here: each action's state, in order. */
  actions?: ActionState[];
}

/** Results not sent yet (the run stopped, was rejected or paused), with notes about what the person did since. */
interface Pending {
  results: ActionResult[];
  task: string;
  notes: string[];
}

interface Me {
  user: { name: string; email: string };
  usage: UsageWindow[];
  /** Devices this sign-in signed out (the 3-device limit), told once. */
  signedOutDevices?: Array<{ browser: string | null; os: string | null; city: string | null; country: string | null }>;
}

export class CodePanel implements vscode.WebviewViewProvider {
  static readonly viewId = "aikhane.panel";
  private view?: vscode.WebviewView;
  private me: Me | null = null;
  private models: ModelOption[] = [];
  private modelId = "smart";
  private chats: ChatListItem[] = [];
  private showChats = false;
  private chat: { id: string | null; title: string; messages: Message[] } = { id: null, title: "New chat", messages: [] };
  private chips: ContextItem[] = [];
  private abort: AbortController | null = null;
  private draft: string | null = null;
  private error: string | null = null;
  private loaded = false;
  private postTimer: NodeJS.Timeout | null = null;
  /** Proposed file contents for the diff view (aikhane-proposed:…?key). */
  private readonly proposals = new Map<string, string>();
  private agentMode: AgentMode = "ask";
  readonly agent = new AgentRunner(() => this.postSoon());
  /** Results not sent yet (the run stopped, was rejected or paused): they go before the next message. */
  private pendingResults: Pending | null = null;
  /** What the person did since (undid a change…), for the model with the next message. */
  private notes: string[] = [];
  /** The person's latest request, repeated with results (early messages can drop out of the model's view). */
  private task = "";
  private steps = 0;
  private paused = false;
  private planReady = false;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly api: Api,
    private readonly auth: Auth,
  ) {
    this.modelId = ctx.globalState.get<string>(MODEL_KEY) ?? "smart";
    const mode = ctx.globalState.get<string>(MODE_KEY);
    if (mode && (AGENT_MODES as readonly string[]).includes(mode)) this.agentMode = mode as AgentMode;
    auth.onDidChange(async () => {
      this.loaded = false;
      if (!(await auth.signedIn())) this.reset();
      await this.refresh();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, "dist")] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((m: FromPanel) => void this.onMessage(m));
    view.onDidChangeVisibility(() => view.visible && void (this.loaded ? this.refreshUsage() : this.refresh()));
  }

  /** Opens the panel (and the sidebar it's in). */
  async reveal(): Promise<void> {
    await vscode.commands.executeCommand(`${CodePanel.viewId}.focus`);
  }

  proposal(key: string): string {
    return this.proposals.get(key) ?? "";
  }

  private reset() {
    this.stop();
    this.me = null;
    this.chats = [];
    this.chips = [];
    this.chat = { id: null, title: "New chat", messages: [] };
    this.showChats = false;
    this.error = null;
    this.clearRun();
  }

  private stop() {
    this.abort?.abort();
    this.agent.stopWaiting();
  }

  /** Another chat: the last run's results, notes and Undo all belong to the one before. */
  private clearRun() {
    this.pendingResults = null;
    this.notes = [];
    this.paused = false;
    this.planReady = false;
    this.steps = 0;
    this.agent.changes.startRun();
  }

  /** The chat as the panel shows it: results-only messages left out, agent replies as text and action cards. */
  private shownMessages(): UiMessage[] {
    const all = this.chat.messages;
    const out: UiMessage[] = [];
    all.forEach((m, index) => {
      const { target, actions, ...rest } = m;
      if (m.role === "user") {
        const text = visibleUserText(m.content);
        if (text !== null) out.push({ ...rest, index, content: text });
        return;
      }
      const parsed = parseAgentReply(m.content);
      if (!parsed.actions.length && !parsed.partial) {
        out.push({ ...rest, index, canApply: Boolean(target) && !m.streaming });
        return;
      }
      // An older chat: each action's result is in the message after the reply.
      const next = all[index + 1];
      const saved = actions ? null : (parseResults(next?.role === "user" ? next.content : "")?.statuses ?? []);
      let k = 0;
      const parts: UiPart[] = parsed.parts.map((p): UiPart => {
        if (p.kind === "text") return p;
        const i = k++;
        const live = actions?.[i];
        const { verb, target: what } = actionTitle(p.action);
        const status: ActionStatus = live?.status ?? (saved?.[i] ? SHOWN_STATUS[saved[i]!] : "unknown");
        return {
          kind: "action",
          id: live?.id ?? null,
          type: p.action.type,
          verb,
          target: what,
          status,
          detail: live?.detail,
          output: live?.output,
          buttons: live?.buttons,
          prompt: live?.prompt,
          risky: live?.risky,
        };
      });
      out.push({ ...rest, index, content: "", parts });
    });
    return out;
  }

  /** Usage again (it changes on the website too, and when a limit resets), for the notice near a limit. */
  private async refreshUsage(): Promise<void> {
    if (!this.me) return;
    try {
      this.me = { ...this.me, usage: (await this.api.request<Me>("/api/me")).usage };
      this.post();
    } catch {
      // the next reply or visit brings it
    }
  }

  async refresh(): Promise<void> {
    if ((await this.auth.signedIn()) && !this.loaded) {
      try {
        const [me, models] = await Promise.all([this.api.request<Me>("/api/me"), this.api.request<{ models: ModelOption[] }>("/api/models")]);
        this.me = me;
        // Connecting this editor signed out another device (the 3-device limit): say which, once.
        if (me.signedOutDevices?.length) {
          const which = me.signedOutDevices
            .map((d) => [[d.browser, d.os].filter(Boolean).join(" on ") || "A device", d.city].filter(Boolean).join(", "))
            .join("; ");
          void vscode.window.showInformationMessage(`AiKhane: signed in. To stay within 3 devices, this signed out ${which}.`);
        }
        this.models = models.models.map((m) => ({ id: m.id, name: m.name, description: m.description, locked: m.locked, unavailable: m.unavailable }));
        const usable = (id: string) => this.models.some((m) => m.id === id && !m.locked && !m.unavailable);
        if (!usable(this.modelId)) this.modelId = usable("smart") ? "smart" : (this.models.find((m) => !m.locked && !m.unavailable)?.id ?? "smart");
        await this.loadChats();
        this.loaded = true;
        this.error = null;
      } catch (err) {
        this.error = (err as Error).message;
      }
    }
    this.post();
  }

  private async loadChats() {
    const list = await this.api.request<{ conversations: Array<{ id: string; title: string; updatedAt: string }> }>("/api/conversations?mode=code");
    this.chats = list.conversations.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }));
    const current = this.chats.find((c) => c.id === this.chat.id);
    if (current) this.chat.title = current.title;
  }

  private state(): PanelState | null {
    const editor = editorName();
    const user = this.me?.user ?? this.auth.user();
    if (!user) return { view: "signedOut", editor, waiting: this.auth.waiting, notice: this.auth.notice };
    const draft = this.draft;
    this.draft = null;
    return {
      view: "signedIn",
      editor,
      user,
      usage: this.me?.usage ?? [],
      models: this.models,
      modelId: this.modelId,
      chats: this.chats,
      showChats: this.showChats,
      chat: { id: this.chat.id, title: this.chat.title, messages: this.shownMessages() },
      chips: this.chips.map(({ id, kind, label }) => ({ id, kind, label })),
      agentMode: this.agentMode,
      run: {
        paused: this.paused && !this.abort,
        planReady: this.planReady && !this.abort,
        changed: this.abort ? [] : this.agent.changes.changedFiles.map((f) => f.rel),
      },
      busy: Boolean(this.abort),
      draft,
      error: this.error,
      canRetry: Boolean(this.error) && !this.loaded,
    };
  }

  private post() {
    if (this.postTimer) clearTimeout(this.postTimer);
    this.postTimer = null;
    const state = this.state();
    if (state && this.view) void this.view.webview.postMessage({ type: "state", state });
  }

  /** While a reply streams: at most ~20 updates a second. */
  private postSoon() {
    this.postTimer ??= setTimeout(() => this.post(), 50);
  }

  /** From a command (Ask about this, Explain this file, Fix this problem): attach, and maybe send. */
  async attach(item: ContextItem, send?: string): Promise<void> {
    await this.reveal();
    if (!(await this.auth.signedIn())) {
      void vscode.window.showInformationMessage("Sign in to AiKhane first (in the AiKhane panel).");
      return;
    }
    this.showChats = false;
    this.chips = [...this.chips.filter((c) => c.target.uri !== item.target.uri || c.kind !== item.kind), item];
    if (send) await this.send(send);
    else this.post();
  }

  /** The composer's +: the selected code, the current file, or a file from the workspace. */
  private async addContext(): Promise<void> {
    // The panel has focus, so "current" is the editor the person was last in.
    const editor = vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === "file");
    type Choice = vscode.QuickPickItem & { take: () => Promise<ContextItem | null | undefined> | ContextItem | null };
    const choices: Choice[] = [];
    if (editor && !editor.selection.isEmpty) {
      const s = editor.selection;
      const lines = s.start.line === s.end.line ? `line ${s.start.line + 1}` : `lines ${s.start.line + 1}-${s.end.line + 1}`;
      choices.push({
        label: "$(selection) Selected code",
        description: `${vscode.workspace.asRelativePath(editor.document.uri)}, ${lines}`,
        take: () => selectionContext(editor),
      });
    }
    if (editor) {
      choices.push({
        label: "$(file) Current file",
        description: vscode.workspace.asRelativePath(editor.document.uri),
        take: () => fileContext(editor.document),
      });
    }
    choices.push({ label: "$(search) Choose a file…", description: "from this workspace", take: () => this.chooseFile() });
    const choice = await vscode.window.showQuickPick(choices, { placeHolder: "Add to your message" });
    if (!choice) return;
    try {
      const item = await choice.take();
      if (item) await this.attach(item);
    } catch {
      void vscode.window.showWarningMessage("AiKhane can only read text files.");
    }
  }

  private async chooseFile(): Promise<ContextItem | null> {
    let uri: vscode.Uri | undefined;
    if (vscode.workspace.workspaceFolders?.length) {
      const found = await vscode.workspace.findFiles("**/*", "**/{node_modules,.git,dist,build,out,.next,coverage,.turbo,.wrangler}/**", 5000);
      // Secret files (.env, keys…) aren't offered at all.
      const files = found.filter((u) => !isSecretFile(u.fsPath)).map((u) => ({ label: vscode.workspace.asRelativePath(u), uri: u }));
      files.sort((a, b) => a.label.localeCompare(b.label));
      uri = (await vscode.window.showQuickPick(files, { placeHolder: "Search for a file", matchOnDescription: true }))?.uri;
    } else {
      uri = (await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Add to AiKhane" }))?.[0];
    }
    return uri ? fileContext(await vscode.workspace.openTextDocument(uri)) : null;
  }

  newChat() {
    this.stop();
    this.clearRun();
    this.chat = { id: null, title: "New chat", messages: [] };
    this.chips = [];
    this.showChats = false;
    this.error = null;
    this.post();
  }

  toggleChats(show?: boolean) {
    this.showChats = show ?? !this.showChats;
    if (this.showChats)
      void this.loadChats().then(
        () => this.post(),
        () => this.post(),
      );
    this.post();
  }

  private async onMessage(m: FromPanel) {
    switch (m.type) {
      case "ready":
        return this.refresh();
      case "refreshUsage":
        return this.refreshUsage();
      case "addContext":
        return this.addContext();
      case "signIn":
        return this.auth.signIn();
      case "enterCode":
        return this.auth.enterCode();
      case "send":
        return this.send(m.text);
      case "stop":
        return this.stop();
      case "agentMode":
        this.agentMode = m.mode;
        await this.ctx.globalState.update(MODE_KEY, m.mode);
        return this.post();
      case "action": {
        const note = await this.agent.press(m.id, m.op);
        if (note) this.notes.push(note);
        return this.post();
      }
      case "continue":
        this.steps = 0;
        return this.send("");
      case "startPlan":
        this.agentMode = m.mode;
        await this.ctx.globalState.update(MODE_KEY, m.mode);
        return this.send("Go ahead with the plan.");
      case "retry":
        this.error = null;
        this.post();
        return this.refresh();
      case "reviewChanges":
        return this.agent.changes.reviewRun();
      case "undoAll": {
        const files = await this.agent.changes.undoRun();
        if (files?.length) {
          this.agent.markUndone(files);
          this.notes.push(`The user undid all your changes from the last run (${files.join(", ")}); those files are back to how they were before it.`);
        }
        return this.post();
      }
      case "model":
        this.modelId = m.id;
        await this.ctx.globalState.update(MODEL_KEY, m.id);
        return this.post();
      case "newChat":
        return this.newChat();
      case "toggleChats":
        return this.toggleChats(m.show);
      case "openChat":
        return this.openChat(m.id);
      case "deleteChat":
        return this.deleteChat(m.id);
      case "removeChip":
        this.chips = this.chips.filter((c) => c.id !== m.id);
        return this.post();
      case "copy":
        await vscode.env.clipboard.writeText(m.code);
        void vscode.window.setStatusBarMessage("AiKhane: copied", 2000);
        return;
      case "insert":
        return this.insert(m.code);
      case "apply":
        return this.apply(m.code, m.messageIndex);
      case "openWebsite":
        // A page on AiKhane's site only (e.g. /upgrade?model=code from a locked effort).
        return void vscode.env.openExternal(vscode.Uri.parse(`${serverUrl()}${m.path && /^\/(?!\/)/.test(m.path) ? m.path : "/code"}`));
      case "openLink":
        if (/^https?:\/\//i.test(m.url)) void vscode.env.openExternal(vscode.Uri.parse(m.url));
        return;
    }
  }

  /**
   * The person's message (with what's attached), or "" to send only waiting results (Continue). Then the agent
   * loop: a reply, its actions, their results as the next message, until it's done, stopped or paused.
   */
  async send(text: string): Promise<void> {
    if (this.abort) return;
    const items = this.chips;
    const own = buildMessage(text, items);
    if (own.length > MAX_MESSAGE) {
      this.error = "That's too long for one message. Remove an attached file or select less code.";
      return this.post();
    }
    // Results waiting from the last run (and what the person did since) go first, fitted into the room left.
    const notes = [...(this.pendingResults?.notes ?? []), ...this.notes];
    const carried: Pending | null =
      this.pendingResults?.results.length || notes.length ? { ...(this.pendingResults ?? { results: [], task: "" }), notes } : null;
    if (!own && !carried) return;
    const room = Math.min(RESULTS_MAX_CHARS, MAX_MESSAGE - (own ? own.length + 2 : 0));
    const before = carried ? formatResults(carried.results, carried.task, carried.notes, room) : null;
    const content = before && own ? `${before}\n\n${own}` : (before ?? own);
    if (content.length > MAX_MESSAGE) {
      this.error = "That's too long for one message. Remove an attached file or select less code.";
      return this.post();
    }
    this.error = null;
    this.pendingResults = null;
    this.notes = [];
    this.paused = false;
    this.planReady = false;
    if (own) {
      // A new request: its own step count and its own Undo all.
      this.task = text.trim() || own.slice(0, 500);
      this.steps = 0;
      this.agent.changes.startRun();
    }
    this.chips = [];
    this.showChats = false;
    const abort = (this.abort = new AbortController());
    // This run's chat: if the person opens another one (or a new one), the run leaves the panel's state alone.
    const chat = this.chat;
    const moved = () => this.chat !== chat;
    let project: string | undefined;
    try {
      project = await describeProject(this.agent.servers.runningCommands());
    } catch {
      project = undefined;
    }
    let next = content;
    /** What `next` carries, kept for the next message if it isn't sent. */
    let current = carried;
    let target = items.find((i) => i.target)?.target;
    try {
      for (;;) {
        if (moved()) break;
        const step = await this.step(next, abort, target, project);
        if (moved()) break;
        if (step === "limit") {
          // Not sent. The person's message goes back in the box; results wait for the next message.
          if (next === content && own) {
            this.chips = items;
            this.draft = text;
          }
          this.pendingResults = current;
          break;
        }
        if (!step) {
          // Failed or stopped before the reply was saved: keep the results for the next message.
          this.pendingResults = current;
          break;
        }
        target = undefined; // only the first reply is about the attached code
        this.steps++;
        const parsed = parseAgentReply(step.content);
        if (!parsed.actions.length) {
          if (this.agentMode === "plan" && step.content.trim()) this.planReady = true;
          break;
        }
        step.actions = this.agent.prepare(parsed.actions.length);
        this.postSoon();
        const { results, halted } = await this.agent.execute(parsed.actions, step.actions, this.agentMode, abort.signal);
        if (moved()) break;
        current = { results, task: this.task, notes: this.takeNotes() };
        next = formatResults(current.results, current.task, current.notes);
        if (halted || abort.signal.aborted) {
          this.pendingResults = current;
          break;
        }
        if (this.steps >= AGENT_STEP_LIMIT) {
          this.pendingResults = current;
          this.paused = true;
          break;
        }
      }
    } finally {
      if (this.abort === abort) this.abort = null;
      await this.loadChats().catch(() => {});
      this.post();
    }
  }

  private takeNotes(): string[] {
    const notes = this.notes;
    this.notes = [];
    return notes;
  }

  /** One request and its streamed reply. null: it failed or was stopped; "limit": a usage limit refused it. */
  private async step(
    content: string,
    abort: AbortController,
    target: ContextItem["target"] | undefined,
    project: string | undefined,
  ): Promise<Message | null | "limit"> {
    const asked: Message = { role: "user", content };
    const reply: Message = { role: "assistant", content: "", streaming: true, target };
    // This chat, even if the person opens another one meanwhile.
    const chat = this.chat;
    chat.messages.push(asked, reply);
    this.post();
    try {
      await this.api.chat<ChatEvent>(
        {
          mode: "code",
          modelId: this.modelId,
          content,
          agent: { mode: this.agentMode, ...(project ? { project } : {}) },
          ...(chat.id ? { conversationId: chat.id } : {}),
        },
        abort.signal,
        (e) => {
          if (e.type === "meta" && e.conversationId) chat.id = e.conversationId;
          else if (e.type === "thinking") reply.thinking = true;
          else if (e.type === "delta") {
            reply.thinking = false;
            reply.content += e.text;
          } else if (e.type === "done" && e.allowance && this.me) this.me.usage = e.allowance;
          else if (e.type === "error") reply.error = e.message;
          this.postSoon();
        },
      );
      return reply.error ? null : reply;
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        if (!reply.content) reply.error = "Stopped.";
        return null;
      }
      if (err instanceof ApiError && err.code === "limit_reached") {
        // The notice above the message box says which limit and when it resets.
        this.limitReached(err.details);
        const at = chat.messages.indexOf(asked);
        if (at >= 0) chat.messages.splice(at, 2);
        return "limit";
      }
      reply.error = err instanceof ApiError ? err.message : `Something went wrong: ${(err as Error).message}`;
      return null;
    } finally {
      reply.streaming = false;
      reply.thinking = false;
    }
  }

  private limitReached(details: Record<string, unknown>) {
    const kind = details.window === "WEEKLY" || details.window === "FIVE_HOUR" ? details.window : null;
    if (!this.me || !kind) return;
    const resetsAt = typeof details.resetsAt === "string" ? details.resetsAt : null;
    const others = this.me.usage.filter((w) => w.kind !== kind);
    this.me = { ...this.me, usage: [...others, { kind, percentUsed: 100, resetsAt }] };
  }

  private async openChat(id: string) {
    try {
      const r = await this.api.request<{ conversation: { id: string; title: string }; messages: Array<{ role: "user" | "assistant"; content: string }> }>(
        `/api/conversations/${encodeURIComponent(id)}`,
      );
      this.stop();
      this.clearRun();
      this.chat = { id: r.conversation.id, title: r.conversation.title, messages: r.messages.map((m) => ({ role: m.role, content: m.content })) };
      this.chips = [];
      this.showChats = false;
      this.error = null;
    } catch (err) {
      this.error = (err as Error).message;
    }
    this.post();
  }

  private async deleteChat(id: string) {
    const title = this.chats.find((c) => c.id === id)?.title ?? "this chat";
    const pick = await vscode.window.showWarningMessage(`Delete "${title}"? It's deleted on the AiKhane website too.`, { modal: true }, "Delete");
    if (pick !== "Delete") return;
    try {
      await this.api.request(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (this.chat.id === id) this.chat = { id: null, title: "New chat", messages: [] };
      await this.loadChats();
    } catch (err) {
      this.error = (err as Error).message;
    }
    this.post();
  }

  /** The editor to put code into: the active one, or the one visible beside the panel. */
  private targetEditor(): vscode.TextEditor | undefined {
    return vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors[0];
  }

  private async insert(code: string) {
    const editor = this.targetEditor();
    if (!editor) {
      await vscode.env.clipboard.writeText(code);
      void vscode.window.showInformationMessage("No file is open, so the code was copied instead.");
      return;
    }
    await editor.edit((b) => b.replace(editor.selection, code));
    await vscode.window.showTextDocument(editor.document, editor.viewColumn);
  }

  /** Shows the change as a diff, then applies it if the person says so. */
  private async apply(code: string, messageIndex: number) {
    const target = this.chat.messages[messageIndex]?.target;
    if (!target) return this.insert(code);
    const uri = vscode.Uri.parse(target.uri);
    const doc = await vscode.workspace.openTextDocument(uri);
    let range: vscode.Range;
    if (target.range) {
      range = new vscode.Range(...target.range);
      // The file may have changed since: find the code where it is now.
      if (doc.getText(range) !== target.original) {
        const at = doc.getText().indexOf(target.original);
        if (at === -1) {
          void vscode.window.showWarningMessage("That code has changed since you asked, so the reply can't be applied there. Use Insert instead.");
          return;
        }
        range = new vscode.Range(doc.positionAt(at), doc.positionAt(at + target.original.length));
      }
    } else range = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));

    const text = doc.getText();
    const proposed = text.slice(0, doc.offsetAt(range.start)) + code + text.slice(doc.offsetAt(range.end));
    const key = `${Date.now()}`;
    this.proposals.set(key, proposed);
    if (this.proposals.size > 10) this.proposals.delete(this.proposals.keys().next().value!);
    const name = uri.path.split("/").pop() ?? "file";
    await vscode.commands.executeCommand(
      "vscode.diff",
      uri,
      vscode.Uri.from({ scheme: "aikhane-proposed", path: uri.path, query: key }),
      `${name} ↔ AiKhane's change`,
      {
        preview: true,
      },
    );
    const pick = await vscode.window.showInformationMessage(`Apply AiKhane's change to ${name}?`, "Apply", "Discard");
    if (pick !== "Apply") return;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, range, code);
    if (await vscode.workspace.applyEdit(edit)) {
      await vscode.window.showTextDocument(doc, { preview: false });
      void vscode.window.setStatusBarMessage(`AiKhane: applied to ${name} (Ctrl+Z to undo)`, 4000);
    }
  }

  private html(webview: vscode.Webview): string {
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, "dist", name));
    const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${asset("webview.css")}">
<title>AiKhane</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${asset("webview.js")}"></script>
</body>
</html>`;
  }
}
