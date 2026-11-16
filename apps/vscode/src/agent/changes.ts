/**
 * The agent's edits to files.
 *
 * Ask before edits: the change goes into the editor's copy of the file (not saved) and a diff opens, the file
 * itself on the right, so the person can keep it all, revert parts with the diff's arrows, or type their own
 * changes; Accept saves what's there, Reject puts the file back.
 * Edit automatically: the change is saved at once; Review shows the diff, Undo puts the file back.
 * Every file changed in a run keeps its text from before the run, for Undo all.
 */
import * as vscode from "vscode";
import { lineChanges } from "@repo/shared/agent";
import { statOf, type Resolved } from "./workspace.ts";

export const ORIGINAL_SCHEME = "aikhane-original";

const toLf = (s: string) => s.replace(/\r\n/g, "\n");

export interface EditRecord {
  uri: vscode.Uri;
  rel: string;
  /** null: the file didn't exist. */
  before: string | null;
  /** What the agent wrote (\n line endings). */
  proposed: string;
  /** What was kept (accepted, saved), \n line endings. */
  after?: string;
  /** Ask before edits: the editor's copy had unsaved changes before the agent's. */
  wasDirty?: boolean;
  /** The left side of the diff (the text before). */
  originalUri: vscode.Uri;
}

export class Changes {
  private readonly originals = new Map<string, string>();
  /** Files changed in the current run: their text before it (null: created by it). */
  private readonly runFiles = new Map<string, { uri: vscode.Uri; rel: string; before: string | null }>();
  private seq = 0;

  /** For the diff's left side (aikhane-original:…?key). */
  original(key: string): string {
    return this.originals.get(key) ?? "";
  }

  startRun() {
    this.runFiles.clear();
  }

  get changedFiles(): Array<{ uri: vscode.Uri; rel: string; before: string | null }> {
    return [...this.runFiles.values()];
  }

  private remember(r: Resolved, before: string | null) {
    const key = r.uri.toString();
    if (!this.runFiles.has(key)) this.runFiles.set(key, { uri: r.uri, rel: r.rel, before });
  }

  private originalUri(r: Resolved, before: string | null): vscode.Uri {
    const key = String(++this.seq);
    this.originals.set(key, before ?? "");
    if (this.originals.size > 200) this.originals.delete(this.originals.keys().next().value!);
    return vscode.Uri.from({ scheme: ORIGINAL_SCHEME, path: r.uri.path, query: key });
  }

  /** The editor's document, if the file exists. */
  private async document(uri: vscode.Uri): Promise<vscode.TextDocument | null> {
    return (await statOf(uri)) ? vscode.workspace.openTextDocument(uri) : null;
  }

