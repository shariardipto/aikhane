/**
 * What the extension (Node side) and its panel (the webview) send each other. The extension owns everything: the
 * sign-in, the API calls and the chat; the panel only shows the latest snapshot and reports clicks and typing.
 */

import type { AgentAction, AgentMode } from "@repo/shared/agent";

export type DeviceKind = "phone" | "tablet" | "computer" | "app" | "unknown";
export type { AgentMode };

/** An action's state on its card. unknown: from an older chat, with no result saved for it. */
export type ActionStatus = "pending" | "waiting" | "running" | "done" | "failed" | "denied" | "rejected" | "skipped" | "undone" | "unknown";
/** Buttons a card can show: Accept / Reject (an edit waiting), Run / Skip (a command waiting), Review, Undo. */
export type ActionButton = "review" | "accept" | "reject" | "undo" | "run" | "skip" | "terminal" | "stopServer";

/** A reply from the agent: its text, and its actions as cards. */
export type UiPart =
  | { kind: "text"; text: string }
  | {
      kind: "action";
      /** null: an action from an older chat (no buttons). */
      id: string | null;
      type: AgentAction["type"];
      verb: string;
      target: string;
      status: ActionStatus;
      /** "+3 −1", "lines 1–400 of 950", "exit code 1", or why it failed. */
      detail?: string;
      /** A command's output (the end of it). */
      output?: string;
      buttons?: ActionButton[];
      /** While it waits: what the person should do. */
      prompt?: string;
      /** A risky command (stopping other programs, deleting folders, git push…): the card warns. */
      risky?: boolean;
    };

export interface UsageWindow {
  kind: "FIVE_HOUR" | "WEEKLY";
  percentUsed: number;
  resetsAt: string | null;
}

export interface ModelOption {
  id: string;
  name: string;
  description: string | null;
  locked: boolean;
  unavailable?: boolean;
}

export interface ChatListItem {
  id: string;
  title: string;
  updatedAt: string;
}

/** Something attached to the next message: the selection, a whole file, or a problem (error) with its code. */
export interface ContextChip {
  id: string;
  kind: "selection" | "file" | "problem";
  label: string;
}

export interface UiMessage {
  role: "user" | "assistant";
  /** Its place in the chat (messages that carry only results aren't shown, so the list can have gaps). */
  index: number;
  content: string;
  /** Agent replies: text and action cards, in order (content is then empty). */
  parts?: UiPart[];
  /** The reply is still coming. */
  streaming?: boolean;
  /** "Thinking…" before the first words. */
  thinking?: boolean;
  error?: string;
  /** The reply can be applied to the code it was asked about (the selection or file). */
  canApply?: boolean;
}

export type PanelState =
  | {
      view: "signedOut";
      editor: string;
      /** Waiting for the browser to finish the sign-in. */
      waiting: boolean;
      /** Why this editor was signed out (another device, the limit), told once. */
      notice: string | null;
    }
  | {
      view: "signedIn";
      editor: string;
      user: { name: string; email: string };
      /** Shown only near a limit (see usage-notice.ts). */
      usage: UsageWindow[];
      models: ModelOption[];
      modelId: string;
      chats: ChatListItem[];
      showChats: boolean;
      chat: { id: string | null; title: string; messages: UiMessage[] };
      chips: ContextChip[];
      /** How the agent works: ask before edits, edit automatically, or plan (read only). */
      agentMode: AgentMode;
      run: {
        /** Stopped after the step limit: Continue goes on. */
        paused: boolean;
        /** Plan mode finished with a plan: Start carries it out. */
        planReady: boolean;
        /** Files the last run changed (Review, Undo all), once it's over. */
        changed: string[];
      };
      busy: boolean;
      /** A draft to put in the message box (from a command), once. */
      draft: string | null;
      error: string | null;
      /** The panel couldn't load (the server didn't answer): the error offers Try again. */
      canRetry: boolean;
    };

export type ToPanel = { type: "state"; state: PanelState };

export type FromPanel =
  | { type: "ready" }
  | { type: "signIn" }
  | { type: "enterCode" }
  | { type: "send"; text: string }
  | { type: "stop" }
  | { type: "model"; id: string }
  /** A limit's reset time has come: load usage again. */
  | { type: "refreshUsage" }
  /** The composer's +: pick the selected code, the current file or another file. */
  | { type: "addContext" }
  | { type: "newChat" }
  | { type: "toggleChats"; show: boolean }
  | { type: "openChat"; id: string }
  | { type: "deleteChat"; id: string }
  | { type: "removeChip"; id: string }
  | { type: "copy"; code: string }
  | { type: "insert"; code: string }
  | { type: "apply"; code: string; messageIndex: number }
  | { type: "openWebsite"; path?: string }
  /** A link in a reply (http/https only). */
  | { type: "openLink"; url: string }
  | { type: "agentMode"; mode: AgentMode }
  /** A button on an action card. */
  | { type: "action"; id: string; op: ActionButton }
  /** After the step limit. */
  | { type: "continue" }
  /** Plan mode's plan: carry it out, asking before edits or editing automatically. */
  | { type: "startPlan"; mode: "ask" | "auto" }
  | { type: "reviewChanges" }
  /** Load the panel again after it couldn't. */
  | { type: "retry" }
  | { type: "undoAll" };
