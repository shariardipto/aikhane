/**
 * AiKhane's coding agent (the VS Code extension): the actions a model writes in its reply, and the results the
 * editor sends back. Plain text, so every model behind the router can use it (no provider tool calling). The
 * extension runs the actions, the API's prompt describes them (packages/core/src/coding.ts), and the website shows
 * agent chats tidily. No dependencies: the extension bundles this file.
 *
 *   <read path="src/app.ts"/>            <read path="src/app.ts" lines="200-400"/>
 *   <list path="src"/>                    <search query="useCart" path="src"/>
 *   <problems path="src/app.ts"/>         <run>npm test</run>
 *   <edit path="src/app.ts">              <write path="src/new.ts">
 *   <<<<<<< SEARCH                        whole file
 *   exact lines                           </write>
 *   =======
 *   new lines
 *   >>>>>>> REPLACE
 *   </edit>
 */

export const AGENT_MODES = ["ask", "auto", "plan"] as const;
/** ask: every edit and command waits for the person; auto: edits are saved straight away; plan: read only. */
export type AgentMode = (typeof AGENT_MODES)[number];

/** Steps (a reply and its results) one request may take before the extension pauses and asks to go on. */
export const AGENT_STEP_LIMIT = 25;

export interface EditBlock {
  search: string;
  replace: string;
}

export type AgentAction =
  | { type: "read"; path: string; from?: number; to?: number }
  | { type: "list"; path: string }
  | { type: "search"; query: string; path?: string }
  | { type: "problems"; path?: string }
  | { type: "edit"; path: string; blocks: EditBlock[] }
  | { type: "write"; path: string; content: string }
  /** background: keeps running (a dev server, a watcher), in a terminal the person can see. */
  | { type: "run"; command: string; background?: boolean }
  /** Stops something started with background (without a command: all of them). */
  | { type: "stop"; command?: string };

/** Looking only: allowed in Plan mode and never asked about. */
export const isReadOnly = (a: AgentAction): boolean => a.type === "read" || a.type === "list" || a.type === "search" || a.type === "problems";

export type ReplyPart = { kind: "text"; text: string } | { kind: "action"; action: AgentAction };

export interface ParsedReply {
  parts: ReplyPart[];
  actions: AgentAction[];
  /** An action is still being written (the reply is streaming): what follows its start is held back. */
  partial: boolean;
}

const NAMES = ["read", "list", "search", "problems", "edit", "write", "run", "stop"] as const;
type Name = (typeof NAMES)[number];
const BLOCK_NAMES = new Set<string>(["edit", "write", "run", "stop", "tool_call"]);

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function attributes(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of head.matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]!.toLowerCase()] = decode(m[2] ?? m[3] ?? "");
  return out;
}

/** SEARCH/REPLACE blocks; the newline before each marker belongs to the marker. */
export function parseEditBlocks(body: string): EditBlock[] {
  const text = body.replace(/\r\n/g, "\n");
  const blocks: EditBlock[] = [];
  const re = /^<{5,9}[ \t]*SEARCH[^\n]*\n([\s\S]*?)^={5,9}[ \t]*\n([\s\S]*?)^>{5,9}[ \t]*REPLACE[^\n]*$/gm;
  for (const m of text.matchAll(re)) blocks.push({ search: m[1]!.replace(/\n$/, ""), replace: m[2]!.replace(/\n$/, "") });
  return blocks;
}

