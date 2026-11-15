/**
 * What gets sent with a message: only what the person picks (the selection, a file, or a problem with the code
 * around it), never the whole project. Secret files (.env, keys) are never read. Each piece remembers where it came
 * from, so a reply about it can be applied back there.
 */
import * as vscode from "vscode";
import { cap, isSecretFile, type ContextItem } from "./message.ts";

export { buildMessage, isSecretFile, type ContextItem } from "./message.ts";

/** Lines of code shown around a problem. */
const PROBLEM_LINES = 20;

const relPath = (uri: vscode.Uri) => vscode.workspace.asRelativePath(uri, false);
const newId = () => Math.random().toString(36).slice(2, 10);

function refuseSecret(doc: vscode.TextDocument): boolean {
  if (!isSecretFile(doc.uri.fsPath)) return false;
  void vscode.window.showWarningMessage("AiKhane doesn't read secret files like .env or keys, so this stays on your computer.");
  return true;
}

export function selectionContext(editor: vscode.TextEditor): ContextItem | null {
  const doc = editor.document;
  if (refuseSecret(doc)) return null;
  const sel = editor.selection;
  if (sel.isEmpty) return null;
  const range = new vscode.Range(sel.start, sel.end);
  const original = doc.getText(range);
  const { text, truncated } = cap(original);
  const path = relPath(doc.uri);
  const lines = sel.start.line === sel.end.line ? `${sel.start.line + 1}` : `${sel.start.line + 1}-${sel.end.line + 1}`;
  return {
    id: newId(),
    kind: "selection",
    label: `${path.split("/").pop()}:${lines}`,
    path,
    language: doc.languageId,
    text,
    truncated,
    target: { uri: doc.uri.toString(), range: [range.start.line, range.start.character, range.end.line, range.end.character], original },
  };
}

export function fileContext(doc: vscode.TextDocument): ContextItem | null {
  if (refuseSecret(doc)) return null;
  const original = doc.getText();
  const { text, truncated } = cap(original);
  const path = relPath(doc.uri);
  return {
    id: newId(),
    kind: "file",
    label: path.split("/").pop() ?? path,
    path,
    language: doc.languageId,
    text,
    truncated,
    target: { uri: doc.uri.toString(), range: null, original },
  };
}

export function problemContext(doc: vscode.TextDocument, diagnostic: { range: vscode.Range; message: string }): ContextItem | null {
  if (refuseSecret(doc)) return null;
  const start = Math.max(0, diagnostic.range.start.line - PROBLEM_LINES);
  const end = Math.min(doc.lineCount - 1, diagnostic.range.end.line + PROBLEM_LINES);
  const range = new vscode.Range(start, 0, end, doc.lineAt(end).text.length);
  const original = doc.getText(range);
  const path = relPath(doc.uri);
  return {
    id: newId(),
    kind: "problem",
    label: `${path.split("/").pop()}:${diagnostic.range.start.line + 1}`,
    path,
    language: doc.languageId,
    text: original,
    problem: `${diagnostic.message} (line ${diagnostic.range.start.line + 1})`,
    target: { uri: doc.uri.toString(), range: [range.start.line, range.start.character, range.end.line, range.end.character], original },
  };
}
