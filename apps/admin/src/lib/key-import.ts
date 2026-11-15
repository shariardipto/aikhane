/**
 * Finds API keys in uploaded files (.env, JSON/JSONC, CSV, Markdown, text) and guesses each one's provider.
 * Runs in the browser, so keys aren't sent anywhere until you press Import.
 *
 * A provider is recognised by, in order:
 *   1. a CSV "platform" column (platform,key,label),
 *   2. the variable/property name: GROQ_API_KEY, "gemini": "...", OPENROUTER_KEY_2 ...,
 *   3. the key's own format: gsk_… (Groq), AIza… (Gemini), sk-or-… (OpenRouter) ...
 * Keys that match none are still listed so you can pick the provider yourself.
 * Approach adapted from freellmapi's key-parser (MIT).
 */

export interface FoundKey {
  key: string;
  /** Provider id, or null when we couldn't tell. */
  platform: string | null;
  /** Variable name or CSV label, used as the key's label. */
  name: string;
  source: string;
}

/** Name fragments → provider id. Longer / more specific names first. */
const NAME_HINTS: Array<[RegExp, string]> = [
  [/openrouter/i, "openrouter"],
  [/cerebras/i, "cerebras"],
  [/groq/i, "groq"],
  [/gemini|google|ai_?studio/i, "gemini"],
  [/mistral/i, "mistral"],
  [/nvidia|\bnim\b|nvapi/i, "nvidia"],
  [/hugging_?face|^hf(_|$)|hf_token/i, "huggingface"],
  [/cohere/i, "cohere"],
  [/zhipu|\bz_?ai\b|^zai|glm/i, "zai"],
  [/sambanova/i, "sambanova"],
  [/github/i, "github"],
  [/ollama/i, "ollama"],
  [/deepseek/i, "deepseek"],
  [/openai/i, "openai"],
];

/** Key formats that identify the provider on their own. */
const VALUE_HINTS: Array<[RegExp, string]> = [
  [/^sk-or-(v1-)?[A-Za-z0-9]{16,}$/, "openrouter"],
  [/^gsk_[A-Za-z0-9]{20,}$/, "groq"],
  [/^csk-[A-Za-z0-9]{20,}$/, "cerebras"],
  [/^AIza[0-9A-Za-z_-]{30,}$/, "gemini"],
  [/^nvapi-[A-Za-z0-9_-]{20,}$/, "nvidia"],
  [/^hf_[A-Za-z0-9]{20,}$/, "huggingface"],
  [/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/, "github"],
];

export function guessPlatform(name: string, value: string, knownIds: readonly string[] = []): string | null {
  for (const [re, id] of VALUE_HINTS) if (re.test(value)) return id;
  for (const [re, id] of NAME_HINTS) if (re.test(name)) return id;
  // Your own providers (e.g. "mock" or a custom endpoint id): MOCK_API_KEY → mock
  const upper = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const own = knownIds.find((id) => upper.startsWith(`${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_`));
  return own ?? null;
}

