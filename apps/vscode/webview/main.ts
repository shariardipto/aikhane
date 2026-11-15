/**
 * The AiKhane panel's interface (the webview). It shows the latest state from the extension and reports clicks and
 * typing; it never talks to AiKhane itself. Replies are Markdown, sanitised before they're shown. The message box
 * and the scroll position survive updates: only what changed is redrawn.
 */
import DOMPurify from "dompurify";
import { marked } from "marked";
import type { ChatListItem, ContextChip, FromPanel, ModelOption, PanelState, ToPanel, UiMessage, UsageWindow } from "../src/protocol.ts";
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
  plan: HTMLElement;
  meters: HTMLElement;
  chats: HTMLElement;
  thread: HTMLElement;
  messages: HTMLElement;
  error: HTMLElement;
  chips: HTMLElement;
  input: HTMLTextAreaElement;
  model: HTMLSelectElement;
  sendBtn: HTMLButtonElement;
} | null = null;
/** What each message was last drawn with, so unchanged ones aren't redrawn. */
let drawn: Array<{ key: string; el: HTMLElement }> = [];
let drawnChatId: string | null | undefined;

function mountSignedIn() {
  view = "signedIn";
  drawn = [];
  drawnChatId = undefined;
  const input = h("textarea", { attrs: { rows: "3", placeholder: "Ask about your code…", "aria-label": "Message" } });
  const sendBtn = h("button", { class: "primary send", on: { click: () => submit() } }, "Send");
  const model = h("select", { attrs: { "aria-label": "Model" }, on: { change: () => send({ type: "model", id: model.value }) } });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  input.addEventListener("input", () => autosize(input));
  els = {
    plan: h("span", { class: "plan" }),
    meters: h("div", { class: "meters" }),
    chats: h("div", { class: "chats" }),
    thread: h("div", { class: "thread" }),
    messages: h("div", { class: "messages" }),
    error: h("p", { class: "error", attrs: { role: "alert" } }),
    chips: h("div", { class: "chips" }),
    input,
    model,
    sendBtn,
  };
  els.thread.append(els.messages);
  app.replaceChildren(
    h("div", { class: "topbar" }, els.plan, els.meters),
    els.chats,
    els.thread,
    h("div", { class: "composer" }, els.error, els.chips, input, h("div", { class: "row" }, model, sendBtn)),
  );
}

function autosize(t: HTMLTextAreaElement) {
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight, 240)}px`;
}

function submit() {
  if (state?.view !== "signedIn" || !els) return;
  if (state.busy) return send({ type: "stop" });
  const text = els.input.value.trim();
  if (!text && !state.chips.length) return;
  send({ type: "send", text });
  els.input.value = "";
  autosize(els.input);
}

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (s < 60) return "just now";
  if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.floor(s / 3600), "hour");
  return rtf.format(-Math.floor(s / 86400), "day");
};

function renderMeters(usage: UsageWindow[]): Node[] {
  return usage.map((w) => {
    const fill = h("span", { class: `fill${w.percentUsed >= 90 ? " hot" : ""}` });
    // Through the style property: the panel's CSP blocks style="" attributes.
    fill.style.width = `${Math.min(100, Math.max(0, w.percentUsed))}%`;
    return h(
      "span",
      {
        class: "meter",
        title: `${w.kind === "WEEKLY" ? "This week" : "Last 5 hours"}: ${w.percentUsed}% used${w.resetsAt ? `, resets ${new Date(w.resetsAt).toLocaleString()}` : ""}`,
      },
      h("span", { class: "meter-label" }, w.kind === "WEEKLY" ? "Week" : "5h"),
      h("span", { class: "bar" }, fill),
      `${w.percentUsed}%`,
    );
  });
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

function renderModels(select: HTMLSelectElement, models: ModelOption[], current: string) {
  select.replaceChildren(
    ...models.map((m) => {
      const o = h("option", { attrs: { value: m.id } }, m.name + (m.unavailable ? " (not available yet)" : m.locked ? " (upgrade)" : ""));
      o.disabled = Boolean(m.locked || m.unavailable);
      o.selected = m.id === current;
      return o;
    }),
  );
}

function renderSignedIn(s: Extract<PanelState, { view: "signedIn" }>) {
  if (view !== "signedIn" || !els) mountSignedIn();
  const e = els!;
  e.plan.textContent = s.plan ? `${s.plan} plan` : "";
  e.plan.title = `${s.user.name} · ${s.user.email}`;
  e.meters.replaceChildren(...renderMeters(s.usage));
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
  renderModels(e.model, s.models, s.modelId);
  e.sendBtn.textContent = s.busy ? "Stop" : "Send";
  e.sendBtn.classList.toggle("stop", s.busy);
  e.input.placeholder = s.chips.length ? "Ask about the attached code… (or just send)" : "Ask about your code…";
  if (s.draft !== null) {
    e.input.value = s.draft;
    autosize(e.input);
  }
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
