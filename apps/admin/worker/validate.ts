import type { z } from "zod";
import { ApiError } from "@repo/server";

/** Parses a JSON body with a zod schema, or answers 400 with the first problem. */
export async function parseBody<T extends z.ZodType>(c: { req: { json(): Promise<unknown> } }, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new ApiError(400, "bad_request", issue ? `${field}${issue.message}` : "Invalid input.");
  }
  return parsed.data;
}
