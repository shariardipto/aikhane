/**
 * What the agent can look at: files and folders of the open workspace, text search, and the editor's problems.
 * Every path goes through resolvePath: inside an open folder only, never .git, never a secret file (.env, keys…),
 * and a link that leads out of the project counts as outside.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { isSecretFile } from "../message.ts";

/** Lines one read returns. */
export const READ_LINES = 400;
const MAX_READ_CHARS = 20_000;
const MAX_FILE_BYTES = 1_000_000;
const MAX_SEARCH_BYTES = 512_000;
const SKIP_DIRS = [
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  "coverage",
  ".turbo",
  ".wrangler",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  ".cache",
];
/** Folders searches and file pickers leave out. */
export const EXCLUDE = `**/{${SKIP_DIRS.join(",")}}/**`;

/** Something the agent asked for that it can't have (outside the project, a secret file…): told to the model as is. */
export class WorkspaceError extends Error {
  constructor(
    message: string,
    /** Refused on purpose (outside, secret, .git), not just missing. */
    readonly denied = false,
  ) {
    super(message);
  }
}

export interface Resolved {
  uri: vscode.Uri;
  /** As the agent and the person see it: relative to the project ("src/app.ts"). */
  rel: string;
  root: vscode.WorkspaceFolder;
}

const roots = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file");

