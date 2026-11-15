/**
 * What a message costs in money: USD micro-dollars, from per-1M-token prices. (What it takes from the
 * user's allowance is in limits.ts: weighted tokens.)
 */

/** Prices are micro-USD per 1M tokens, e.g. $3 / 1M tokens = 3_000_000. */
export function computeCostMicros(inputPriceMicros: number, outputPriceMicros: number, inputTokens: number, outputTokens: number): number {
  return Math.ceil((inputTokens * inputPriceMicros + outputTokens * outputPriceMicros) / 1_000_000);
}

/** Rough token count when a provider doesn't report usage (~4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** How a route's model is priced at the provider (micro-USD per 1M tokens). */
export interface ProviderPricing {
  /** Free model, free provider or keyless connection: costs us nothing. */
  free: boolean;
  inputPriceMicros: number | null;
  outputPriceMicros: number | null;
}

export interface ProviderCost {
  status: "FREE" | "KNOWN" | "UNKNOWN";
  inputMicros: number;
  outputMicros: number;
}

/**
 * What a request cost us at the provider. A charge the provider reports in its reply wins over
 * the price list. A paid model with no known price is "UNKNOWN", never counted as free.
 */
export function providerCost(
  pricing: ProviderPricing | null | undefined,
  inputTokens: number,
  outputTokens: number,
  reportedUsd?: number | null,
): ProviderCost {
  const none: ProviderCost = { status: "FREE", inputMicros: 0, outputMicros: 0 };
  if (inputTokens + outputTokens <= 0) return none;
  const ip = pricing?.inputPriceMicros ?? null;
  const op = pricing?.outputPriceMicros ?? null;
  if (typeof reportedUsd === "number" && Number.isFinite(reportedUsd) && reportedUsd >= 0) {
    const total = Math.round(reportedUsd * 1_000_000);
    if (total === 0) return none;
    // Split the reported total like the price list would, else by token share.
    const inWeight = ip !== null && op !== null && ip + op > 0 ? inputTokens * ip : inputTokens;
    const outWeight = ip !== null && op !== null && ip + op > 0 ? outputTokens * op : outputTokens;
    const inputMicros = inWeight + outWeight > 0 ? Math.round((total * inWeight) / (inWeight + outWeight)) : 0;
    return { status: "KNOWN", inputMicros, outputMicros: total - inputMicros };
  }
  if (pricing?.free) return none;
  if (ip === null && op === null) return { status: "UNKNOWN", inputMicros: 0, outputMicros: 0 };
  const inputMicros = Math.ceil((inputTokens * (ip ?? 0)) / 1_000_000);
  const outputMicros = Math.ceil((outputTokens * (op ?? 0)) / 1_000_000);
  return inputMicros + outputMicros === 0 ? none : { status: "KNOWN", inputMicros, outputMicros };
}
