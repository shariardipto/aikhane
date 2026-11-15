/**
 * Signing in, the Figma way: "Sign in" opens the AiKhane website's "Connect to VS Code" page with a fresh state and
 * PKCE challenge; the person clicks "Open AiKhane in VS Code" and the website opens <editor>://aikhane.aikhane/auth
 * with a one-time code, which this window swaps (with its verifier) for a sign-in of its own. If the link can't open
 * the editor, the website shows the code to type in "Enter a code". The sign-in is kept in VS Code's secret storage.
 */
import * as vscode from "vscode";
import { ApiError, type Api } from "./api.ts";
import { editorName, editorScheme, serverUrl } from "./environment.ts";
import { challengeFor, createState, createVerifier, normalizeCode } from "./pkce.ts";

const TOKEN_KEY = "aikhane.token";
const USER_KEY = "aikhane.user";
const PENDING_KEY = "aikhane.pendingSignIns";
/** A started sign-in is kept a little longer than the website's code lasts (10 minutes). */
const PENDING_MS = 15 * 60_000;

interface Pending {
  state: string;
  verifier: string;
  at: number;
}

export interface SignedInUser {
  name: string;
  email: string;
}

export class Auth {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  /** Waiting for the person to finish in the browser. */
  waiting = false;
  /** Why this editor was signed out (shown once in the panel). */
  notice: string | null = null;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly api: Api,
  ) {}

  token(): Thenable<string | undefined> {
    return this.ctx.secrets.get(TOKEN_KEY);
  }

  user(): SignedInUser | undefined {
    return this.ctx.globalState.get<SignedInUser>(USER_KEY);
  }

  async signedIn(): Promise<boolean> {
    return Boolean(await this.token());
  }

  /** Started sign-ins, kept in global state so any VS Code window can finish one. */
  private pendings(): Pending[] {
    return (this.ctx.globalState.get<Pending[]>(PENDING_KEY) ?? []).filter((p) => Date.now() - p.at < PENDING_MS);
  }

  async signIn(): Promise<void> {
    const verifier = createVerifier();
    const state = createState();
    await this.ctx.globalState.update(PENDING_KEY, [...this.pendings(), { state, verifier, at: Date.now() }].slice(-5));
    const url = `${serverUrl()}/connect/vscode?${new URLSearchParams({ state, challenge: challengeFor(verifier), editor: editorScheme() })}`;
    this.waiting = true;
    this.notice = null;
    this.changed.fire();
    const opened = await vscode.env.openExternal(vscode.Uri.parse(url));
    if (!opened) {
      void vscode.window.showWarningMessage(`Couldn't open the browser. Go to ${serverUrl()}/connect/vscode to sign in.`);
    }
  }

  /** vscode://aikhane.aikhane/auth?code=…&state=…, opened by the website. */
  async handleUri(uri: vscode.Uri): Promise<void> {
    if (uri.path !== "/auth") return;
    const query = new URLSearchParams(uri.query);
    const pending = this.pendings().find((p) => p.state === query.get("state"));
    const code = normalizeCode(query.get("code") ?? "");
    if (!pending || !code) {
      void vscode.window.showErrorMessage("That sign-in link isn't for this window, or it has expired. Click Sign in in the AiKhane panel again.");
      return;
    }
    await this.exchange(code, pending);
  }

  /** The fallback: the code the website shows, typed (or pasted) here. */
  async enterCode(): Promise<void> {
    const pending = this.pendings().at(-1);
    if (!pending) {
      const pick = await vscode.window.showInformationMessage("Click Sign in first: the AiKhane website then shows the code.", "Sign in");
      if (pick) await this.signIn();
      return;
    }
    const input = await vscode.window.showInputBox({
      title: "AiKhane: Enter a code",
      prompt: "The code shown on the AiKhane website",
      placeHolder: "ABCD-1234",
      ignoreFocusOut: true,
      validateInput: (v) => (normalizeCode(v) ? null : "8 letters and numbers, like ABCD-1234"),
    });
    const code = input ? normalizeCode(input) : null;
    if (code) await this.exchange(code, pending);
  }

  private async exchange(code: string, pending: Pending): Promise<void> {
    try {
      const r = await this.api.request<{ token: string; user: SignedInUser }>("/api/connect/exchange", {
        body: { code, verifier: pending.verifier },
        auth: false,
      });
      await this.ctx.secrets.store(TOKEN_KEY, r.token);
      await this.ctx.globalState.update(USER_KEY, r.user);
      await this.ctx.globalState.update(
        PENDING_KEY,
        this.pendings().filter((p) => p.state !== pending.state),
      );
      this.waiting = false;
      this.notice = null;
      this.changed.fire();
      void vscode.window.showInformationMessage(`Signed in to AiKhane as ${r.user.email}.`);
    } catch (err) {
      void vscode.window.showErrorMessage(err instanceof ApiError ? err.message : `Couldn't sign in: ${(err as Error).message}`);
    }
  }

  async signOut(): Promise<void> {
    if (await this.token()) await this.api.request("/api/auth/sign-out", { body: {} }).catch(() => {});
    await this.forget(null);
  }

  /** Forgets the sign-in (signed out here, elsewhere, or by the device limit), with why. */
  async forget(notice: string | null): Promise<void> {
    await this.ctx.secrets.delete(TOKEN_KEY);
    await this.ctx.globalState.update(USER_KEY, undefined);
    this.waiting = false;
    this.notice = notice;
    this.changed.fire();
  }

  /** After a 401: ask AiKhane why this editor was signed out (told once), then forget the sign-in. */
  async signedOutElsewhere(): Promise<void> {
    if (!(await this.token())) return;
    const why = await this.api.request<{ notice: { reason: "device_limit" | "remote" } | null }>("/api/devices/notice", { auth: false }).catch(() => null);
    const editor = editorName();
    const notice =
      why?.notice?.reason === "device_limit"
        ? `You were signed out: your account was signed in on another device, and ${editor} was the device used least recently. Sign in again to keep going.`
        : why?.notice?.reason === "remote"
          ? `You were signed out of ${editor} from another device. Sign in again to keep going.`
          : "Your sign-in has ended. Sign in again to keep going.";
    await this.forget(notice);
  }
}