function realpath(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** The real place of a path that may not exist yet: its nearest existing folder's real path, plus the rest. */
function realLocation(p: string): string | null {
  const rest: string[] = [];
  let at = p;
  for (;;) {
    const real = realpath(at);
    if (real) return path.join(real, ...rest.reverse());
    const up = path.dirname(at);
    if (up === at) return null;
    rest.push(path.basename(at));
    at = up;
  }
}

const inside = (root: string, p: string) => {
  const rel = path.relative(root, p);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

/** A path the model wrote → a file or folder in the project, or a WorkspaceError saying why not. */
export function resolvePath(input: string): Resolved {
  const folders = roots();
  if (!folders.length) throw new WorkspaceError("No folder is open in the editor, so there's no project to work in.");
  let clean =
    input
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\/+/, "") || ".";
  let root = folders[0]!;
  // Several folders open: "api/src/x.ts" is in the folder named "api".
  if (folders.length > 1) {
    const [first, ...rest] = clean.split("/");
    const named = folders.find((f) => f.name === first);
    if (named) {
      root = named;
      clean = rest.join("/") || ".";
    }
  }
  const rootPath = root.uri.fsPath;
  const abs = path.isAbsolute(clean) ? path.normalize(clean) : path.resolve(rootPath, clean);
  if (!inside(rootPath, abs)) throw new WorkspaceError(`${input} is outside the project, so AiKhane can't use it.`, true);
  const rel = path.relative(rootPath, abs).split(path.sep).join("/") || ".";
  if (rel.split("/").includes(".git")) throw new WorkspaceError(`${input} is inside .git, which AiKhane doesn't touch.`, true);
  if (isSecretFile(abs)) throw new WorkspaceError(`${input} looks like a secret file (keys, passwords, tokens), so AiKhane doesn't read or change it.`, true);
  const realRoot = realpath(rootPath);
  const real = realLocation(abs);
  if (realRoot && real && !inside(realRoot, real)) throw new WorkspaceError(`${input} leads outside the project (a link), so AiKhane can't use it.`, true);
  return { uri: vscode.Uri.file(abs), rel: folders.length > 1 ? `${root.name}/${rel}` : rel, root };
}

export async function statOf(uri: vscode.Uri): Promise<vscode.FileStat | null> {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch {
    return null;
  }
}

/** The text of a file as the editor has it (unsaved changes included), with \n line endings. */
export async function documentText(r: Resolved): Promise<string> {
  const stat = await statOf(r.uri);
  if (!stat) throw new WorkspaceError(`${r.rel} doesn't exist.`);
  if (stat.type & vscode.FileType.Directory) throw new WorkspaceError(`${r.rel} is a folder; use list to see what's in it.`);
  if (stat.size > MAX_FILE_BYTES) throw new WorkspaceError(`${r.rel} is too large to read (${(stat.size / 1_000_000).toFixed(1)} MB).`);
  try {
    const doc = await vscode.workspace.openTextDocument(r.uri);
    return doc.getText().replace(/\r\n/g, "\n");
  } catch {
    throw new WorkspaceError(`${r.rel} isn't a text file, so it can't be read.`);
  }
}

/** A read: up to READ_LINES lines (and MAX_READ_CHARS characters), with where they are in the file. */
export async function readFile(r: Resolved, from?: number, to?: number): Promise<{ text: string; detail: string }> {
  const all = (await documentText(r)).split("\n");
  const total = all.length;
  const start = Math.min(Math.max(1, from ?? 1), Math.max(1, total));
  let end = Math.min(to ?? start + READ_LINES - 1, start + READ_LINES - 1, total);
  let body = all.slice(start - 1, end).join("\n");
  if (body.length > MAX_READ_CHARS) {
    let chars = 0;
    let n = start - 1;
    while (n < end && chars + all[n]!.length + 1 <= MAX_READ_CHARS) chars += all[n++]!.length + 1;
    end = Math.max(start, n);
    body = all.slice(start - 1, end).join("\n");
  }
  const whole = start === 1 && end === total;
  const detail = whole ? `${total} line${total === 1 ? "" : "s"}` : `lines ${start}–${end} of ${total}`;
  const more = end < total ? `; read lines="${end + 1}-${Math.min(total, end + READ_LINES)}" for more` : "";
  return { text: `${r.rel} (${whole ? `all ${total} lines` : `lines ${start}-${end} of ${total}${more}`}):\n${body}`, detail };
}

export async function listFolder(r: Resolved): Promise<{ text: string; detail: string }> {
  const stat = await statOf(r.uri);
  if (!stat) throw new WorkspaceError(`${r.rel} doesn't exist.`);
  if (!(stat.type & vscode.FileType.Directory)) throw new WorkspaceError(`${r.rel} is a file; use read to see it.`);
  const entries = (await vscode.workspace.fs.readDirectory(r.uri))
    .filter(([name]) => name !== ".git")
    .sort(([a, at], [b, bt]) => Number(!(bt & vscode.FileType.Directory)) - Number(!(at & vscode.FileType.Directory)) || a.localeCompare(b));
  const shown = entries.slice(0, 300).map(([name, type]) => {
    if (type & vscode.FileType.Directory) return SKIP_DIRS.includes(name) ? `${name}/ (not listed: generated or installed files)` : `${name}/`;
    return name;
  });
  if (entries.length > shown.length) shown.push(`… and ${entries.length - shown.length} more`);
  const where = r.rel === "." ? "The project folder" : r.rel;
  return { text: entries.length ? `${where}:\n${shown.join("\n")}` : `${where} is empty.`, detail: `${entries.length} item${entries.length === 1 ? "" : "s"}` };
}

/** Plain text, any case, in the project's files (or under one folder or file); at most 80 matching lines. */
export async function searchText(query: string, under?: Resolved): Promise<{ text: string; detail: string }> {
  const folders = roots();
  if (!folders.length) throw new WorkspaceError("No folder is open in the editor, so there's no project to search.");
  let files: vscode.Uri[];
  const stat = under ? await statOf(under.uri) : null;
  if (under && !stat) throw new WorkspaceError(`${under.rel} doesn't exist.`);
  if (under && stat && !(stat.type & vscode.FileType.Directory)) files = [under.uri];
  else {
    const bases = under ? [under.uri] : folders.map((f) => f.uri);
    files = (await Promise.all(bases.map((b) => vscode.workspace.findFiles(new vscode.RelativePattern(b, "**/*"), EXCLUDE, 3000)))).flat();
  }
  const needle = query.toLowerCase();
  const hits: string[] = [];
  let filesWith = 0;
  const decoder = new TextDecoder();
  for (const uri of files.sort((a, b) => a.fsPath.localeCompare(b.fsPath))) {
    if (hits.length >= 80) break;
    if (isSecretFile(uri.fsPath)) continue;
    const s = await statOf(uri);
    if (!s || s.size > MAX_SEARCH_BYTES) continue;
    const bytes = await vscode.workspace.fs.readFile(uri);
    if (bytes.includes(0)) continue; // binary
    const lines = decoder.decode(bytes).split(/\r?\n/);
    const rel = vscode.workspace.asRelativePath(uri, folders.length > 1);
    let found = false;
    for (let i = 0; i < lines.length && hits.length < 80; i++) {
      if (!lines[i]!.toLowerCase().includes(needle)) continue;
      found = true;
      const line = lines[i]!.trim();
      hits.push(`${rel}:${i + 1}: ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`);
    }
    if (found) filesWith++;
  }
  if (!hits.length) return { text: `No matches for "${query}"${under ? ` in ${under.rel}` : ""}.`, detail: "no matches" };
  const capped = hits.length >= 80 ? "\n(Stopped at 80 matches: search for something more specific.)" : "";
  return { text: hits.join("\n") + capped, detail: `${hits.length}${capped ? "+" : ""} in ${filesWith} file${filesWith === 1 ? "" : "s"}` };
}

/** The editor's errors and warnings: for one file, or every file in the project the editor has checked. */
export function problems(r?: Resolved): { text: string; detail: string } {
  const folders = roots();
  const entries: Array<[vscode.Uri, readonly vscode.Diagnostic[]]> = r ? [[r.uri, vscode.languages.getDiagnostics(r.uri)]] : vscode.languages.getDiagnostics();
  const out: string[] = [];
  let errors = 0;
  let warnings = 0;
  for (const [uri, list] of entries) {
    if (uri.scheme !== "file" || isSecretFile(uri.fsPath) || !folders.some((f) => inside(f.uri.fsPath, uri.fsPath))) continue;
    const rel = vscode.workspace.asRelativePath(uri, folders.length > 1);
    for (const d of list) {
      if (d.severity !== vscode.DiagnosticSeverity.Error && d.severity !== vscode.DiagnosticSeverity.Warning) continue;
      const error = d.severity === vscode.DiagnosticSeverity.Error;
      if (error) errors++;
      else warnings++;
      if (out.length < 100)
        out.push(
          `${rel}:${d.range.start.line + 1}:${d.range.start.character + 1} ${error ? "error" : "warning"}: ${d.message}${d.source ? ` (${d.source})` : ""}`,
        );
    }
  }
  const detail =
    errors || warnings
      ? [errors && `${errors} error${errors === 1 ? "" : "s"}`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`].filter(Boolean).join(", ")
      : "none";
  if (!out.length) {
    const none = r ? `No errors or warnings in ${r.rel}.` : "No errors or warnings in the project.";
    return { text: `${none} (The editor knows about the files its language tools have checked, usually the open ones.)`, detail };
  }
  return { text: out.join("\n") + (errors + warnings > out.length ? `\n… and ${errors + warnings - out.length} more` : ""), detail };
}

/** The shell commands run in (Node's default with shell: true). */
export const shellName = () => (process.platform === "win32" ? "cmd.exe (Windows Command Prompt)" : "/bin/sh");

/**
 * For the agent's instructions: the project folder, its top-level files, scripts, what's open in the editor, and
 * what it started that's still running.
 */
export async function describeProject(running: string[] = []): Promise<string> {
  const folders = roots();
  const OS: Record<string, string> = { win32: "Windows", darwin: "macOS", linux: "Linux" };
  const lines = [`Operating system: ${OS[process.platform] ?? os.platform()}. Commands run in ${shellName()}.`];
  if (!folders.length) {
    lines.push("No folder is open in the editor: the actions can't be used. Ask the user to open their project folder.");
    return lines.join("\n");
  }
  for (const f of folders.slice(0, 4)) {
    let top: string[] = [];
    try {
      top = (await vscode.workspace.fs.readDirectory(f.uri))
        .filter(([name]) => name !== ".git")
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, type]) => (type & vscode.FileType.Directory ? `${name}/` : name));
    } catch {
      // unreadable: name only
    }
    lines.push(
      `${folders.length > 1 ? `Folder "${f.name}" (paths start with ${f.name}/)` : `Project folder: ${f.name}`}. Top level: ${top.slice(0, 60).join(", ")}${top.length > 60 ? ", …" : ""}`,
    );
    try {
      const pkg = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(f.uri, "package.json")))) as {
        scripts?: Record<string, string>;
        packageManager?: string;
      };
      const scripts = Object.keys(pkg.scripts ?? {});
      if (scripts.length)
        lines.push(
          `package.json scripts: ${scripts.slice(0, 30).join(", ")}${pkg.packageManager ? ` (package manager: ${pkg.packageManager.split("@")[0]})` : ""}`,
        );
    } catch {
      // no package.json
    }
  }
  const editor = vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === "file");
  if (editor && editor.document.uri.scheme === "file" && folders.some((f) => inside(f.uri.fsPath, editor.document.uri.fsPath))) {
    const s = editor.selection;
    const where = s.isEmpty ? `cursor on line ${s.active.line + 1}` : `lines ${s.start.line + 1}-${s.end.line + 1} selected`;
    lines.push(`Open in the editor: ${vscode.workspace.asRelativePath(editor.document.uri, folders.length > 1)} (${where}).`);
  }
  if (running.length) lines.push(`Running in the background, started by you (stop one with <stop>the command</stop>): ${running.join("; ")}`);
  return lines.join("\n").slice(0, 4_000);
}
