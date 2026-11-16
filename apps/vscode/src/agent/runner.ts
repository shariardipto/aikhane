/**
 * Runs the actions in one agent reply, in order, and says how each went (for its card and for the model).
 * Looking (read, list, search, problems) just happens. Edits wait for Accept / Reject in Ask before edits and are
 * saved at once in Edit automatically. Commands always wait for Run. Plan mode only looks. A rejected edit, a
 * skipped command or Stop ends the run: the rest is skipped and the agent waits for the person.
 */
import { applyEditBlocks, isReadOnly, lineChanges, type ActionResult, type AgentAction, type AgentMode, type ResultStatus } from "@repo/shared/agent";
import type { ActionButton, ActionStatus } from "../protocol.ts";
import { Changes, type EditRecord } from "./changes.ts";
import { clip, commandRisk, looksLongRunning } from "./clip.ts";
import { runCommand } from "./commands.ts";
import { Servers, type Server } from "./servers.ts";
import { documentText, listFolder, problems, readFile, resolvePath, searchText, statOf, WorkspaceError, type Resolved } from "./workspace.ts";

export interface ActionState {
  id: string;
  status: ActionStatus;
  detail?: string;
  output?: string;
  buttons?: ActionButton[];
  prompt?: string;
  /** A risky command waiting: its card warns. */
  risky?: boolean;
}