/** A write's body: without the newlines around it, and without a code fence wrapped around the whole of it. */
function fileBody(body: string): string {
  let text = body.replace(/\r\n/g, "\n").replace(/^\n/, "").replace(/\n$/, "");
  const fenced = /^\s*(`{3,})[\w.+-]*[ \t]*\n([\s\S]*?)\n\1[ \t]*\s*$/.exec(text);
  if (fenced) text = fenced[2]!;
  return text;
}

function lineRange(spec: string | undefined): { from?: number; to?: number } {
  const m = spec && /^\s*(\d+)\s*(?:[-–:]\s*(\d+))?\s*$/.exec(spec);
  if (!m) return {};
  const from = Math.max(1, Number(m[1]));
  const to = m[2] ? Math.max(from, Number(m[2])) : undefined;
  return to ? { from, to } : { from };
}

function toAction(name: Name, attrs: Record<string, string>, body: string | null): AgentAction | null {
  const path = attrs.path?.trim();
  switch (name) {
    case "read":
      return path ? { type: "read", path, ...lineRange(attrs.lines) } : null;
    case "list":
      return { type: "list", path: path || "." };
    case "search": {
      const query = attrs.query ?? attrs.text ?? attrs.pattern;
      return query?.trim() ? { type: "search", query: query.trim(), ...(path ? { path } : {}) } : null;
    }
    case "problems":
      return path ? { type: "problems", path } : { type: "problems" };
    case "edit":
      return path && body !== null ? { type: "edit", path, blocks: parseEditBlocks(body) } : null;
    case "write":
      return path && body !== null ? { type: "write", path, content: fileBody(body) } : null;
    case "run": {
      // Backticks around the whole command come off; ones inside it (echo `hi`) stay.
      const raw = (body ?? "").trim();
      const command = (/^(`+)([\s\S]*)\1$/.exec(raw)?.[2] ?? raw).trim();
      const background = /^(true|yes|1)$/i.test(attrs.background ?? "");
      return command ? { type: "run", command, ...(background ? { background } : {}) } : null;
    }
    case "stop": {
      const raw = (body ?? attrs.command ?? "").trim();
      const command = (/^(`+)([\s\S]*)\1$/.exec(raw)?.[2] ?? raw).trim();
      return command ? { type: "stop", command } : { type: "stop" };
    }
  }
}

/** Tool names models use for these actions in their own tool-call habits. */
const TOOL_ALIASES: Record<string, Name> = {
  read: "read",
  read_file: "read",
  view: "read",
  view_file: "read",
  open_file: "read",
  cat: "read",
  list: "list",
  ls: "list",
  list_dir: "list",
  list_files: "list",
  list_directory: "list",
  search: "search",
  grep: "search",
  search_files: "search",
  find: "search",
  problems: "problems",
  diagnostics: "problems",
  get_problems: "problems",
  get_errors: "problems",
  edit: "edit",
  edit_file: "edit",
  replace: "edit",
  replace_in_file: "edit",
  str_replace: "edit",
  write: "write",
  write_file: "write",
  create_file: "write",
  run: "run",
  run_command: "run",
  stop: "stop",
  stop_process: "stop",
  stop_server: "stop",
  stop_command: "stop",
  kill_process: "stop",
  execute: "run",
  execute_command: "run",
  bash: "run",
  shell: "run",
  terminal: "run",
};

/**
 * A tool call in a model's own habit instead of the tags it was given: <tool_call><function=read_file>
 * <parameter=path>x</parameter></function></tool_call>, or <tool_call>{"name": …, "arguments": {…}}</tool_call>.
 */
function fromToolCall(inner: string): AgentAction | null {
  const params: Record<string, string> = {};
  let fn = /<function=([\w.-]+)\s*>/.exec(inner)?.[1];
  if (fn) {
    for (const m of inner.matchAll(/<parameter=([\w.-]+)\s*>([\s\S]*?)<\/parameter>/g))
      params[m[1]!.toLowerCase()] = m[2]!.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
  } else {
    try {
      const call = JSON.parse(inner.trim()) as { name?: string; arguments?: unknown; parameters?: unknown };
      fn = call.name;
      const args = typeof call.arguments === "string" ? JSON.parse(call.arguments) : (call.arguments ?? call.parameters ?? {});
      for (const [k, v] of Object.entries(args as Record<string, unknown>)) params[k.toLowerCase()] = typeof v === "string" ? v : String(v);
    } catch {
      return null;
    }
  }
  const name = fn ? TOOL_ALIASES[fn.toLowerCase()] : undefined;
  if (!name) return null;
  const pick = (...keys: string[]) => keys.map((k) => params[k]).find((v) => v !== undefined);
  const path = pick("path", "file", "file_path", "filepath", "filename", "dir", "directory", "folder");
  const attrs: Record<string, string> = {};
  if (path !== undefined) attrs.path = path.trim();
  const lines = pick("lines", "line_range");
  const from = pick("start_line", "from", "start");
  const to = pick("end_line", "to", "end");
  if (lines) attrs.lines = lines;
  else if (from) attrs.lines = to ? `${from}-${to}` : from;
  const query = pick("query", "text", "pattern", "regex", "search");
  if (name === "search" && query !== undefined) attrs.query = query;
  if (name === "edit") {
    const search = pick("search", "old", "old_string", "old_str", "old_text", "find");
    const replace = pick("replace", "new", "new_string", "new_str", "new_text", "replacement");
    if (search !== undefined && replace !== undefined && attrs.path) return { type: "edit", path: attrs.path, blocks: [{ search, replace }] };
    return toAction("edit", attrs, pick("diff", "blocks", "edits", "changes", "content") ?? null);
  }
  if (name === "write") return toAction("write", attrs, pick("content", "text", "contents", "file_text", "code") ?? null);
  if (name === "run") {
    const background = pick("background", "is_background", "run_in_background", "detach");
    if (background !== undefined) attrs.background = background;
    return toAction("run", attrs, pick("command", "cmd", "script") ?? null);
  }
  if (name === "stop") return toAction("stop", attrs, pick("command", "cmd", "name") ?? "");
  return toAction(name, attrs, null);
}

/** The text before an action ends with an opening fence and the text after it starts with the closing one. */
function unwrapFences(parts: ReplyPart[]): ReplyPart[] {
  for (let i = 1; i < parts.length - 1; i++) {
    const before = parts[i - 1]!;
    const after = parts[i + 1]!;
    if (parts[i]!.kind !== "action" || before.kind !== "text" || after.kind !== "text") continue;
    const open = /(^|\n)[ \t]*`{3,}[\w-]*[ \t]*\n?[ \t]*$/.exec(before.text);
    const close = /^[ \t]*\n?[ \t]*`{3,}[ \t]*(\n|$)/.exec(after.text);
    if (open && close) {
      before.text = before.text.slice(0, open.index);
      after.text = after.text.slice(close[0].length);
    }
  }
  return parts;
}

/**
 * A reply as text and actions. Something that looks like an action but isn't usable (no path…) stays text; a block
 * action without its closing tag yet (streaming) holds back the rest of the reply.
 */
export function parseAgentReply(reply: string): ParsedReply {
  const parts: ReplyPart[] = [];
  const actions: AgentAction[] = [];
  let partial = false;
  let pos = 0;
  const pushText = (t: string) => {
    if (!t) return;
    const last = parts[parts.length - 1];
    if (last?.kind === "text") last.text += t;
    else parts.push({ kind: "text", text: t });
  };
  const re = /<(read|list|search|problems|edit|write|run|stop|tool_call)(?=[\s/>])/g;
  for (let m = re.exec(reply); m; m = re.exec(reply)) {
    const name = m[1] as Name | "tool_call";
    const start = m.index;
    const headEnd = reply.indexOf(">", start);
    if (headEnd === -1) {
      partial = true;
      pushText(reply.slice(pos, start));
      pos = reply.length;
      break;
    }
    const head = reply.slice(start, headEnd + 1);
    const attrs = attributes(head);
    let end = headEnd + 1;
    let body: string | null = null;
    if (BLOCK_NAMES.has(name) && head.endsWith("/>")) {
      if (name !== "stop") continue; // <stop/>: stop everything started in the background
      body = "";
    } else if (BLOCK_NAMES.has(name)) {
      const close = reply.indexOf(`</${name}>`, end);
      if (close === -1) {
        // Only an action being written holds the reply back: it needs a path (or is a run, a stop or a tool call).
        if (name === "run" || name === "stop" || name === "tool_call" || attrs.path) {
          partial = true;
          pushText(reply.slice(pos, start));
          pos = reply.length;
          break;
        }
        continue;
      }
      body = reply.slice(end, close);
      end = close + name.length + 3;
    } else if (!head.endsWith("/>")) {
      const closing = new RegExp(`^\\s*</${name}>`).exec(reply.slice(end));
      if (closing) end += closing[0].length;
    }
    const action = name === "tool_call" ? fromToolCall(body ?? "") : toAction(name, attrs, body);
    if (!action) continue;
    pushText(reply.slice(pos, start));
    parts.push({ kind: "action", action });
    actions.push(action);
    pos = end;
    re.lastIndex = end;
  }
  if (pos < reply.length) {
    let rest = reply.slice(pos);
    // A tag still arriving ("<ed"): held back until it's whole.
    const tail = /<([a-z]{0,8})$/.exec(rest);
    if (tail && [...NAMES, "tool_call"].some((n) => n.startsWith(tail[1]!))) {
      rest = rest.slice(0, tail.index);
      partial = true;
    }
    pushText(rest);
  }
  // Wrappers some models put around their actions (<tool_calls>…</tool_calls>) aren't text to show.
  for (const p of parts) if (p.kind === "text" && actions.length) p.text = p.text.replace(/<\/?(?:tool_calls?|function_calls|actions)\s*>/g, "");
  const tidy = unwrapFences(parts).filter((p) => p.kind === "action" || p.text.trim());
  return { parts: tidy, actions, partial };
}

// ── Edits ──

export type EditOutcome = { ok: true; text: string; added: number; removed: number } | { ok: false; error: string };

const lines = (s: string) => (s === "" ? [] : s.split("\n"));

/** Lines added and removed, leaving out the lines both sides share at the start and the end. */
export function lineChanges(before: string, after: string): { added: number; removed: number } {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { added: b.length - start - end, removed: a.length - start - end };
}

const indentOf = (s: string) => /^[ \t]*/.exec(s)![0];

/**
 * Where SEARCH is in the file: exactly, else line by line ignoring trailing spaces, else ignoring indentation too
 * (the replacement then takes the file's indentation). Only a single match counts.
 */
function locate(text: string, block: EditBlock): { start: number; end: number; replace: string } | { error: string } {
  const exact: number[] = [];
  for (let at = text.indexOf(block.search); at !== -1 && exact.length < 3; at = text.indexOf(block.search, at + 1)) exact.push(at);
  if (exact.length === 1) return { start: exact[0]!, end: exact[0]! + block.search.length, replace: block.replace };
  if (exact.length > 1) return { error: "matches more than one place in the file; include more lines around the change so it's unique" };

  const fileLines = text.split("\n");
  const searchLines = block.search.split("\n");
  const offsets: number[] = [];
  for (let i = 0, o = 0; i < fileLines.length; i++) {
    offsets.push(o);
    o += fileLines[i]!.length + 1;
  }
  for (const loose of [(s: string) => s.trimEnd(), (s: string) => s.trim()]) {
    const want = searchLines.map(loose);
    const found: number[] = [];
    for (let i = 0; i + want.length <= fileLines.length && found.length < 2; i++) {
      if (want.every((w, j) => loose(fileLines[i + j]!) === w)) found.push(i);
    }
    if (found.length > 1) return { error: "matches more than one place in the file; include more lines around the change so it's unique" };
    if (found.length === 1) {
      const i = found[0]!;
      const last = i + want.length - 1;
      let replace = block.replace;
      // Different indentation: shift the replacement by the difference on the first line that has text.
      const k = searchLines.findIndex((l) => l.trim());
      if (k !== -1) {
        const had = indentOf(searchLines[k]!);
        const has = indentOf(fileLines[i + k]!);
        if (had !== has) {
          replace = block.replace
            .split("\n")
            .map((l) => (l.startsWith(had) ? has + l.slice(had.length) : l.trim() ? has + l.trimStart() : l))
            .join("\n");
        }
      }
      return { start: offsets[i]!, end: offsets[last]! + fileLines[last]!.length, replace };
    }
  }
  return { error: "wasn't found in the file. Read the file again and copy the lines exactly as they are" };
}

/** Applies SEARCH/REPLACE blocks in order (text with \n line endings). */
export function applyEditBlocks(original: string, blocks: EditBlock[]): EditOutcome {
  if (!blocks.length) return { ok: false, error: "No SEARCH/REPLACE blocks were found in the edit. Use the format from your instructions." };
  let text = original;
  for (const [i, block] of blocks.entries()) {
    const which = blocks.length > 1 ? `SEARCH block ${i + 1}` : "The SEARCH text";
    if (!block.search) {
      if (text.trim()) return { ok: false, error: `${which} is empty, but the file isn't. Put the lines to replace in SEARCH.` };
      text = block.replace;
      continue;
    }
    const at = locate(text, block);
    if ("error" in at) return { ok: false, error: `${which} ${at.error}.` };
    text = text.slice(0, at.start) + at.replace + text.slice(at.end);
  }
  return { ok: true, text, ...lineChanges(original, text) };
}

