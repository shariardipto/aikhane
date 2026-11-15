/**
 * The fixed model categories. Each is one "system" public model that starts with no routes:
 * the admin assigns discovered models to it, and every assignment becomes a route.
 * Premium has no system model: each model assigned to Premium becomes its own named entry.
 *
 * Plain data, no Prisma import, so the Node (seed) and Workers (API) clients can both use it.
 */
export type CategoryKey = "FAST" | "SMART" | "EXPERT" | "GUEST" | "VISION" | "CODING";

export interface CategoryModelDef {
  id: string;
  category: CategoryKey;
  displayName: string;
  description: string;
  /** MAIN shows in the app's model menu; HIDDEN is only used behind the scenes. */
  menu: "MAIN" | "HIDDEN";
  sortOrder: number;
  /** Usage multiplier: a message's tokens count this many times against the allowance. */
  usageMultiplier: number;
  /** Plans that may use it (editable later on the model's page). */
  planIds: string[];
}

export const CATEGORY_MODELS: CategoryModelDef[] = [
  {
    id: "fast",
    category: "FAST",
    displayName: "Fast",
    description: "Quick answers for everyday questions.",
    menu: "MAIN",
    sortOrder: 0,
    usageMultiplier: 1,
    planIds: ["guest", "free", "plus", "pro", "max"],
  },
  {
    id: "smart",
    category: "SMART",
    displayName: "Smart",
    description: "Better reasoning for harder questions.",
    menu: "MAIN",
    sortOrder: 1,
    usageMultiplier: 2,
    planIds: ["free", "plus", "pro", "max"],
  },
  {
    id: "expert",
    category: "EXPERT",
    displayName: "Expert",
    description: "Our strongest models, for hard problems.",
    menu: "MAIN",
    sortOrder: 2,
    usageMultiplier: 3,
    planIds: ["free", "plus", "pro", "max"],
  },
  // The Code workspace (Code effort, Max only); never offered in normal chat.
  {
    id: "code",
    category: "CODING",
    displayName: "Code",
    description: "Models made for programming.",
    menu: "HIDDEN",
    sortOrder: 3,
    usageMultiplier: 4,
    planIds: ["max"],
  },
  // Guests pick "Fast" in the app; their messages are answered by the Guest pool instead.
  {
    id: "guest",
    category: "GUEST",
    displayName: "Guest",
    description: "Answers guests (they see it as Fast).",
    menu: "HIDDEN",
    sortOrder: 90,
    usageMultiplier: 1,
    planIds: ["guest"],
  },
  // Messages with images go here when the chosen model can't read images.
  {
    id: "vision",
    category: "VISION",
    displayName: "Vision",
    description: "Answers messages that include images.",
    menu: "HIDDEN",
    sortOrder: 91,
    usageMultiplier: 2,
    planIds: ["free", "plus", "pro", "max"],
  },
];

export const CATEGORY_IDS = new Set(CATEGORY_MODELS.map((c) => c.id));