type Outcome = { status: ResultStatus; output: string; halt?: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tail = (s: string, n = 1_500) => (s.length > n ? `…${s.slice(-n)}` : s);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export class AgentRunner {
  readonly changes = new Changes();
  /** Dev servers and watchers it started (they keep running in their terminals). */
  readonly servers = new Servers();
  private readonly serverOf = new Map<string, Server>();
  private seq = 0;
  private readonly waiting = new Map<string, (op: ActionButton | "stop") => void>();
  private readonly records = new Map<string, EditRecord>();
  private readonly states = new Map<string, ActionState>();
  private lastEditAt = 0;

  /** changed: re-draw the panel soon. */
  constructor(private readonly changed: () => void) {}

  /** Fresh cards for a reply's actions. */
  prepare(count: number): ActionState[] {
    return Array.from({ length: count }, () => {
      const state: ActionState = { id: `a${++this.seq}`, status: "pending" };
      this.states.set(state.id, state);
      return state;
    });
  }

  /** Stop: every card that waits gets "stop". */
  stopWaiting() {
    for (const resolve of [...this.waiting.values()]) resolve("stop");
  }

  /**
   * A button on a card. While it waits, the button answers it; afterwards Review shows the change and Undo puts
   * the file back. Returns a note for the model when the person changed something it should know about.
   */
  async press(id: string, op: ActionButton): Promise<string | null> {
    const wait = this.waiting.get(id);
    if (wait) {
      wait(op);
      return null;
    }
    const server = this.serverOf.get(id);
    if (server && op === "terminal") server.terminal.show();
    if (server && op === "stopServer") server.stop();
    const record = this.records.get(id);
    const state = this.states.get(id);
    if (!record || !state) return null;
    if (op === "review") await this.changes.review(record);
    if (op === "undo" && (await this.changes.undo(record))) {
      state.status = "undone";
      state.buttons = [];
      this.changed();
      return `The user undid your change to ${record.rel}; it's back to how it was before that edit.`;
    }
    return null;
  }

  /** Undo all: the cards of those files' edits say so too. */
  markUndone(files: string[]) {
    for (const [id, record] of this.records) {
      const state = this.states.get(id);
      if (state && files.includes(record.rel) && (state.status === "done" || state.status === "waiting")) {
        state.status = "undone";
        state.buttons = [];
      }
    }
    this.changed();
  }

  private ask(state: ActionState, buttons: ActionButton[], prompt: string): Promise<ActionButton | "stop"> {
    state.status = "waiting";
    state.buttons = buttons;
    state.prompt = prompt;
    this.changed();
    return new Promise((resolve) => {
      this.waiting.set(state.id, (op) => {
        this.waiting.delete(state.id);
        state.prompt = undefined;
        state.buttons = [];
        resolve(op);
      });
    });
  }

  async execute(actions: AgentAction[], states: ActionState[], mode: AgentMode, signal: AbortSignal): Promise<{ results: ActionResult[]; halted: boolean }> {
    const results: ActionResult[] = [];
    let halted = false;
    for (const [i, action] of actions.entries()) {
      const state = states[i]!;
      if (halted || signal.aborted) {
        halted = true;
        state.status = "skipped";
        results.push({ action, status: "skipped", output: "Not done: the run stopped at an earlier step." });
        continue;
      }
      let outcome: Outcome;
      try {
        if (mode === "plan" && !isReadOnly(action)) {
          state.status = "denied";
          state.detail = "Plan mode only looks";
          outcome = {
            status: "denied",
            output: "Plan mode: only read, list, search and problems work. Finish the plan instead; the user starts the changes from it.",
          };
        } else {
          outcome = await this.one(action, state, mode, signal);
        }
      } catch (err) {
        const denied = err instanceof WorkspaceError && err.denied;
        const message = err instanceof WorkspaceError ? err.message : `It didn't work: ${(err as Error).message}`;
        state.status = denied ? "denied" : "failed";
        state.detail = message;
        outcome = { status: denied ? "denied" : "failed", output: message };
      }
      results.push({ action, status: outcome.status, output: outcome.output });
      if (outcome.halt) halted = true;
      this.changed();
    }
    return { results, halted };
  }

  private async one(action: AgentAction, state: ActionState, mode: AgentMode, signal: AbortSignal): Promise<Outcome> {
    switch (action.type) {
      case "read": {
        const r = await readFile(resolvePath(action.path), action.from, action.to);
        return this.looked(state, r);
      }
      case "list":
        return this.looked(state, await listFolder(resolvePath(action.path)));
      case "search":
        return this.looked(state, await searchText(action.query, action.path ? resolvePath(action.path) : undefined));
      case "problems": {
        // Language tools take a moment to check a file that was just changed.
        if (Date.now() - this.lastEditAt < 3_000) await sleep(1_500);
        return this.looked(state, problems(action.path ? resolvePath(action.path) : undefined));
      }
      case "edit":
      case "write":
        return this.edit(action, state, mode);
      case "run":
        return this.run(action.command, Boolean(action.background) || looksLongRunning(action.command), mode, state, signal);
      case "stop":
        return this.stopServers(action.command, state);
    }
  }

  private looked(state: ActionState, r: { text: string; detail: string }): Outcome {
    state.status = "done";
    state.detail = r.detail;
    return { status: "ok", output: r.text };
  }

  private async edit(action: Extract<AgentAction, { type: "edit" | "write" }>, state: ActionState, mode: AgentMode): Promise<Outcome> {
    const r: Resolved = resolvePath(action.path);
    const exists = Boolean(await statOf(r.uri));
    const current = exists ? await documentText(r) : null;
    let next: string;
    if (action.type === "write") next = action.content;
    else if (current === null) {
      if (action.blocks.length && action.blocks.every((b) => !b.search)) next = action.blocks.map((b) => b.replace).join("\n");
      else throw new WorkspaceError(`${r.rel} doesn't exist. Use write to create it.`);
    } else {
      const applied = applyEditBlocks(current, action.blocks);
      if (!applied.ok) throw new WorkspaceError(`Edit of ${r.rel} not made: ${applied.error}`);
      next = applied.text;
    }
    if (current !== null && next === current) {
      state.status = "done";
      state.detail = "already like this";
      return { status: "ok", output: `${r.rel} already has this; nothing changed.` };
    }
    const { added, removed } = lineChanges(current ?? "", next);
    const size = current === null ? `new file, ${plural(next.split("\n").length, "line")}` : `+${added} −${removed}`;
    state.detail = size;

    if (mode === "auto") {
      const record = await this.changes.applyNow(r, next);
      this.records.set(state.id, record);
      this.lastEditAt = Date.now();
      state.status = "done";
      state.buttons = ["review", "undo"];
      return { status: "ok", output: `${current === null ? "Created" : "Changed"} and saved ${r.rel} (${size}).` };
    }

    const record = await this.changes.propose(r, next);
    this.records.set(state.id, record);
    const op = await this.ask(
      state,
      ["review", "reject", "accept"],
      "Check the change in the editor: keep it, edit it, or undo parts with the diff's arrows. Then Accept or Reject.",
    );
    if (op === "accept") {
      const kept = await this.changes.accept(record);
      this.lastEditAt = Date.now();
      state.status = "done";
      state.detail = kept.adjusted ? `+${kept.added} −${kept.removed}, with your changes` : size;
      state.buttons = ["review", "undo"];
      return {
        status: "ok",
        output: kept.adjusted
          ? `The user accepted the change to ${r.rel} with their own adjustments (+${kept.added} −${kept.removed} in the end); it's saved. Read it again before changing it further.`
          : `The user accepted the change; ${r.rel} is saved (${size}).`,
      };
    }
    await this.changes.reject(record);
    this.records.delete(state.id);
    state.status = op === "stop" ? "skipped" : "rejected";
    return op === "stop"
      ? { status: "skipped", output: `Not made: the user pressed Stop. ${r.rel} is unchanged.`, halt: true }
      : { status: "rejected", output: `The user rejected the change to ${r.rel}; it's unchanged. Wait for them to say what they want instead.`, halt: true };
  }

  /**
   * A command. Edit automatically runs routine ones (checks, tests, builds, the dev server, git status) without
   * asking; everything else waits for Run, and a risky one (stopping other programs, deleting folders, git push…)
   * says so first.
   */
  private async run(command: string, background: boolean, mode: AgentMode, state: ActionState, signal: AbortSignal): Promise<Outcome> {
    const root = resolvePath(".");
    const risk = commandRisk(command);
    const where = root.root.name;
    state.risky = risk === "risky";
    const op =
      mode === "auto" && risk === "routine"
        ? "run"
        : await this.ask(
            state,
            ["skip", "run"],
            risk === "risky"
              ? `Careful: this command can reach beyond this task, like stopping other programs (your other servers too), deleting folders, changing git history or publishing. Run it in ${where} only if you're sure.`
              : background
                ? `Start this in ${where}? It keeps running in a terminal you can see, until you stop it.`
                : `Run this command in ${where}?`,
          );
    if (op !== "run") {
      state.status = "skipped";
      return {
        status: "skipped",
        output: op === "stop" ? "Not run: the user pressed Stop." : "The user chose not to run this command. Wait for them to say what they want instead.",
        halt: true,
      };
    }
    if (background) return this.serve(command, root.root.uri.fsPath, state, signal);
    state.status = "running";
    state.detail = "running…";
    this.changed();
    let last = 0;
    const result = await runCommand(command, root.root.uri.fsPath, signal, (soFar) => {
      if (Date.now() - last < 200) return;
      last = Date.now();
      state.output = tail(soFar);
      this.changed();
    });
    state.output = tail(result.output);
    if (result.stopped) {
      state.status = "skipped";
      state.detail = "stopped";
      return { status: "skipped", output: `The user stopped the command.\n${clip(result.output)}`, halt: true };
    }
    if (result.timedOut) {
      state.status = "failed";
      state.detail = "stopped after 2 minutes";
      return {
        status: "failed",
        output: `It was stopped after 2 minutes and is NOT running any more (it may have waited for input, or it doesn't end by itself). For something that keeps running, like a dev server or a watcher, use <run background="true">. Output before it was stopped:\n${clip(result.output) || "(none)"}`,
      };
    }
    state.status = result.exitCode === 0 ? "done" : "failed";
    state.detail = `exit code ${result.exitCode ?? "?"}`;
    return { status: result.exitCode === 0 ? "ok" : "failed", output: `Exit code ${result.exitCode ?? "unknown"}.\n${clip(result.output) || "(no output)"}` };
  }

  /** Stops what the agent started in the background (one command, or all): never anything else. */
  private async stopServers(command: string | undefined, state: ActionState): Promise<Outcome> {
    state.status = "running";
    state.detail = "stopping…";
    this.changed();
    const stopped = await this.servers.stopMatching(command);
    state.status = "done";
    if (!stopped.length) {
      state.detail = "nothing to stop";
      const running = this.servers.runningCommands();
      return {
        status: "ok",
        output: running.length
          ? `Nothing you started matches "${command}". Running now: ${running.join(", ")}.`
          : "Nothing you started in the background is running. Anything else the user has to stop themselves; don't stop processes by name.",
      };
    }
    state.detail = stopped.length === 1 ? "stopped" : `stopped ${stopped.length}`;
    return { status: "ok", output: `Stopped: ${stopped.join(", ")}. Its terminal stays open with its last output.` };
  }

  /** A dev server or watcher: in its own terminal, still running after the run; the agent gets how it started. */
  private async serve(command: string, cwd: string, state: ActionState, signal: AbortSignal): Promise<Outcome> {
    state.status = "running";
    state.detail = "starting…";
    this.changed();
    const server = this.servers.start(command, cwd);
    this.serverOf.set(state.id, server);
    let seen = 0;
    const live = setInterval(() => {
      if (server.output().length === seen) return;
      seen = server.output().length;
      state.output = tail(server.output());
      this.changed();
    }, 400);
    const how = await this.servers.startup(server, signal);
    clearInterval(live);
    state.output = tail(server.output());
    if (how === "stopped") {
      state.status = "skipped";
      state.detail = "stopped";
      return { status: "skipped", output: `The user pressed Stop, so it was stopped.\n${clip(server.output())}`, halt: true };
    }
    if (how === "exited") {
      const code = await server.exited;
      state.status = code === 0 ? "done" : "failed";
      state.detail = `ended, exit code ${code ?? "?"}`;
      return {
        status: code === 0 ? "ok" : "failed",
        output: `It ended by itself (exit code ${code ?? "unknown"}), so it isn't running.\n${clip(server.output()) || "(no output)"}`,
      };
    }
    state.detail = how === "ready" ? "running in a terminal" : "still starting, in a terminal";
    state.buttons = ["terminal", "stopServer"];
    // Later, when it ends (the person stops it, or it crashes), its card says so.
    void server.exited.then((code) => {
      state.status = code === null || code === 0 ? "done" : "failed";
      state.detail = code === null ? "stopped" : `ended, exit code ${code}`;
      state.buttons = [];
      state.output = tail(server.output());
      this.changed();
    });
    return {
      status: "ok",
      output:
        `It's running in the background, in the terminal "${server.name}" (the user can see it there; it keeps running until they stop it). ` +
        `${how === "ready" ? "It looks ready." : "After 30 seconds it hadn't said it was ready; it may still be starting."} Output so far:\n${clip(server.output()) || "(none yet)"}`,
    };
  }
}
