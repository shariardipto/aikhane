import type { ModelMenu, ModelTier } from "../../shared/types.ts";

export const MENU_LABEL: Record<ModelMenu, string> = { MAIN: "Main list", PREMIUM_MENU: "Premium menu (retired)", HIDDEN: "Hidden (behind the scenes)" };

export const MENU_HINT =
  "Main list: the few automatic choices everyone sees (Fast, Smart, Expert). Premium menu: specific models users pick by name (Claude, GPT, DeepSeek…).";

/**
 * Starting plans for a new model (editable afterwards):
 * paid models → Max; picking an open model by name → paid plans; a main-list tier → every signed-in plan.
 */
export function defaultPlans(tier: ModelTier, menu: ModelMenu) {
  if (tier === "PREMIUM") return ["max"];
  return menu === "PREMIUM_MENU" ? ["plus", "pro", "max"] : ["free", "plus", "pro", "max"];
}
