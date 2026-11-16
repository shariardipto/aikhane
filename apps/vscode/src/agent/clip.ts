/**
 * Command output, for the agent and the panel (no vscode here, so tests can use it): long output keeps its start and
 * its end; colour codes come off; and two guesses about commands that keep running (dev servers, watchers).
 */
const KEEP_HEAD = 3_000;
const KEEP_TAIL = 9_000;

export function clip(output: string): string {
  if (output.length <= KEEP_HEAD + KEEP_TAIL) return output;
  return `${output.slice(0, KEEP_HEAD)}\n… (${output.length - KEEP_HEAD - KEEP_TAIL} characters left out) …\n${output.slice(-KEEP_TAIL)}`;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;
export const stripAnsi = (s: string) => s.replace(ANSI, "");

/**
 * Commands that don't finish by themselves: dev servers, preview servers, watchers. They run in a terminal and keep
 * running, instead of being stopped after 2 minutes. A wrong guess costs nothing: something that ends quickly is
 * reported like any command.
 */
export function looksLongRunning(command: string): boolean {
  const c = command.trim().toLowerCase();
  return [
    /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview|watch)(:\S+)?\b/,
    /\b(next|vite|nuxt|nuxi|astro|remix|gatsby|ng|vue-cli-service|svelte-kit|expo|react-scripts|webpack-dev-server)\s+(dev|serve|start|preview|develop)\b/,
    /\bnpx\s+(serve|http-server|live-server|vite)\b/,
    /\b(nodemon|ts-node-dev|tsx\s+watch|live-server|http-server|browser-sync)\b/,
    /(^|\s)--watch\b|\bwatch\s*$/,
    /\bpython3?\s+(-m\s+)?(http\.server|manage\.py\s+runserver)\b|\bflask\s+run\b|\b(uvicorn|gunicorn|hypercorn|streamlit\s+run)\b/,
    /\brails\s+s(erver)?\b|\bphp\s+(artisan\s+serve|-s\b)|\bhugo\s+server\b|\bjekyll\s+serve\b/,
    /\b(wrangler|vercel|netlify)\s+dev\b|\bdocker[- ]compose\s+up\b(?!.*\s-d\b)|\bdotnet\s+(watch|run)\b|\bcargo\s+watch\b/,
  ].some((re) => re.test(c));
}

/** A server that says it's up: a local address, or words like "ready" and "listening". */
export function looksReady(output: string): boolean {
  return (
    /https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(:\d+)?/i.test(output) ||
    /\b(ready in|ready on|ready -|listening on|listening at|server (is )?running|started server|compiled successfully|watching for (file )?changes)\b/i.test(
      output,
    )
  );
}

/**
 * How careful to be with a command.
 * risky: it can reach beyond the task (stop other programs, delete folders, rewrite or push git history, publish,
 *   deploy, run as admin): it always asks, with a warning.
 * routine: checks, tests, builds, the project's dev server, git status, versions; one plain command (no chaining,
 *   pipes or redirects). Edit automatically runs these without asking.
 * ask: everything else (installs, scripts, anything unusual) asks first in every mode.
 */
export type CommandRisk = "routine" | "ask" | "risky";

