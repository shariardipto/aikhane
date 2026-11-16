/**
 * The AiKhane panel's interface (the webview). It shows the latest state from the extension and reports clicks and
 * typing; it never talks to AiKhane itself. Replies are Markdown, sanitised before they're shown. The message box
 * and the scroll position survive updates: only what changed is redrawn.
 */
import DOMPurify from "dompurify";
import { marked } from "marked";
import type {
  ActionButton,
  AgentMode,
  ChatListItem,
  ContextChip,
  FromPanel,
  ModelOption,
  PanelState,
  ToPanel,
  UiMessage,
  UiPart,
  UsageWindow,
} from "../src/protocol.ts";
import { noticeTitle, resetLine, usageNotice } from "../src/usage-notice.ts";
import "./style.css";

declare function acquireVsCodeApi(): { postMessage(message: FromPanel): void };
const host = acquireVsCodeApi();
const send = (m: FromPanel) => host.postMessage(m);

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; title?: string; attrs?: Record<string, string>; on?: Partial<Record<keyof HTMLElementEventMap, (e: Event) => void>> } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.title) el.title = props.title;
  for (const [k, v] of Object.entries(props.attrs ?? {})) el.setAttribute(k, v);
  for (const [k, fn] of Object.entries(props.on ?? {})) el.addEventListener(k, fn as EventListener);
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** The brand mark (the eared bubble with the red eye), drawn inline. */
function mark(size = 28): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 156 135");
  svg.setAttribute("width", String((size * 156) / 135));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  const body = document.createElementNS(ns, "path");
  body.setAttribute("d", "M0 0L52 30L104 0L130 15L156 0V90L130 105V135L104 120L78 135L0 90ZM104 30L130 45V75L78 105L52 90ZM26 45L52 60L26 75Z");
  body.setAttribute("fill-rule", "evenodd");
  body.setAttribute("fill", "currentColor");
  const eye = document.createElementNS(ns, "path");
  eye.setAttribute("d", "M114 45V75L89 60Z");
  eye.setAttribute("class", "eye");
  svg.append(body, eye);
  return svg;
}

/**
 * AiKhane's pixel icons: the website's own (apps/web/src/components/pixel.tsx ICONS), drawn on the same grid, plus
 * the few only the panel needs (folder, terminal, undo, new file). "#" is a pixel; each is 2 screen pixels square.
 */
const PIXELS = {
  add: ["...#...", "...#...", "...#...", "#######", "...#...", "...#...", "...#..."],
  send: [".......", "....#..", ".....#.", "######.", ".....#.", "....#..", "......."],
  stop: [".......", ".#####.", ".#####.", ".#####.", ".#####.", ".#####.", "......."],
  check: [".......", "......#", ".....#.", "#...#..", ".#.#...", "..#....", "......."],
  chevron: ["#.....#", ".#...#.", "..#.#..", "...#..."],
  cross: ["#.....#", ".#...#.", "..#.#..", "...#...", "..#.#..", ".#...#.", "#.....#"],
  undo: ["..#....", ".#.....", "######.", ".#....#", "..#...#", "......#", "..####."],
  read: ["####...", "#..##..", "#...##.", "#....#.", "#....#.", "#....#.", "######."],
  list: ["###....", "#######", "#.....#", "#.....#", "#.....#", "#######", "......."],
  search: [".###...", "#...#..", "#...#..", "#...#..", ".###...", "....##.", ".....##"],
  problems: ["...#...", "..###..", "..#.#..", ".##.##.", ".#####.", "###.###", "#######"],
  edit: ["......##", ".....###", "....#.#.", "...###..", "..###...", ".###....", ".##.....", "#......."],
  write: ["####...", "#..##..", "#...##.", "#..#..#", "#.###.#", "#..#..#", "#######"],
  run: ["#######", "#.....#", "#.#...#", "#..#..#", "#.#.###", "#.....#", "#######"],
  // The modes: an eye (you see each change first), a bolt (it goes ahead), a list (a plan).
  ask: ["...#####...", ".##.....##.", "#...###...#", "#...###...#", "#...###...#", ".##.....##.", "...#####..."],
  auto: ["....##.", "...##..", "..##...", ".######", "...##..", "..##...", ".##...."],
  plan: ["#######", ".......", ".......", "#######", ".......", ".......", "#######"],
} as const;
type GlyphName = keyof typeof PIXELS;

