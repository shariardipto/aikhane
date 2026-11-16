/**
 * The AiKhane extension for VS Code (and Cursor, Windsurf, VSCodium): AiKhane's Code workspace in the sidebar.
 * Only the Code workspace: the sign-in it gets from the website can't reach Chat, images, settings or payments.
 */
import * as vscode from "vscode";
import { Api } from "./api.ts";
import { Auth } from "./auth.ts";
import { fileContext, problemContext, selectionContext } from "./context.ts";
import { isDevelopment, serverUrl, setDevelopment, userAgent } from "./environment.ts";
import { CodePanel } from "./panel.ts";
import { ORIGINAL_SCHEME } from "./agent/changes.ts";
import { createDeviceId } from "./pkce.ts";

const DEVICE_KEY = "aikhane.deviceId";

/** "Fix with AiKhane" on errors and warnings (the light bulb). */
class FixProvider implements vscode.CodeActionProvider {
  provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const problem = context.diagnostics.find((d) => d.severity === vscode.DiagnosticSeverity.Error || d.severity === vscode.DiagnosticSeverity.Warning);
    if (!problem) return [];
    const action = new vscode.CodeAction("Fix with AiKhane", vscode.CodeActionKind.QuickFix);
    action.command = { command: "aikhane.fixProblem", title: "Fix with AiKhane", arguments: [document.uri, problem.range, problem.message] };
    action.diagnostics = [problem];
    return [action];
  }
}

export function activate(ctx: vscode.ExtensionContext): void {
  setDevelopment(ctx.extensionMode === vscode.ExtensionMode.Development);
  const version = (ctx.extension.packageJSON as { version: string }).version;
  let deviceId = ctx.globalState.get<string>(DEVICE_KEY);
  if (!deviceId) {
    deviceId = createDeviceId();
    void ctx.globalState.update(DEVICE_KEY, deviceId);
  }

  // The API and the sign-in need each other: the API carries the sign-in, and a 401 ends it.
  let auth: Auth | undefined;
  const api = new Api({
    base: serverUrl,
    token: async () => auth?.token(),
    headers: () => ({ "user-agent": userAgent(version), "x-ak-device": deviceId }),
    onUnauthorized: () => void auth?.signedOutElsewhere(),
    development: isDevelopment,
  });
  auth = new Auth(ctx, api);
  const panel = new CodePanel(ctx, api, auth);

  const syncSignedIn = async () => vscode.commands.executeCommand("setContext", "aikhane.signedIn", await auth!.signedIn());
  void syncSignedIn();

  const editor = () => {
    const e = vscode.window.activeTextEditor;
    if (!e) void vscode.window.showInformationMessage("Open a file first.");
    return e;
  };

  ctx.subscriptions.push(
    auth.onDidChange(() => void syncSignedIn()),
    vscode.window.registerWebviewViewProvider(CodePanel.viewId, panel, { webviewOptions: { retainContextWhenHidden: true } }),
    // Dev servers the agent started stop with the editor.
    panel.agent.servers,
    vscode.window.registerUriHandler({ handleUri: (uri) => auth!.handleUri(uri) }),
    vscode.workspace.registerTextDocumentContentProvider("aikhane-proposed", { provideTextDocumentContent: (uri) => panel.proposal(uri.query) }),
    // The agent's diffs: the file before its change, on the left.
    vscode.workspace.registerTextDocumentContentProvider(ORIGINAL_SCHEME, { provideTextDocumentContent: (uri) => panel.agent.changes.original(uri.query) }),
    vscode.languages.registerCodeActionsProvider({ scheme: "file" }, new FixProvider(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("aikhane.serverUrl") && void auth!.forget(null)),

    vscode.commands.registerCommand("aikhane.signIn", async () => {
      await panel.reveal();
      await auth!.signIn();
    }),
    vscode.commands.registerCommand("aikhane.enterCode", () => auth!.enterCode()),
    vscode.commands.registerCommand("aikhane.signOut", () => auth!.signOut()),
    vscode.commands.registerCommand("aikhane.newChat", () => panel.newChat()),
    vscode.commands.registerCommand("aikhane.history", () => panel.toggleChats()),
    vscode.commands.registerCommand("aikhane.openWebsite", () => vscode.env.openExternal(vscode.Uri.parse(`${serverUrl()}/code`))),

    vscode.commands.registerCommand("aikhane.askSelection", async () => {
      const e = editor();
      if (!e) return;
      if (e.selection.isEmpty) return void vscode.window.showInformationMessage("Select some code first.");
      const item = selectionContext(e);
      if (item) await panel.attach(item);
    }),
    vscode.commands.registerCommand("aikhane.explainFile", async (uri?: vscode.Uri) => {
      const doc = uri instanceof vscode.Uri ? await vscode.workspace.openTextDocument(uri) : editor()?.document;
      const item = doc && fileContext(doc);
      if (item) await panel.attach(item, "Explain what this file does and how it works.");
    }),
    vscode.commands.registerCommand("aikhane.fixProblem", async (uri?: vscode.Uri, range?: vscode.Range, message?: string) => {
      const e = vscode.window.activeTextEditor;
      const doc = uri ? await vscode.workspace.openTextDocument(uri) : e?.document;
      const problem =
        range && message
          ? { range, message }
          : doc &&
            vscode.languages.getDiagnostics(doc.uri).find((d) => !e || d.range.contains(e.selection.active) || d.range.start.line === e.selection.active.line);
      if (!doc || !problem) return void vscode.window.showInformationMessage("Put the cursor on an error first.");
      const item = problemContext(doc, problem);
      if (item) await panel.attach(item, "Fix this problem and show the corrected code.");
    }),
  );
}

export function deactivate(): void {}