const RISKY = [
  /\b(taskkill|killall|pkill|stop-process|tskill)\b/,
  /(^|[\s;&|])kill\s+(-\S+\s+)*(-1|\$|%)/,
  /\brm\s+(-\w*r\w*|--recursive)\b|\brm\s+-\w*f\w*\s+\/|\b(rmdir|rd)\s+\/s\b|\bdel\s+.*\/[sq]\b|\bremove-item\b.*-recurse|\bformat\s+[a-z]:/,
  /\bgit\s+(push|reset\s+--hard|clean\s+-\w*f\w*|checkout\s+--\s|checkout\s+\.|restore\s+(--\S+\s+)*\.|branch\s+-d|rebase|filter-branch|stash\s+(drop|clear))\b/,
  /\bgit\s+branch\s+-D\b/i,
  /\b(shutdown|reboot|mkfs|diskpart|bcdedit|reg\s+delete|vssadmin)\b/,
  /(^|\s)sudo\s|\brunas\b|\bchmod\s+-r\b|\bchown\s+-r\b/,
  /\b(npm|pnpm|yarn|bun)\s+publish\b|\b(vercel|netlify|wrangler|firebase|fly|heroku)\s+(deploy|publish)\b|\bvercel\s+--prod\b/,
  /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b.*\|\s*(sh|bash|zsh|iex|invoke-expression|powershell|pwsh)\b/,
  /\bdocker\s+(system\s+prune|rm|rmi|volume\s+(rm|prune)|container\s+prune)\b/,
  /\bdrop\s+(database|table|schema)\b|\bprisma\s+migrate\s+reset\b|--force-reset\b|\bdb\s+push\b.*--accept-data-loss/,
];

const ROUTINE = [
  /^(npm|pnpm|yarn|bun)\s+(run\s+)?(test|tests|lint|typecheck|type-check|check|build|format:check|dev|start|preview)(:[\w-]+)?(\s+--?[\w-]+(=\S+)?)*$/,
  /^(npm|pnpm|yarn|bun)\s+(test|run\s+test)(\s+\S+)*$/,
  /^(npx\s+|pnpm\s+exec\s+|yarn\s+)?(tsc(\s+--noemit|\s+-p\s+\S+|\s+--build)*|eslint(\s+\S+)*|prettier\s+--check(\s+\S+)*|vitest\s+run(\s+\S+)*|jest(\s+\S+)*|next\s+(lint|build|dev)(\s+\S+)*|vite(\s+(build|dev|preview))?(\s+--?\S+)*)$/,
  /^(python3?\s+-m\s+)?(pytest|unittest|mypy|ruff\s+check|flake8|black\s+--check)(\s+\S+)*$/,
  /^(go\s+(test|build|vet)|cargo\s+(test|build|check|clippy)|dotnet\s+(test|build)|mvn\s+(test|verify|compile)|gradle\s+(test|build)|\.\/gradlew\s+(test|build))(\s+\S+)*$/,
  /^git\s+(status|diff|log|show)(\s+\S+)*$|^git\s+branch(\s+(-a|-v|--list|--show-current))*$/,
  /^(node|npm|npx|pnpm|yarn|bun|python3?|pip3?|go|cargo|rustc|dotnet|java|git|deno|php|ruby)\s+(-v|-V|--version|version)$/,
  /^(ls|dir|pwd|whoami|where|which)(\s+[\w./\:-]+)*$/,
];

/**
 * Options that make a read-only command reach outside the project: write a file anywhere (--output), run a configured
 * program (--ext-diff, --textconv), or compare files outside the repository (--no-index).
 */
const REACHES_OUT = /(^|\s)(--output|--ext-diff|--textconv|--no-index|--open-files-in-pager)\b|(^|\s)-o\S*/;

/** A path argument that leaves the project folder: absolute (/x, C:\x, \\server) or going up (..). */
const OUTSIDE_PATH = /(^|\s)(\/|\\|[a-z]:|~)|\.\./;

export function commandRisk(command: string): CommandRisk {
  const c = command.trim();
  const lower = c.toLowerCase();
  if (RISKY.some((re) => re.test(lower) || re.test(c))) return "risky";
  // Chaining, pipes, redirects and substitutions make a plain-looking command something else.
  if (/[;&|<>`$]|\r|\n/.test(c)) return "ask";
  if (!ROUTINE.some((re) => re.test(lower))) return "ask";
  // Routine commands stay inside the project: git can't write or read elsewhere, listings can't look elsewhere.
  if (/^git\s/.test(lower) && REACHES_OUT.test(lower)) return "ask";
  if (/^(ls|dir)\b/.test(lower) && OUTSIDE_PATH.test(lower.replace(/^(ls|dir)/, ""))) return "ask";
  return "routine";
}