/** A pixel icon in the text colour; scale: screen pixels per icon pixel. */
function glyph(name: GlyphName, scale = 2): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const rows: readonly string[] = PIXELS[name];
  const w = Math.max(...rows.map((r) => r.length));
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${rows.length}`);
  svg.setAttribute("width", String(w * scale));
  svg.setAttribute("height", String(rows.length * scale));
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== "#") return;
      const r = document.createElementNS(ns, "rect");
      for (const [k, v] of Object.entries({ x: String(x), y: String(y), width: "1", height: "1" })) r.setAttribute(k, v);
      svg.append(r);
    }),
  );
  return svg;
}

const app = document.getElementById("app")!;
let view: "signedOut" | "signedIn" | null = null;
let state: PanelState | null = null;

// ── Signed out ──

function renderSignedOut(s: Extract<PanelState, { view: "signedOut" }>) {
  view = "signedOut";
  app.replaceChildren(
    h(
      "div",
      { class: "welcome" },
      h("div", { class: "brand" }, mark(30), h("span", { class: "wordmark" }, "Ai", h("em", {}, "Khane"))),
      h("p", { class: "lead" }, `Use AiKhane's Code workspace in ${s.editor}: ask about your code, or let AiKhane edit it and run commands, with your OK.`),
      s.notice && h("p", { class: "notice", attrs: { role: "alert" } }, s.notice),
      s.waiting
        ? h(
            "div",
            { class: "stack" },
            h("p", { class: "waiting" }, h("span", { class: "dot" }), "Finish signing in on the AiKhane website."),
            h("button", { class: "primary", on: { click: () => send({ type: "signIn" }) } }, "Open the browser again"),
          )
        : h("button", { class: "primary", on: { click: () => send({ type: "signIn" }) } }, "Sign in"),
      h(
        "p",
        { class: "small" },
        "Have a code from the website? ",
        h("button", { class: "link", on: { click: () => send({ type: "enterCode" }) } }, "Enter it"),
      ),
      h("p", { class: "small muted" }, "You need a free AiKhane account. Only the Code workspace works here."),
    ),
  );
}

// ── Menus (the mode and the model) ──

interface MenuItem {
  id: string;
  name: string;
  description?: string | null;
  dim?: boolean;
  badge?: string;
  note?: string;
}

/** A Claude-style menu: opens above the message box; each choice with what it's for, a check on the current one. */
class Menu {
  static open: Menu | null = null;
  readonly trigger: HTMLButtonElement;
  readonly panel: HTMLElement;
  private key = "";

  /** end: the button sits at the right, so the menu lines up with the right edge. pill: a bordered button. */
  constructor(
    label: string,
    private readonly onPick: (item: MenuItem) => void,
    look: { end?: boolean; pill?: boolean } = {},
  ) {
    this.panel = h("div", { class: `menu${look.end ? " end" : ""}`, attrs: { role: "menu", "aria-label": label } });
    this.panel.hidden = true;
    this.panel.addEventListener("keydown", (e) => this.keys(e));
    this.trigger = h("button", {
      class: `picker${look.pill ? " pill" : ""}`,
      attrs: { "aria-haspopup": "menu", "aria-expanded": "false" },
      on: { click: () => (this.panel.hidden ? this.show() : this.close(true)) },
    });
  }

  set(items: MenuItem[], current: string, label: string, title: string, icon?: GlyphName) {
    const key = JSON.stringify([items, current, label, icon]);
    if (key === this.key) return;
    this.key = key;
    this.trigger.replaceChildren(icon ? glyph(icon) : "", h("span", { class: "picker-name" }, label), glyph("chevron", 1.5));
    this.trigger.title = `${title}: ${label}`;
    this.trigger.setAttribute("aria-label", `${title}: ${label}`);
    this.panel.replaceChildren(
      ...items.map((m) =>
        h(
          "button",
          {
            class: `menu-item${m.dim ? " dim" : ""}`,
            attrs: { role: "menuitemradio", "aria-checked": String(m.id === current), "aria-disabled": String(Boolean(m.dim)), "data-id": m.id },
            on: {
              click: () => {
                this.close(true);
                this.onPick(m);
              },
            },
          },
          h("span", { class: "mi-text" }, h("span", { class: "mi-name" }, m.name), m.description && h("span", { class: "mi-desc" }, m.description)),
          m.badge
            ? h("span", { class: "mi-upgrade" }, m.badge)
            : m.note
              ? h("span", { class: "mi-note" }, m.note)
              : m.id === current && h("span", { class: "mi-check" }, glyph("check")),
        ),
      ),
    );
  }

