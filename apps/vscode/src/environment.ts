/** Where AiKhane is, which editor this is, and how this extension introduces itself to the API. */
import * as vscode from "vscode";

/** The editors whose links AiKhane can open (their link scheme → name); the website knows the same list. */
const EDITORS: Record<string, string> = {
  vscode: "VS Code",
  "vscode-insiders": "VS Code Insiders",
  vscodium: "VSCodium",
  cursor: "Cursor",
  windsurf: "Windsurf",
};

/** The link scheme the website should open to come back here (vscode://, cursor://…). */
export function editorScheme(): string {
  const scheme = vscode.env.uriScheme;
  return Object.hasOwn(EDITORS, scheme) ? scheme : "vscode";
}

export const editorName = () => EDITORS[editorScheme()] ?? "VS Code";

let development = false;
/** Run from this repo (F5): AiKhane is the local dev server, unless the setting says otherwise. */
export function setDevelopment(on: boolean) {
  development = on;
}
export const isDevelopment = () => development;

export function serverUrl(): string {
  const config = vscode.workspace.getConfiguration("aikhane").inspect<string>("serverUrl");
  const chosen = config?.workspaceFolderValue ?? config?.workspaceValue ?? config?.globalValue;
  const url = chosen || (development ? "http://localhost:5173" : config?.defaultValue) || "https://aikhane.com";
  return url.replace(/\/+$/, "");
}

const OS: Record<string, string> = { win32: "Windows", darwin: "Mac", linux: "Linux" };

/** "AiKhane-VSCode/0.1.0 (Windows; Cursor)": how Settings → Devices names this editor. */
export function userAgent(version: string): string {
  return `AiKhane-VSCode/${version} (${OS[process.platform] ?? "Linux"}; ${editorName()})`;
}
