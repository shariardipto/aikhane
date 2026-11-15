import { imageCount, messageText, type ChatMessage } from "./providers/openai-compatible.ts";
import { estimateTokens } from "./units.ts";

/** Rough input cost of one image for budgeting (providers charge roughly 500-1500 tokens). */
export const IMAGE_TOKENS = 1000;

/** Estimated input tokens of a message, images included. */
export const messageTokens = (m: ChatMessage) => estimateTokens(messageText(m.content)) + imageCount(m.content) * IMAGE_TOKENS;

/**
 * Drops the oldest messages until the conversation fits the model's input budget.
 * System messages and the newest message are always kept, and the history
 * always starts with a user message (some providers require that).
 */
export function fitToContext(messages: readonly ChatMessage[], maxInputTokens: number): ChatMessage[] {
  const system = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");
  const cost = (m: ChatMessage) => messageTokens(m) + 4; // + a little per-message overhead
  let total = [...system, ...rest].reduce((sum, m) => sum + cost(m), 0);

  while (rest.length > 1 && (total > maxInputTokens || rest[0]?.role === "assistant")) {
    const removed = rest.shift();
    if (removed) total -= cost(removed);
  }
  return [...system, ...rest];
}