  private items = () => [...this.panel.querySelectorAll<HTMLButtonElement>(".menu-item")];

  show() {
    Menu.open?.close(false);
    Menu.open = this;
    this.panel.hidden = false;
    this.trigger.setAttribute("aria-expanded", "true");
    (this.items().find((b) => b.getAttribute("aria-checked") === "true") ?? this.items()[0])?.focus();
    document.addEventListener("mousedown", this.outside, true);
  }

  close(focusTrigger: boolean) {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    if (Menu.open === this) Menu.open = null;
    this.trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", this.outside, true);
    if (focusTrigger) this.trigger.focus();
  }

  private readonly outside = (e: MouseEvent) => {
    const t = e.target as Node;
    if (!this.panel.contains(t) && !this.trigger.contains(t)) this.close(false);
  };

  private keys(e: KeyboardEvent) {
    const items = this.items();
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") this.close(true);
    else if (e.key === "Tab") return this.close(false);
    else return;
    e.preventDefault();
  }
}

/** How the agent works. The button says it short; the menu says what each means. */
const MODES: Array<{ id: AgentMode; short: string; name: string; description: string }> = [
  { id: "ask", short: "Ask first", name: "Ask before edits", description: "Shows each change for you to keep, adjust or reject. Commands wait for you." },
  {
    id: "auto",
    short: "Auto edit",
    name: "Edit automatically",
    description: "Saves changes as it goes, and runs tests, builds and the dev server by itself. Other commands still wait for you.",
  },
  { id: "plan", short: "Plan", name: "Plan", description: "Reads your code and writes a plan. Changes nothing." },
];

// ── Signed in ──

let els: {
  limit: HTMLElement;
  runbar: HTMLElement;
  chats: HTMLElement;
  thread: HTMLElement;
  messages: HTMLElement;
  error: HTMLElement;
  chips: HTMLElement;
  input: HTMLTextAreaElement;
  modelMenu: Menu;
  modeMenu: Menu;
  sendBtn: HTMLButtonElement;
} | null = null;
/** What each message was last drawn with, so unchanged ones aren't redrawn. */
let drawn: Array<{ key: string; el: HTMLElement }> = [];
let drawnChatId: string | null | undefined;

function mountSignedIn() {
  view = "signedIn";
  drawn = [];
  drawnChatId = undefined;
  limitKey = "";
  runbarKey = "";
  const input = h("textarea", { attrs: { rows: "1", placeholder: "Ask about your code…", "aria-label": "Message" } });
  const sendBtn = h("button", { class: "send", on: { click: () => submit() } });
  const modelMenu = new Menu(
    "Model",
    (m) => {
      const model = state?.view === "signedIn" ? state.models.find((x) => x.id === m.id) : undefined;
      if (!model || (model.unavailable && !model.locked)) return;
      // A plan without it: the website's upgrade page, as on the website.
      if (model.locked) send({ type: "openWebsite", path: `/upgrade?model=${encodeURIComponent(model.id)}` });
      else send({ type: "model", id: model.id });
    },
    { end: true },
  );
  const modeMenu = new Menu("How AiKhane works", (m) => send({ type: "agentMode", mode: m.id as AgentMode }), { pill: true });
  const add = h(
    "button",
    {
      class: "tool",
      title: "Add context: the selected code, this file or another file",
      attrs: { "aria-label": "Add context" },
      on: { click: () => send({ type: "addContext" }) },
    },
    glyph("add"),
  );
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  input.addEventListener("input", () => {
    autosize(input);
    updateSend();
  });
  els = {
    limit: h("div", { class: "limit", attrs: { role: "note" } }),
    runbar: h("div", { class: "runbar" }),
    chats: h("div", { class: "chats" }),
    thread: h("div", { class: "thread" }),
    messages: h("div", { class: "messages" }),
    error: h("p", { class: "error", attrs: { role: "alert" } }),
    chips: h("div", { class: "chips" }),
    input,
    modelMenu,
    modeMenu,
    sendBtn,
  };
  els.thread.append(els.messages);
  app.replaceChildren(
    els.chats,
    els.thread,
    h(
      "div",
      { class: "composer" },
      els.limit,
      els.runbar,
      els.error,
      h(
        "div",
        {
          class: "box",
          // A click on the box's empty space puts the cursor in the message.
          on: { mousedown: (e) => (e.target as HTMLElement).matches(".box, .toolbar, .spacer") && (e.preventDefault(), input.focus()) },
        },
        modeMenu.panel,
        modelMenu.panel,
        els.chips,
        input,
        // Claude-style: + and the mode on the left; the model and Send on the right.
        h("div", { class: "toolbar" }, add, modeMenu.trigger, h("span", { class: "spacer" }), modelMenu.trigger, sendBtn),
      ),
    ),
  );
}

