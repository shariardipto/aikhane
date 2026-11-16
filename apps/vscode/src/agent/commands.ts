/**
 * Commands the agent asks to run, after the person said Run: in the project folder, with no input (a prompt gets
 * end-of-input instead of hanging), CI=true so test runners run once instead of watching, stopped after 2 minutes
 * or when the person presses Stop. The whole output goes to the "AiKhane" output channel; the agent gets the start
 * and the end of it. Commands that keep running (dev servers, watchers) go to servers.ts instead.
 */
import { spawn, spawnSync } from "node:child_process";
import * as vscode from "vscode";
import { stripAnsi } from "./clip.ts";
export { clip } from "./clip.ts";

export const COMMAND_TIMEOUT_MS = 120_000;

export interface CommandResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  stopped: boolean;
}

let channel: vscode.OutputChannel | undefined;
export const outputChannel = () => (channel ??= vscode.window.createOutputChannel("AiKhane"));

/** Stops a process and everything it started (a shell, npm, the server under it). */
export function killTree(pid: number | undefined) {
  if (!pid) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
    else process.kill(-pid, "SIGKILL");
  } catch {
    // already gone
  }
}

export function runCommand(command: string, cwd: string, signal: AbortSignal, onOutput: (soFar: string) => void): Promise<CommandResult> {
  const log = outputChannel();
  log.appendLine(`\n$ ${command}    (in ${cwd})`);
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    let stopped = false;
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32", // its own process group, so the whole group can be stopped
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" },
    });
    const take = (chunk: Buffer) => {
      const text = stripAnsi(chunk.toString("utf8"));
      log.append(text);
      output += text;
      if (output.length > 400_000) output = output.slice(-200_000);
      onOutput(output);
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, COMMAND_TIMEOUT_MS);
    const stop = () => {
      stopped = true;
      killTree(child.pid);
    };
    signal.addEventListener("abort", stop, { once: true });
    let finished = false;
    const finish = (exitCode: number | null, error?: Error) => {
      if (finished) return; // "error" and "close" can both come
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (error) output += `\n${error.message}`;
      log.appendLine(`\n[exit ${exitCode ?? (timedOut ? "timeout" : "stopped")}]`);
      resolve({ exitCode, output: output.trimEnd(), timedOut, stopped });
    };
    child.on("error", (err) => finish(null, err));
    child.on("close", (code) => finish(timedOut || stopped ? null : code));
  });
}
