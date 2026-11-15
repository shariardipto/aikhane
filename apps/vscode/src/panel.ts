/**
 * The AiKhane panel: the Code workspace in the sidebar. Signed out, it offers Sign in; signed in, it shows the plan
 * and usage, the Code chats (the same ones as on the website), and the chat itself. Replies stream in; code in a
 * reply can be copied, inserted at the cursor, or applied to the code it was asked about (shown as a diff first).
 */
import * as vscode from "vscode";
import { ApiError, type Api } from "./api.ts";
import type { Auth } from "./auth.ts";
import { buildMessage, type ContextItem } from "./context.ts";
import { editorName, serverUrl } from "./environment.ts";
import type { ChatListItem, FromPanel, ModelOption, PanelState, UiMessage, UsageWindow } from "./protocol.ts";

const MODEL_KEY = "aikhane.model";
const MAX_MESSAGE = 32_000;

type ChatEvent =
  | { type: "meta"; conversationId: string | null }
  | { type: "thinking" }
  | { type: "delta"; text: string }
  | { type: "done"; allowance?: UsageWindow[] }
  | { type: "error"; message: string }
  | { type: "other" };

interface Message extends UiMessage {
  /** The code this reply was about, so its code can be applied there. */
  target?: ContextItem["target"];
}

interface Me {
  user: { name: string; email: string };
  plan: { name: string };
  usage: UsageWindow[];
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

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly api: Api,
    private readonly auth: Auth,
  ) {
    this.modelId = ctx.globalState.get<string>(MODEL_KEY) ?? "smart";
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
    view.onDidChangeVisibility(() => view.visible && void this.refresh());
  }

  /** Opens the panel (and the sidebar it's in). */
  async reveal(): Promise<void> {
    await vscode.commands.executeCommand(`${CodePanel.viewId}.focus`);
  }

  proposal(key: string): string {
    return this.proposals.get(key) ?? "";
  }

  private reset() {
    this.abort?.abort();
    this.me = null;
    this.chats = [];
    this.chips = [];
    this.chat = { id: null, title: "New chat", messages: [] };
    this.showChats = false;
    this.error = null;
  }

  async refresh(): Promise<void> {
    if ((await this.auth.signedIn()) && !this.loaded) {
      try {
        const [me, models] = await Promise.all([this.api.request<Me>("/api/me"), this.api.request<{ models: ModelOption[] }>("/api/models")]);
        this.me = me;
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
      plan: this.me?.plan.name ?? "",
      usage: this.me?.usage ?? [],
      models: this.models,
      modelId: this.modelId,
      chats: this.chats,
      showChats: this.showChats,
      chat: {
        id: this.chat.id,
        title: this.chat.title,
        messages: this.chat.messages.map(({ target, ...m }) => ({ ...m, canApply: Boolean(target) && m.role === "assistant" && !m.streaming })),
      },
      chips: this.chips.map(({ id, kind, label }) => ({ id, kind, label })),
      busy: Boolean(this.abort),
      draft,
      error: this.error,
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

  newChat() {
    this.abort?.abort();
    this.chat = { id: null, title: "New chat", messages: [] };
    this.chips = [];
    this.showChats = false;
    this.error = null;
    this.post();
  }

  toggleChats(show?: boolean) {
    this.showChats = show ?? !this.showChats;
    if (this.showChats) void this.loadChats().then(() => this.post(), () => this.post());
    this.post();
  }

  private async onMessage(m: FromPanel) {
    switch (m.type) {
      case "ready":
        return this.refresh();
      case "signIn":
        return this.auth.signIn();
      case "enterCode":
        return this.auth.enterCode();
      case "send":
        return this.send(m.text);
      case "stop":
        this.abort?.abort();
        return;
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
        return void vscode.env.openExternal(vscode.Uri.parse(`${serverUrl()}${m.path ?? "/code"}`));
      case "openLink":
        if (/^https?:\/\//i.test(m.url)) void vscode.env.openExternal(vscode.Uri.parse(m.url));
        return;
    }
  }

  async send(text: string): Promise<void> {
    if (this.abort) return;
    const items = this.chips;
    const content = buildMessage(text, items);
    if (!content) return;
    if (content.length > MAX_MESSAGE) {
      this.error = "That's too long for one message. Remove an attached file or select less code.";
      return this.post();
    }
    this.error = null;
    const reply: Message = { role: "assistant", content: "", streaming: true, target: items.find((i) => i.target)?.target };
    this.chat.messages.push({ role: "user", content }, reply);
    this.chips = [];
    this.showChats = false;
    const abort = (this.abort = new AbortController());
    this.post();
    try {
      await this.api.chat<ChatEvent>(
        { mode: "code", modelId: this.modelId, content, ...(this.chat.id ? { conversationId: this.chat.id } : {}) },
        abort.signal,
        (e) => {
          if (e.type === "meta" && e.conversationId) this.chat.id = e.conversationId;
          else if (e.type === "thinking") reply.thinking = true;
          else if (e.type === "delta") {
            reply.thinking = false;
            reply.content += e.text;
          } else if (e.type === "done" && e.allowance && this.me) this.me.usage = e.allowance;
          else if (e.type === "error") reply.error = e.message;
          this.postSoon();
        },
      );
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        if (!reply.content) reply.error = "Stopped.";
      } else reply.error = err instanceof ApiError ? err.message : `Something went wrong: ${(err as Error).message}`;
    } finally {
      reply.streaming = false;
      reply.thinking = false;
      if (this.abort === abort) this.abort = null;
      await this.loadChats().catch(() => {});
      this.post();
    }
  }

  private async openChat(id: string) {
    try {
      const r = await this.api.request<{ conversation: { id: string; title: string }; messages: Array<{ role: "user" | "assistant"; content: string }> }>(
        `/api/conversations/${encodeURIComponent(id)}`,
      );
      this.abort?.abort();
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
    await vscode.commands.executeCommand("vscode.diff", uri, vscode.Uri.from({ scheme: "aikhane-proposed", path: uri.path, query: key }), `${name} ↔ AiKhane's change`, {
      preview: true,
    });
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