/** Send is an arrow, Stop a square while AiKhane works; nothing to send, it rests. */
function updateSend() {
  if (!els || state?.view !== "signedIn") return;
  const busy = state.busy;
  const b = els.sendBtn;
  b.disabled = !busy && !els.input.value.trim() && !state.chips.length;
  const mode = busy ? "stop" : "send";
  if (b.dataset.mode === mode) return;
  b.dataset.mode = mode;
  b.classList.toggle("stop", busy);
  b.replaceChildren(glyph(mode));
  b.title = busy ? "Stop" : "Send (Enter) · New line (Shift+Enter)";
  b.setAttribute("aria-label", busy ? "Stop" : "Send");
}

function autosize(t: HTMLTextAreaElement) {
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
}

function submit() {
  if (state?.view !== "signedIn" || !els) return;
  if (state.busy) return send({ type: "stop" });
  const text = els.input.value.trim();
  if (!text && !state.chips.length) return;
  send({ type: "send", text });
  els.input.value = "";
  autosize(els.input);
  updateSend();
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (s < 60) return "just now";
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.floor(s / 3600), "hour");
  return rtf.format(-Math.floor(s / 86400), "day");
};

/** Near a limit only: what's left (or that it's used up) and a live countdown to the reset. */
let limitKey = "";
let limitTimer: number | undefined;
let refreshedFor: string | null = null;
function renderLimit(el: HTMLElement, usage: UsageWindow[]) {
  const n = usageNotice(usage);
  const key = JSON.stringify(n);
  if (key === limitKey) return;
  limitKey = key;
  window.clearInterval(limitTimer);
  el.hidden = !n;
  if (!n) return el.replaceChildren();
  el.classList.toggle("reached", n.reached);
  const when = h("span", { class: "limit-when" });
  el.replaceChildren(h("span", { class: "limit-title" }, noticeTitle(n)), when);
  const tick = () => {
    when.textContent = resetLine(n, Date.now());
    // The reset time has come: ask for usage again (once), and the notice goes when the limit has reset.
    if (n.resetsAt && Date.parse(n.resetsAt) <= Date.now() && refreshedFor !== n.resetsAt) {
      refreshedFor = n.resetsAt;
      send({ type: "refreshUsage" });
    }
  };
  tick();
  if (n.resetsAt) limitTimer = window.setInterval(tick, 1000);
}

/** After a run: paused at the step limit, a plan to start, or the files it changed. */
let runbarKey = "";
function renderRunbar(el: HTMLElement, run: Extract<PanelState, { view: "signedIn" }>["run"]) {
  const key = JSON.stringify(run);
  if (key === runbarKey) return;
  runbarKey = key;
  const button = (label: string, m: FromPanel, primary = false) =>
    h("button", { class: primary ? "bar-btn primary-btn" : "bar-btn", on: { click: () => send(m) } }, label);
  const rows: HTMLElement[] = [];
  if (run.paused) {
    rows.push(h("div", { class: "runrow" }, h("span", { class: "runtext" }, "Paused after 25 steps."), button("Continue", { type: "continue" }, true)));
  }
  if (run.planReady) {
    rows.push(
      h(
        "div",
        { class: "runrow" },
        h("span", { class: "runtext" }, "Plan ready. Start it:"),
        h(
          "span",
          { class: "runbtns" },
          button("Ask before edits", { type: "startPlan", mode: "ask" }, true),
          button("Edit automatically", { type: "startPlan", mode: "auto" }),
        ),
      ),
    );
  }
  if (run.changed.length) {
    const what = run.changed.length === 1 ? run.changed[0]!.split("/").pop()! : `${run.changed.length} files`;
    rows.push(
      h(
        "div",
        { class: "runrow", title: run.changed.join("\n") },
        h("span", { class: "runtext" }, `Changed ${what}`),
        h("span", { class: "runbtns" }, button("Review", { type: "reviewChanges" }), button("Undo all", { type: "undoAll" })),
      ),
    );
  }
  el.hidden = !rows.length;
  el.replaceChildren(...rows);
}