export function looksLikeApiKey(value: string): boolean {
  if (value.length < 16 || value.length > 500) return false;
  if (/\s/.test(value)) return false;
  if (/^https?:\/\//i.test(value) || value.includes("/")) return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return false;
  if (/^(true|false|yes|no|null|undefined)$/i.test(value)) return false;
  if (/^(your|my|insert|paste|replace|xxx|<)/i.test(value) || /x{6,}|\.{3}|…/i.test(value)) return false; // placeholders
  return /[a-z]/i.test(value) && /\d/.test(value);
}

// ── format readers ──

function unquote(raw: string): string {
  let value = raw.trim();
  const quote = value[0] === '"' || value[0] === "'" ? value[0] : "";
  if (quote) {
    const end = value.indexOf(quote, 1);
    return end === -1 ? value.slice(1) : value.slice(1, end);
  }
  const comment = value.indexOf(" #");
  if (comment !== -1) value = value.slice(0, comment);
  return value.trim();
}

/** NAME=value, export NAME="value", NAME: value. Lines with a bare key are kept too. */
function readEnvLike(text: string): Array<{ name: string; value: string }> {
  const pairs: Array<{ name: string; value: string }> = [];
  for (let line of text.split("\n")) {
    line = line.trim().replace(/^[-*>]\s+/, ""); // markdown bullets / quotes
    if (!line || line.startsWith("#") || line.startsWith("```")) continue;
    line = line.replace(/^export\s+/, "").replace(/`/g, "");
    const m = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*[=:]\s*(.+)$/.exec(line);
    if (m) {
      pairs.push({ name: m[1]!, value: unquote(m[2]!) });
      continue;
    }
    // A line that is just a key (one key per line files)
    for (const token of line.split(/[\s,;|]+/)) {
      const t = token.replace(/^["']|["']$/g, "");
      if (looksLikeApiKey(t)) pairs.push({ name: "", value: t });
    }
  }
  return pairs;
}

/** Removes // and /* *\/ comments outside strings, and trailing commas (JSONC → JSON). */
export function stripJsonc(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += ch;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** Walks any JSON shape. The name of a value is its nearest named parent ("groq": ["k1", "k2"] works). */
function readJson(value: unknown, name = "", out: Array<{ name: string; value: string }> = []) {
  if (typeof value === "string") out.push({ name, value: value.trim() });
  else if (Array.isArray(value)) value.forEach((v) => readJson(v, name, out));
  else if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    // { platform/provider: "groq", key: "..." } records
    const platform = typeof obj.platform === "string" ? obj.platform : typeof obj.provider === "string" ? obj.provider : null;
    const key = typeof obj.key === "string" ? obj.key : typeof obj.apiKey === "string" ? obj.apiKey : null;
    if (platform && key) out.push({ name: `${platform}${typeof obj.label === "string" ? `:${obj.label}` : ""}`, value: key.trim() });
    else for (const [k, v] of Object.entries(obj)) readJson(v, /key|token|secret/i.test(k) && name ? `${name}_${k}` : k, out);
  }
  return out;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/** platform,key,label rows (a header row is optional). Falls back to "one key per line". */
function readCsv(text: string, source: string, knownIds: readonly string[]): FoundKey[] {
  const lines = text.split("\n").filter((l) => l.trim());
  const header = splitCsvLine(lines[0] ?? "").map((h) => h.toLowerCase());
  const hasHeader = header.some((h) => /^(platform|provider)$/.test(h)) && header.some((h) => /key|token/.test(h));
  const pi = hasHeader ? header.findIndex((h) => /^(platform|provider)$/.test(h)) : 0;
  const ki = hasHeader ? header.findIndex((h) => /key|token/.test(h)) : 1;
  const li = hasHeader ? header.findIndex((h) => /label|name/.test(h)) : 2;
  const found: FoundKey[] = [];
  for (const line of hasHeader ? lines.slice(1) : lines) {
    const cells = splitCsvLine(line);
    if (cells.length === 1) {
      if (looksLikeApiKey(cells[0]!)) found.push({ key: cells[0]!, platform: guessPlatform("", cells[0]!, knownIds), name: "", source });
      continue;
    }
    const key = cells[ki] ?? "";
    if (!looksLikeApiKey(key)) continue;
    const stated = (cells[pi] ?? "").toLowerCase();
    found.push({ key, platform: stated || guessPlatform("", key, knownIds), name: (li >= 0 && cells[li]) || "", source });
  }
  return found;
}

export function findKeys(text: string, fileName: string, knownIds: readonly string[] = []): FoundKey[] {
  const clean = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  let found: FoundKey[];

  if (ext === "csv") {
    found = readCsv(clean, fileName, knownIds);
  } else {
    let pairs: Array<{ name: string; value: string }>;
    if (ext === "json" || ext === "jsonc") {
      try {
        pairs = readJson(JSON.parse(stripJsonc(clean)));
      } catch {
        pairs = readEnvLike(clean);
      }
    } else {
      pairs = readEnvLike(clean);
    }
    found = pairs
      .filter((p) => looksLikeApiKey(p.value))
      .map((p) => {
        const [statedPlatform, label] = p.name.includes(":") ? p.name.split(":", 2) : [null, null];
        const platform =
          statedPlatform && guessPlatform(statedPlatform, p.value, knownIds) ? statedPlatform.toLowerCase() : guessPlatform(p.name, p.value, knownIds);
        return { key: p.value, platform, name: label ?? p.name, source: fileName };
      });
  }

  // Same key twice in a file: keep the first.
  const seen = new Set<string>();
  return found.filter((f) => (seen.has(f.key) ? false : (seen.add(f.key), true)));
}