  /** Replaces a document's text with the smallest edit (keeps the cursor, folds and undo history sensible). */
  private async setText(doc: vscode.TextDocument, text: string): Promise<boolean> {
    const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
    const next = toLf(text).replace(/\n/g, eol);
    const now = doc.getText();
    if (now === next) return true;
    let start = 0;
    while (start < now.length && start < next.length && now[start] === next[start]) start++;
    let end = 0;
    while (end < now.length - start && end < next.length - start && now[now.length - 1 - end] === next[next.length - 1 - end]) end++;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(start), doc.positionAt(now.length - end)), next.slice(start, next.length - end));
    return vscode.workspace.applyEdit(edit);
  }

  private async showDiff(record: EditRecord, title: string) {
    await vscode.commands.executeCommand("vscode.diff", record.originalUri, record.uri, title, { preview: false });
  }

  private async closeDiff(record: EditRecord) {
    const wanted = record.originalUri.toString();
    const tabs = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .filter((t) => t.input instanceof vscode.TabInputTextDiff && t.input.original.toString() === wanted);
    if (tabs.length) await vscode.window.tabGroups.close(tabs);
  }

  /** Ask before edits: the change in the editor (unsaved), with the diff open. */
  async propose(r: Resolved, text: string): Promise<EditRecord> {
    let doc = await this.document(r.uri);
    const before = doc ? toLf(doc.getText()) : null;
    const record: EditRecord = {
      uri: r.uri,
      rel: r.rel,
      before,
      proposed: toLf(text),
      wasDirty: doc?.isDirty ?? false,
      originalUri: this.originalUri(r, before),
    };
    if (!doc) {
      const edit = new vscode.WorkspaceEdit();
      edit.createFile(r.uri, { ignoreIfExists: true });
      if (!(await vscode.workspace.applyEdit(edit))) throw new Error(`couldn't create ${r.rel}`);
      doc = await vscode.workspace.openTextDocument(r.uri);
    }
    if (!(await this.setText(doc, text))) throw new Error(`the editor didn't take the change to ${r.rel}`);
    const name = r.rel.split("/").pop();
    await this.showDiff(record, `${name}: AiKhane's change (keep, edit or revert parts, then Accept)`);
    return record;
  }

  /** Accept: saves what the person kept. Says whether they changed the agent's version. */
  async accept(record: EditRecord): Promise<{ adjusted: boolean; added: number; removed: number }> {
    const doc = await vscode.workspace.openTextDocument(record.uri);
    const kept = toLf(doc.getText());
    if (!(await doc.save())) throw new Error(`couldn't save ${record.rel}`);
    record.after = kept;
    this.remember({ uri: record.uri, rel: record.rel } as Resolved, record.before);
    await this.closeDiff(record);
    return { adjusted: kept !== record.proposed, ...lineChanges(record.before ?? "", kept) };
  }

  /** Reject (or Stop while waiting): the file as it was. */
  async reject(record: EditRecord): Promise<void> {
    await this.closeDiff(record);
    if (record.before === null) {
      const edit = new vscode.WorkspaceEdit();
      edit.deleteFile(record.uri, { ignoreIfNotExists: true });
      await vscode.workspace.applyEdit(edit);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(record.uri);
    await this.setText(doc, record.before);
    // Back to the saved file: save, unless the person had unsaved changes of their own before.
    if (!record.wasDirty) await doc.save();
  }

  /** Edit automatically: saved at once. */
  async applyNow(r: Resolved, text: string): Promise<EditRecord> {
    const doc = await this.document(r.uri);
    const before = doc ? toLf(doc.getText()) : null;
    const record: EditRecord = { uri: r.uri, rel: r.rel, before, proposed: toLf(text), after: toLf(text), originalUri: this.originalUri(r, before) };
    if (doc) {
      if (!(await this.setText(doc, text))) throw new Error(`the editor didn't take the change to ${r.rel}`);
      if (!(await doc.save())) throw new Error(`couldn't save ${r.rel}`);
    } else {
      await vscode.workspace.fs.writeFile(r.uri, new TextEncoder().encode(text));
    }
    this.remember(r, before);
    return record;
  }

  /** The change next to the text before it. */
  async review(record: EditRecord) {
    const name = record.rel.split("/").pop();
    if (!(await statOf(record.uri))) return void vscode.window.showInformationMessage(`${record.rel} doesn't exist any more.`);
    await this.showDiff(record, `${name}: before ↔ now`);
  }

  /** One change undone: the file as it was before it (asks first if the file changed again since). */
  async undo(record: EditRecord): Promise<boolean> {
    const doc = await this.document(record.uri);
    const now = doc ? toLf(doc.getText()) : null;
    if (record.after !== undefined && now !== record.after) {
      const pick = await vscode.window.showWarningMessage(
        `${record.rel} has changed since this edit. Put it back to how it was before the edit anyway? Later changes to it are lost.`,
        { modal: true },
        "Put it back",
      );
      if (pick !== "Put it back") return false;
    }
    await this.restore(record.uri, record.before);
    return true;
  }

  private async restore(uri: vscode.Uri, before: string | null) {
    if (before === null) {
      const edit = new vscode.WorkspaceEdit();
      edit.deleteFile(uri, { ignoreIfNotExists: true });
      await vscode.workspace.applyEdit(edit);
      return;
    }
    const doc = await this.document(uri);
    if (!doc) return void (await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(before)));
    await this.setText(doc, before);
    await doc.save();
  }

  /** Every file the last run changed, back to how it was before the run. */
  async undoRun(): Promise<string[] | null> {
    const files = this.changedFiles;
    if (!files.length) return [];
    const pick = await vscode.window.showWarningMessage(
      `Undo all of AiKhane's changes from the last run? ${files.length === 1 ? files[0]!.rel : `${files.length} files`} go back to how they were.`,
      { modal: true },
      "Undo all",
    );
    if (pick !== "Undo all") return null;
    for (const f of files) await this.restore(f.uri, f.before);
    this.runFiles.clear();
    return files.map((f) => f.rel);
  }

  /** Review the run: pick a file, see its diff from before the run. */
  async reviewRun() {
    const files = this.changedFiles;
    if (!files.length) return;
    const pick =
      files.length === 1
        ? files[0]
        : await vscode.window
            .showQuickPick(
              files.map((f) => ({ label: f.rel, description: f.before === null ? "new file" : undefined, f })),
              { placeHolder: "See what changed in…" },
            )
            .then((p) => p?.f);
    if (!pick) return;
    const record: EditRecord = {
      uri: pick.uri,
      rel: pick.rel,
      before: pick.before,
      proposed: "",
      originalUri: this.originalUri({ uri: pick.uri, rel: pick.rel } as Resolved, pick.before),
    };
    await this.review(record);
  }
}
