/**
 * The AiKhane panel's interface (the webview). It shows the latest state from the extension and reports clicks and
 * typing; it never talks to AiKhane itself. Replies are Markdown, sanitised before they're shown. The message box
 * and the scroll position survive updates: only what changed is redrawn.
 */
import DOMPurify from "dompurify";
import { marked } from "marked";
import type { ChatListItem, ContextChip, FromPanel, ModelOption, PanelState, ToPanel, UiMessage, UsageWindow } from "../src/protocol.ts";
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

/** The composer's line icons (16 × 16, in the text colour). */
function glyph(name: "add" | "send" | "stop" | "check" | "chevron", size = 16): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  if (name === "stop") {
    const r = document.createElementNS(ns, "rect");
    for (const [k, v] of Object.entries({ x: "4", y: "4", width: "8", height: "8", rx: "1.5", fill: "currentColor" })) r.setAttribute(k, v);
    svg.append(r);
    return svg;
  }
  const p = document.createElementNS(ns, "path");
  const d = { add: "M8 3.5v9M3.5 8h9", send: "M8 12.5V4M4 7.5 8 3.5l4 4", check: "M3.5 8.5 6.5 11.5 12.5 4.5", chevron: "M4.5 6.5 8 10l3.5-3.5" };
  p.setAttribute("d", d[name]);
  for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) {
    p.setAttribute(k, v);
  }
  svg.append(p);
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
      h("p", { class: "lead" }, `Use AiKhane's Code workspace in ${s.editor}: ask about your code, fix errors and apply the changes.`),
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

// ── Signed in ──

let els: {
  limit: HTMLElement;
  chats: HTMLElement;
  thread: HTMLElement;
  messages: HTMLElement;
  error: HTMLElement;
  chips: HTMLElement;
  input: HTMLTextAreaElement;
  model: HTMLButtonElement;
  menu: HTMLElement;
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
  modelsKey = "";
  const input = h("textarea", { attrs: { rows: "1", placeholder: "Ask about your code…", "aria-label": "Message" } });
  const sendBtn = h("button", { class: "send", on: { click: () => submit() } });
  const menu = h("div", { class: "menu", attrs: { role: "menu", "aria-label": "Model" } });
  menu.hidden = true;
  menu.addEventListener("keydown", menuKeys);
  const model = h("button", {
    class: "picker",
    attrs: { "aria-haspopup": "menu", "aria-expanded": "false" },
    on: { click: () => (menu.hidden ? openMenu() : closeMenu(true)) },
  });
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
    chats: h("div", { class: "chats" }),
    thread: h("div", { class: "thread" }),
    messages: h("div", { class: "messages" }),
    error: h("p", { class: "error", attrs: { role: "alert" } }),
    chips: h("div", { class: "chips" }),
    input,
    model,
    menu,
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
      els.error,
      h(
        "div",
        {
          class: "box",
          // A click on the box's empty space puts the cursor in the message.
          on: { mousedown: (e) => (e.target as HTMLElement).matches(".box, .toolbar, .spacer") && (e.preventDefault(), input.focus()) },
        },
        menu,
        els.chips,
        input,
        h("div", { class: "toolbar" }, add, model, h("span", { class: "spacer" }), sendBtn),
      ),
    ),
  );
}

/** Send is an arrow, Stop a square while a reply is coming; nothing to send, it rests. */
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

