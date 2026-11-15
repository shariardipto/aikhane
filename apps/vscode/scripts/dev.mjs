// `pnpm dev:vscode`: builds the extension and opens a VS Code window that runs it (an Extension Development Host).
// Run that way, the extension talks to the local servers (http://localhost:5173) unless `aikhane.serverUrl` is set.
// Same as F5 with a "Run AiKhane extension" launch configuration, without needing one in .vscode/.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const build = spawnSync(process.execPath, [path.join(root, "build.mjs")], { cwd: root, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const editor = process.env.AIKHANE_EDITOR || "code"; // or cursor, windsurf, codium
if (!/^[\w.-]+$/.test(editor)) {
  console.error("AIKHANE_EDITOR should be the editor's command name: code, cursor, windsurf or codium.");
  process.exit(1);
}
const arg = `--extensionDevelopmentPath=${root}`;
const failed = () => {
  console.error(`Couldn't start "${editor}". Put it on your PATH (VS Code: "Shell Command: Install 'code' command in PATH"), or set AIKHANE_EDITOR.`);
  process.exit(1);
};
// The CLI is a .cmd on Windows, which runs through the shell: one command line, the path quoted.
const child = process.platform === "win32" ? spawn(`${editor} "${arg}"`, { stdio: "inherit", shell: true }) : spawn(editor, [arg], { stdio: "inherit" });
child.on("error", failed);
child.on("exit", (code) => code && failed());
