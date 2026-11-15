/**
 * One name for the same model offered by several providers, so the dashboard can show
 * "llama-3.3-70b" once with each provider underneath:
 *   "meta-llama/llama-3.3-70b-instruct:free" (OpenRouter) → "llama-3.3-70b"
 *   "llama-3.3-70b-versatile" (Groq)                       → "llama-3.3-70b"
 *   "@cf/meta/llama-3.3-70b-instruct-fp8-fast" (Cloudflare) → "llama-3.3-70b"
 * It's deliberately conservative: only vendor prefixes and serving suffixes are removed, never
 * size or version, so different models never merge.
 */
const ROUTING_SUFFIX = /:(free|beta|extended|nitro|floor|online|thinking|exacto)$/;
const SERVING_SUFFIXES = ["instruct", "it", "versatile", "instant", "fp8", "fp16", "bf16", "awq", "hf"];

export function modelKey(upstreamId: string): string {
  let id = upstreamId.trim().toLowerCase();
  id = id.replace(ROUTING_SUFFIX, "");
  id = id.split("/").pop() ?? id; // vendor or account prefix
  id = id.replace(/^meta-(?=llama)/, "");
  id = id.replace(/[\s_]+/g, "-");
  id = id.replace(/-fp8-fast$/, ""); // Cloudflare's fast fp8 build of the same model
  // Strip serving suffixes from the end, repeatedly ("-instruct-fp8").
  for (let changed = true; changed;) {
    changed = false;
    for (const suffix of SERVING_SUFFIXES) {
      if (id.endsWith(`-${suffix}`) && id.length > suffix.length + 1) {
        id = id.slice(0, -(suffix.length + 1));
        changed = true;
      }
    }
  }
  return id.replace(/-+/g, "-").replace(/^-|-$/g, "") || upstreamId.trim().toLowerCase();
}