// ── Results ──

export type ResultStatus = "ok" | "failed" | "rejected" | "skipped" | "denied";

export interface ActionResult {
  action: AgentAction;
  status: ResultStatus;
  output: string;
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/\n/g, " ");

/** "read src/app.ts", "run npm test": how a result names its action. */
export function actionSummary(a: AgentAction): string {
  switch (a.type) {
    case "read":
      return `read ${a.path}${a.from ? ` lines ${a.from}-${a.to ?? ""}` : ""}`;
    case "list":
    case "edit":
    case "write":
      return `${a.type} ${a.path}`;
    case "search":
      return `search "${a.query}"${a.path ? ` in ${a.path}` : ""}`;
    case "problems":
      return `problems${a.path ? ` ${a.path}` : ""}`;
    case "run":
      return `run${a.background ? " in the background" : ""} ${a.command.length > 120 ? `${a.command.slice(0, 117)}...` : a.command}`;
    case "stop":
      return `stop ${a.command ?? "everything started in the background"}`;
  }
}

/** Most characters a results message may have: the API takes 32,000 a message, and the person may add their own. */
export const RESULTS_MAX_CHARS = 28_000;

/**
 * The message that carries results back to the model, with a reminder of the task (early messages may drop out)
 * and notes about what the person did meanwhile ("The user undid your change to src/app.ts."). Longer than
 * maxChars (two big files read in one step), the longest outputs are cut first, each saying so, until it fits.
 */
