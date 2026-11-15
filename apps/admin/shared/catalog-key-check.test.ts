import { describe, expect, it } from "vitest";
import { KEY_CHECK_PATHS } from "../../../packages/server/src/services/model-sync.ts";
import { PROVIDER_CATALOG } from "./catalog.ts";

// The hourly job (API Worker) re-checks Invalid keys with KEY_CHECK_PATHS; the admin's Test button uses
// the catalog's testPath. They must agree, or a key would pass one check and fail the other.
describe("key checks", () => {
  it("the server's key-check paths match the catalog's test paths", () => {
    const fromCatalog = Object.fromEntries(PROVIDER_CATALOG.filter((p) => p.testPath).map((p) => [p.id, p.testPath]));
    expect(KEY_CHECK_PATHS).toEqual(fromCatalog);
  });
});