function renderChats(list: ChatListItem[]) {
  return [
    h("div", { class: "chats-head" }, h("span", {}, "Code chats"), h("button", { class: "link", on: { click: () => send({ type: "newChat" }) } }, "New chat")),
    list.length
      ? h(
          "ul",
          {},
          ...list.map((c) =>
            h(
              "li",
              {},
              h(
                "button",
                { class: "chat-row", on: { click: () => send({ type: "openChat", id: c.id }) } },
                h("span", { class: "title" }, c.title),
                h("span", { class: "when" }, ago(c.updatedAt)),
              ),
              h(
                "button",
                { class: "icon", title: "Delete", attrs: { "aria-label": `Delete ${c.title}` }, on: { click: () => send({ type: "deleteChat", id: c.id }) } },
                "✕",
              ),
            ),
          ),
        )
      : h("p", { class: "small muted pad" }, "No Code chats yet. They're the same as the Code chats on the AiKhane website."),
  ];
}

function emptyThread(s: Extract<PanelState, { view: "signedIn" }>) {
  const how =
    s.agentMode === "plan"
      ? "Plan mode: AiKhane reads your code and writes a plan. Nothing changes."
      : s.agentMode === "auto"
        ? "Edit automatically: changes are saved as AiKhane goes (review or undo them after), and tests, builds and the dev server run by themselves."
        : "Ask before edits: you see each change first, and keep, adjust or reject it.";
  return h(
    "div",
    { class: "empty" },
    mark(36),
    h("h2", {}, "What should we build?"),
    h(
      "p",
      { class: "lead small" },
      "Ask a question, or describe a change: AiKhane reads the files it needs, edits them and can run commands (always with your OK).",
    ),
    h(
      "ul",
      { class: "tips" },
      h("li", {}, "Select code, right-click, ", h("b", {}, "Ask AiKhane about this")),
      h("li", {}, "On an error, use the light bulb: ", h("b", {}, "Fix with AiKhane")),
      h("li", {}, h("b", {}, "+"), " adds the selection, this file or another file"),
    ),
    h(
      "p",
      { class: "small muted" },
      `${how} It never reads .env files or keys, or anything outside this folder. Chats are saved to your Code workspace, also on the website.`,
    ),
  );
}

/** Markdown → safe HTML, with Copy / Insert / Apply on each code block. */
function renderMarkdown(text: string, index: number, canApply: boolean): HTMLElement {
  const box = h("div", { class: "md" });
  box.innerHTML = DOMPurify.sanitize(marked.parse(text, { gfm: true, async: false }) as string);
  for (const pre of box.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    const lang = /language-([\w+-]+)/.exec(code?.className ?? "")?.[1] ?? "";
    const value = () => (code?.textContent ?? pre.textContent ?? "").replace(/\n$/, "");
    const bar = h(
      "div",
      { class: "code-bar" },
      h("span", { class: "lang" }, lang),
      h("button", { on: { click: () => send({ type: "copy", code: value() }) } }, "Copy"),
      h("button", { title: "Put it at the cursor (replaces the selection)", on: { click: () => send({ type: "insert", code: value() }) } }, "Insert"),
      canApply &&
        h(
          "button",
          {
            class: "apply",
            title: "Replace the code you asked about (shown as a diff first)",
            on: { click: () => send({ type: "apply", code: value(), messageIndex: index }) },
          },
          "Apply",
        ),
    );
    const wrap = h("div", { class: "code" });
    pre.replaceWith(wrap);
    wrap.append(bar, pre);
  }
  return box;
}