export function formatResults(results: ActionResult[], task?: string, notes: string[] = [], maxChars = RESULTS_MAX_CHARS): string {
  const render = (outputs: string[]) => {
    const out = ["<results>"];
    if (task?.trim()) out.push(`<task>${task.trim().slice(0, 500)}</task>`);
    for (const note of notes) out.push(`<note>${note}</note>`);
    results.forEach((r, i) => {
      out.push(`<result n="${i + 1}" for="${attr(actionSummary(r.action))}" status="${r.status}">`, outputs[i]!, "</result>");
    });
    out.push("</results>");
    return out.join("\n");
  };
  const outputs = results.map((r) => r.output.replace(/<\/results>/g, "</ results>"));
  let text = render(outputs);
  for (let rounds = 0; text.length > maxChars && rounds < 50; rounds++) {
    const i = outputs.reduce((best, o, j) => (o.length > outputs[best]!.length ? j : best), 0);
    const longest = outputs[i];
    if (longest === undefined) break;
    const keep = Math.max(300, longest.length - (text.length - maxChars) - 160);
    if (keep >= longest.length) break; // nothing left to cut
    outputs[i] = `${longest.slice(0, keep)}\n… (cut here to fit the message: ${longest.length - keep} more characters; read a smaller part if you need them)`;
    text = render(outputs);
  }
  return text;
}