function emptyThread(editor: string) {
  return h(
    "div",
    { class: "empty" },
    mark(36),
    h("h2", {}, "Ask about your code"),
    h(
      "ul",
      { class: "tips" },
      h("li", {}, "Select code, right-click, ", h("b", {}, "Ask AiKhane about this")),
      h("li", {}, "On an error, use the light bulb: ", h("b", {}, "Fix with AiKhane")),
      h("li", {}, "Right-click in a file: ", h("b", {}, "Explain this file with AiKhane")),
    ),
    h("p", { class: "small muted" }, `Chats here are saved to your Code workspace, also on the website. Only what you pick is sent from ${editor}.`),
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

function renderMessage(m: UiMessage, index: number): HTMLElement {
  const who = m.role === "user" ? "You" : "AiKhane";
  return h(
    "div",
    { class: `msg ${m.role}` },
    h("div", { class: "who" }, m.role === "assistant" && mark(12), who),
    m.content && renderMarkdown(m.content, index, Boolean(m.canApply)),
    m.thinking && !m.content && h("p", { class: "thinking" }, h("span", { class: "dot" }), "Thinking…"),
    m.streaming && !m.thinking && !m.content && h("p", { class: "thinking" }, h("span", { class: "dot" }), "Writing…"),
    m.error && h("p", { class: "error" }, m.error),
  );
}

function renderChips(chips: ContextChip[]) {
  const icon = { selection: "⌶", file: "▤", problem: "!" } as const;
  return chips.map((c) =>
    h(
      "span",
      {
        class: `chip ${c.kind}`,
        title: c.kind === "problem" ? "A problem and the code around it" : c.kind === "file" ? "The whole file" : "The selected code",
      },
      h("span", { class: "chip-icon" }, icon[c.kind]),
      c.label,
      h(
        "button",
        { class: "icon", title: "Remove", attrs: { "aria-label": `Remove ${c.label}` }, on: { click: () => send({ type: "removeChip", id: c.id }) } },
        "✕",
      ),
    ),
  );
}

/** The model menu (Claude-style): opens above the box; each effort with what it's for, a check on the current one. */
let modelsKey = "";
function renderModels(models: ModelOption[], current: string) {
  if (!els) return;
  const key = JSON.stringify([models, current]);
  if (key === modelsKey) return;
  modelsKey = key;
  const now = models.find((m) => m.id === current) ?? models.find((m) => !m.locked && !m.unavailable);
  els.model.replaceChildren(h("span", { class: "picker-name" }, now?.name ?? "Model"), glyph("chevron", 12));
  els.model.title = "Choose how AiKhane answers";
  els.model.setAttribute("aria-label", `Model: ${now?.name ?? "none"}`);
  els.menu.replaceChildren(
    ...models.map((m) => {
      const unavailable = !m.locked && Boolean(m.unavailable);
      const chosen = m.id === now?.id;
      return h(
        "button",
        {
          class: `menu-item${m.locked || unavailable ? " dim" : ""}`,
          attrs: { role: "menuitemradio", "aria-checked": String(chosen), "aria-disabled": String(m.locked || unavailable), "data-id": m.id },
          on: { click: () => pickModel(m) },
        },
        h("span", { class: "mi-text" }, h("span", { class: "mi-name" }, m.name), m.description && h("span", { class: "mi-desc" }, m.description)),
        m.locked
          ? h("span", { class: "mi-upgrade" }, "Upgrade")
          : unavailable
            ? h("span", { class: "mi-note" }, "Not available yet")
            : chosen && h("span", { class: "mi-check" }, glyph("check")),
      );
    }),
  );
}

function pickModel(m: ModelOption) {
  if (m.unavailable && !m.locked) return;
  closeMenu(true);
  // A plan without it: the website's upgrade page, as on the website.
  if (m.locked) send({ type: "openWebsite", path: `/upgrade?model=${encodeURIComponent(m.id)}` });
  else send({ type: "model", id: m.id });
}

const menuItems = () => [...(els?.menu.querySelectorAll<HTMLButtonElement>(".menu-item") ?? [])];

function openMenu() {
  if (!els) return;
  els.menu.hidden = false;
  els.model.setAttribute("aria-expanded", "true");
  (menuItems().find((b) => b.getAttribute("aria-checked") === "true") ?? menuItems()[0])?.focus();
  document.addEventListener("mousedown", outside, true);
}

function closeMenu(focusTrigger: boolean) {
  if (!els || els.menu.hidden) return;
  els.menu.hidden = true;
  els.model.setAttribute("aria-expanded", "false");
  document.removeEventListener("mousedown", outside, true);
  if (focusTrigger) els.model.focus();
}

function outside(e: MouseEvent) {
  const t = e.target as Node;
  if (els && !els.menu.contains(t) && !els.model.contains(t)) closeMenu(false);
}

function menuKeys(e: KeyboardEvent) {
  const items = menuItems();
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const go = (n: number) => items[(n + items.length) % items.length]?.focus();
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(items.length - 1);
  else if (e.key === "Escape") closeMenu(true);
  else if (e.key === "Tab") return closeMenu(false);
  else return;
  e.preventDefault();
}

function renderSignedIn(s: Extract<PanelState, { view: "signedIn" }>) {
  if (view !== "signedIn" || !els) mountSignedIn();
  const e = els!;
  renderLimit(e.limit, s.usage);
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
    e.messages.replaceChildren(emptyThread(s.editor));
  } else {
    if (!drawn.length) e.messages.replaceChildren();
    s.chat.messages.forEach((m, i) => {
      const key = JSON.stringify(m);
      if (drawn[i]?.key === key) return;
      const el = renderMessage(m, i);
      if (drawn[i]) drawn[i]!.el.replaceWith(el);
      else e.messages.append(el);
      drawn[i] = { key, el };
    });
    for (const extra of drawn.splice(s.chat.messages.length)) extra.el.remove();
  }
  if (nearEnd) e.thread.scrollTop = e.thread.scrollHeight;

  e.error.textContent = s.error ?? "";
  e.error.hidden = !s.error;
  e.chips.replaceChildren(...renderChips(s.chips));
  e.chips.hidden = !s.chips.length;
  renderModels(s.models, s.modelId);
  e.input.placeholder = s.chips.length ? "Ask about the attached code… (or just send)" : "Ask about your code…";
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