const BUTTON_LABEL: Record<ActionButton, string> = {
  review: "Review",
  accept: "Accept",
  reject: "Reject",
  undo: "Undo",
  run: "Run",
  skip: "Don't run",
  terminal: "Show terminal",
  stopServer: "Stop",
};
const STATUS_LABEL: Partial<Record<string, string>> = {
  failed: "Failed",
  denied: "Not allowed",
  rejected: "Rejected",
  skipped: "Skipped",
  undone: "Undone",
  waiting: "Waiting for you",
  running: "Running",
};

/** One action: what it is, how it went, and its buttons while it waits (or Review / Undo after an edit). */
function actionCard(p: Extract<UiPart, { kind: "action" }>): HTMLElement {
  const looking = p.type === "read" || p.type === "list" || p.type === "search" || p.type === "problems";
  const problem = p.status === "failed" || p.status === "denied";
  // A reason (why it failed or wasn't allowed) gets its own line; a short detail ("exit code 1") stays on the first.
  const why = problem && (p.detail?.length ?? 0) > 32;
  const stateMark =
    p.status === "done"
      ? h("span", { class: "act-state ok", attrs: { "aria-label": "Done" } }, glyph("check"))
      : p.status === "running" || p.status === "waiting" || p.status === "pending"
        ? h("span", { class: "act-state live" }, h("span", { class: "dot" }), STATUS_LABEL[p.status] ?? "")
        : STATUS_LABEL[p.status]
          ? h("span", { class: `act-state ${problem ? "bad" : "muted"}` }, STATUS_LABEL[p.status]!)
          : null;
  const buttons = (p.buttons ?? []).map((b) =>
    h(
      "button",
      {
        class: `act-btn${b === "accept" || b === "run" ? " primary-btn" : ""}`,
        on: { click: () => p.id && send({ type: "action", id: p.id, op: b }) },
      },
      b === "undo" ? glyph("undo") : null,
      BUTTON_LABEL[b],
    ),
  );
  return h(
    "div",
    { class: `act ${looking ? "look" : "change"} st-${p.status}${p.risky && p.status === "waiting" ? " risky" : ""}` },
    h(
      "div",
      { class: "act-row" },
      h("span", { class: "act-icon" }, glyph(p.type)),
      h("span", { class: "act-verb" }, p.verb),
      h("span", { class: "act-target", title: p.target }, p.target.split("\n")[0]!),
      p.detail && !why && h("span", { class: "act-detail" }, p.detail),
      stateMark,
    ),
    why && h("p", { class: "act-why" }, p.detail),
    p.prompt && h("p", { class: "act-prompt" }, p.prompt),
    p.output && commandOutput(p.output, p.status === "running" || p.status === "failed"),
    buttons.length > 0 && h("div", { class: "act-btns" }, ...buttons),
  );
}

/** A command's output, scrolled to its end (the latest lines matter most), also when it's opened later. */
function commandOutput(text: string, open: boolean): HTMLElement {
  const pre = h("pre", {}, text);
  const toEnd = () => requestAnimationFrame(() => (pre.scrollTop = pre.scrollHeight));
  const box = h("details", { class: "act-out", attrs: open ? { open: "" } : {}, on: { toggle: toEnd } }, h("summary", {}, "Output"), pre);
  if (open) toEnd();
  return box;
}

/**
 * A message. The person's is a bubble without a label; AiKhane's has a small heading, once per run (its steps follow
 * each other under it).
 */
function renderMessage(m: UiMessage, continued: boolean): HTMLElement {
  const body = m.parts
    ? m.parts.map((part) => (part.kind === "text" ? renderMarkdown(part.text, m.index, false) : actionCard(part)))
    : [m.content ? renderMarkdown(m.content, m.index, Boolean(m.canApply)) : null];
  const quiet = !m.content && !m.parts?.length;
  return h(
    "div",
    { class: `msg ${m.role}${continued ? " continued" : ""}` },
    m.role === "assistant" && !continued && h("div", { class: "who" }, mark(12), "AiKhane"),
    m.role === "user" && h("div", { class: "who" }, "You"),
    ...body,
    m.thinking && quiet && h("p", { class: "thinking" }, h("span", { class: "dot" }), "Thinking…"),
    m.streaming && !m.thinking && quiet && h("p", { class: "thinking" }, h("span", { class: "dot" }), "Writing…"),
    m.error && h("p", { class: "error" }, m.error),
  );
}