/** Notes added to results already written (the person undid something before sending their next message). */
export function addNotes(results: string, notes: string[]): string {
  if (!notes.length) return results;
  const at = results.lastIndexOf("</results>");
  const lines = notes.map((n) => `<note>${n}</note>`).join("\n");
  return at === -1 ? `${results}\n${lines}` : `${results.slice(0, at)}${lines}\n${results.slice(at)}`;
}

/** A message that starts with results: their statuses in order, and what the person wrote after them. */
export function parseResults(content: string): { statuses: ResultStatus[]; rest: string } | null {
  const start = content.trimStart();
  if (!start.startsWith("<results>")) return null;
  const end = start.indexOf("</results>");
  const block = end === -1 ? start : start.slice(0, end);
  const statuses = [...block.matchAll(/<result n="\d+"[^>]*\bstatus="(\w+)"/g)].map((m) => m[1] as ResultStatus);
  return { statuses, rest: end === -1 ? "" : start.slice(end + "</results>".length).trim() };
}

// ── Showing them ──

/** "Edit" + "src/app.ts": how an action is shown to people. */
export function actionTitle(a: AgentAction): { verb: string; target: string } {
  switch (a.type) {
    case "read":
      return { verb: "Read", target: a.from ? `${a.path} (lines ${a.from}–${a.to ?? "end"})` : a.path };
    case "list":
      return { verb: "List", target: a.path === "." ? "project folder" : a.path };
    case "search":
      return { verb: "Search", target: `"${a.query}"${a.path ? ` in ${a.path}` : ""}` };
    case "problems":
      return { verb: "Problems", target: a.path ?? "whole project" };
    case "edit":
      return { verb: "Edit", target: a.path };
    case "write":
      return { verb: "Write", target: a.path };
    case "run":
      return { verb: "Run", target: a.command };
    case "stop":
      return { verb: "Stop", target: a.command ?? "what AiKhane started" };
  }
}

const codeSpan = (s: string) => {
  const ticks = "`".repeat(Math.max(1, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return ticks.length > 1 ? `${ticks} ${s} ${ticks}` : `\`${s}\``;
};

/** An agent reply as Markdown for the website: each action as a short line instead of its markup. */
export function agentReplyMarkdown(reply: string): string {
  const parsed = parseAgentReply(reply);
  if (!parsed.actions.length) return reply;
  return parsed.parts
    .map((p) => {
      if (p.kind === "text") return p.text.trim();
      const { verb, target } = actionTitle(p.action);
      return `› **${verb}** ${codeSpan(target.split("\n")[0]!)}`;
    })
    .join("\n\n");
}

/** A person's message without the results the editor put before it; null when there's nothing else. */
export function visibleUserText(content: string): string | null {
  const parsed = parseResults(content);
  if (!parsed) return content;
  return parsed.rest || null;
}
