/**
 * What the extension (Node side) and its panel (the webview) send each other. The extension owns everything: the
 * sign-in, the API calls and the chat; the panel only shows the latest snapshot and reports clicks and typing.
 */

export type DeviceKind = "phone" | "tablet" | "computer" | "app" | "unknown";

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
  content: string;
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
      busy: boolean;
      /** A draft to put in the message box (from a command), once. */
      draft: string | null;
      error: string | null;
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
  | { type: "openLink"; url: string };
