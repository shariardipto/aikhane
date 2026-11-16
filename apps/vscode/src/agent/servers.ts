/**
 * Commands that keep running (dev servers, watchers): started in a terminal the person can see, which stays after
 * the agent's run. The agent waits only until it looks up (a local address, "ready", "listening"), it ends by itself,
 * or 30 seconds, then gets the output so far. Closing the terminal, Ctrl+C in it, or Stop on its card stops it with
 * everything it started; so does closing the editor.
 */
import { spawn } from "node:child_process";
import * as vscode from "vscode";
import { looksReady, stripAnsi } from "./clip.ts";
import { killTree } from "./commands.ts";

const STARTUP_MS = 30_000;
/** After it first looks ready: a moment more for the lines that follow (the address, warnings). */
const SETTLE_MS = 1_500;

export interface Server {
  readonly command: string;
  readonly name: string;
  readonly terminal: vscode.Terminal;
  /** Everything it printed, without colour codes. */
  output(): string;
  running(): boolean;
  /** Its exit code when it ends (null: stopped). */
  readonly exited: Promise<number | null>;
  stop(): void;
}

export type Startup = "ready" | "starting" | "exited" | "stopped";

export class Servers implements vscode.Disposable {
  private readonly all = new Set<Server>();

  start(command: string, cwd: string): Server {
    const name = `AiKhane: ${command.length > 40 ? `${command.slice(0, 39)}…` : command}`;
    const write = new vscode.EventEmitter<string>();
    const close = new vscode.EventEmitter<number | void>();
    let opened = false;
    let waiting = "";
    let output = "";
    let alive = true;
    // A terminal needs \r\n; what comes before it opens waits.
    const show = (text: string) => {
      const t = text.replace(/\r?\n/g, "\r\n");
      if (opened) write.fire(t);
      else waiting += t;
    };
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      detached: process.platform !== "win32", // its own process group, so the whole group can be stopped
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    const take = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      show(text);
      output += stripAnsi(text);
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const stop = () => {
      if (alive) killTree(child.pid);
    };

    const pty: vscode.Pseudoterminal = {
      onDidWrite: write.event,
      onDidClose: close.event,
      open: () => {
        opened = true;
        write.fire(`\x1b[2m$ ${command}\x1b[0m\r\n`);
        if (waiting) write.fire(waiting);
        waiting = "";
      },
      // The person closed the terminal.
      close: stop,
      handleInput: (data) => {
        if (data === "\x03") return stop(); // Ctrl+C
        write.fire(data === "\r" ? "\r\n" : data);
        child.stdin?.write(data === "\r" ? "\n" : data);
      },
    };
    const terminal = vscode.window.createTerminal({ name, pty, iconPath: new vscode.ThemeIcon("server-process") });
    terminal.show(true);

    let server!: Server;
    const exited = new Promise<number | null>((resolve) => {
      let done = false;
      const finish = (code: number | null, error?: Error) => {
        if (done) return; // "error" and "close" can both come
        done = true;
        alive = false;
        if (error) show(`\n${error.message}\n`);
        // The terminal stays, so its last lines can still be read.
        show(`\n\x1b[2m[${code === null ? "stopped" : `ended, exit code ${code}`}]\x1b[0m\n`);
        this.all.delete(server);
        resolve(code);
      };
      child.on("error", (err) => finish(null, err));
      child.on("close", (code) => finish(code));
    });
    server = { command, name, terminal, output: () => output, running: () => alive, exited, stop };
    this.all.add(server);
    return server;
  }

  /** Waits until it looks up, it ends, 30 seconds pass, or Stop (which stops it). */
  startup(server: Server, signal: AbortSignal): Promise<Startup> {
    const started = Date.now();
    let readyAt: number | null = null;
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const done = (how: Startup) => {
          clearInterval(timer);
          resolve(how);
        };
        if (!server.running()) return done("exited");
        if (signal.aborted) {
          server.stop();
          return done("stopped");
        }
        if (readyAt === null && looksReady(server.output())) readyAt = Date.now();
        if (readyAt !== null && Date.now() - readyAt >= SETTLE_MS) return done("ready");
        if (Date.now() - started >= STARTUP_MS) done("starting");
      }, 250);
    });
  }

  /** What's running now, for the agent's view of the project. */
  runningCommands(): string[] {
    return [...this.all].filter((s) => s.running()).map((s) => s.command);
  }

  /**
   * Stops what the agent started: the one whose command matches (exactly, else the one containing it), or all of
   * them. Waits up to 5 seconds for each to end. Returns the commands it stopped.
   */
  async stopMatching(command?: string): Promise<string[]> {
    const running = [...this.all].filter((s) => s.running());
    const want = command?.trim().toLowerCase();
    const exact = want ? running.filter((s) => s.command.trim().toLowerCase() === want) : running;
    const picked = exact.length ? exact : running.filter((s) => want && (s.command.toLowerCase().includes(want) || want.includes(s.command.toLowerCase())));
    for (const s of picked) s.stop();
    await Promise.all(picked.map((s) => Promise.race([s.exited, new Promise((r) => setTimeout(r, 5_000))])));
    return picked.map((s) => s.command);
  }

  /** Closing the editor (or the extension) stops them all. */
  dispose() {
    for (const s of this.all) s.stop();
  }
}