function renderChips(chips: ContextChip[]) {
  const icon = { selection: "edit", file: "read", problem: "problems" } as const;
  return chips.map((c) =>
    h(
      "span",
      {
        class: `chip ${c.kind}`,
        title: c.kind === "problem" ? "A problem and the code around it" : c.kind === "file" ? "The whole file" : "The selected code",
      },
      h("span", { class: "chip-icon" }, glyph(icon[c.kind])),
      c.label,
      h(
        "button",
        { class: "icon", title: "Remove", attrs: { "aria-label": `Remove ${c.label}` }, on: { click: () => send({ type: "removeChip", id: c.id }) } },
        "✕",
      ),
    ),
  );
}

function modelItems(models: ModelOption[]): MenuItem[] {
  return models.map((m) => {
    const unavailable = !m.locked && Boolean(m.unavailable);
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      dim: m.locked || unavailable,
      badge: m.locked ? "Upgrade" : undefined,
      note: unavailable ? "Not available yet" : undefined,
    };
  });
}

function renderSignedIn(s: Extract<PanelState, { view: "signedIn" }>) {
  if (view !== "signedIn" || !els) mountSignedIn();
  const e = els!;
  renderLimit(e.limit, s.usage);
  renderRunbar(e.runbar, s.run);
  e.chats.hidden = !s.showChats;
  e.thread.hidden = s.showChats;
  if (s.showChats) e.chats.replaceChildren(...renderChats(s.chats));

  // Messages: redraw only what changed; keep following the end if the reader was there.
  const nearEnd = e.thread.scrollHeight - e.thread.scrollTop - e.thread.clientHeight < 80;
  if (drawnChatId !== s.chat.id && !(drawnChatId === null && s.chat.messages.length)) {
    drawn = [];
    e.messages.replaceChildren();
  }
  drawnChatId = s.chat.id;
  if (!s.chat.messages.length) {
    drawn = [];
    e.messages.replaceChildren(emptyThread(s));
  } else {
    if (!drawn.length) e.messages.replaceChildren();
    s.chat.messages.forEach((m, i) => {
      const continued = m.role === "assistant" && s.chat.messages[i - 1]?.role === "assistant";
      const key = JSON.stringify([m, continued]);
      if (drawn[i]?.key === key) return;
      const el = renderMessage(m, continued);
      if (drawn[i]) drawn[i]!.el.replaceWith(el);
      else e.messages.append(el);
      drawn[i] = { key, el };
    });
    for (const extra of drawn.splice(s.chat.messages.length)) extra.el.remove();
  }
  if (nearEnd) e.thread.scrollTop = e.thread.scrollHeight;

  e.error.replaceChildren(
    s.error ?? "",
    s.canRetry ? " " : "",
    s.canRetry ? h("button", { class: "link", on: { click: () => send({ type: "retry" }) } }, "Try again") : "",
  );
  e.error.hidden = !s.error;
  e.chips.replaceChildren(...renderChips(s.chips));
  e.chips.hidden = !s.chips.length;
  const now = s.models.find((m) => m.id === s.modelId) ?? s.models.find((m) => !m.locked && !m.unavailable);
  e.modelMenu.set(modelItems(s.models), now?.id ?? "", now?.name ?? "Model", "Model");
  const mode = MODES.find((m) => m.id === s.agentMode) ?? MODES[0]!;
  e.modeMenu.set(
    MODES.map((m) => ({ id: m.id, name: m.name, description: m.description })),
    mode.id,
    mode.short,
    "How AiKhane works",
    mode.id,
  );
  e.input.placeholder = s.chips.length
    ? "Ask about the attached code… (or just send)"
    : s.agentMode === "plan"
      ? "What should AiKhane plan?"
      : "Ask, or describe a change…";
  if (s.draft !== null) {
    e.input.value = s.draft;
    autosize(e.input);
  }
  updateSend();
  if (s.chips.length && document.activeElement !== e.input) e.input.focus();
}

window.addEventListener("message", (event: MessageEvent<ToPanel>) => {
  if (event.data?.type !== "state") return;
  state = event.data.state;
  if (state.view === "signedOut") renderSignedOut(state);
  else renderSignedIn(state);
});

// Links in replies open in the browser (a webview can't follow them).
document.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href");
  if (href) send({ type: "openLink", url: href });
});

send({ type: "ready" });
