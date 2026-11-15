-- Token allowances: every plan gets a weekly allowance of weighted tokens (tokens × the effort's
-- multiplier) and a 5-hour limit of a seventh of it. The 12-hour, daily fair-use and "no limit"
-- settings go. This week's usage carries over (recomputed from the request logs in tokens, keeping
-- each user's weekly reset time); the 5-hour window starts fresh.
BEGIN;

-- CreateEnum
CREATE TYPE "UsageDisplay" AS ENUM ('PERCENT', 'TOKENS', 'BOTH');

-- Usage windows: tokens instead of units.
ALTER TABLE "usage_window" ADD COLUMN "tokensUsed" INTEGER NOT NULL DEFAULT 0;
DELETE FROM "usage_window" WHERE "kind"::text IN ('H12', 'DAILY');
DELETE FROM "usage_window" WHERE "kind"::text = 'WEEKLY' AND "startedAt" <= now() - interval '7 days';
UPDATE "usage_window" w
SET "tokensUsed" = COALESCE((
  SELECT SUM((r."inputTokens" + r."outputTokens") * COALESCE(m."unitCost", 1))
  FROM "request_log" r
  LEFT JOIN "model" m ON m."id" = r."requestedModelId"
  WHERE r."userId" = w."userId" AND r."status" = 'OK' AND r."createdAt" >= w."startedAt"
), 0)
WHERE w."kind"::text = 'WEEKLY';

-- AlterEnum
CREATE TYPE "UsageWindowKind_new" AS ENUM ('FIVE_HOUR', 'WEEKLY');
ALTER TABLE "usage_window" ALTER COLUMN "kind" TYPE "UsageWindowKind_new" USING ("kind"::text::"UsageWindowKind_new");
ALTER TYPE "UsageWindowKind" RENAME TO "UsageWindowKind_old";
ALTER TYPE "UsageWindowKind_new" RENAME TO "UsageWindowKind";
DROP TYPE "public"."UsageWindowKind_old";

ALTER TABLE "usage_window" DROP COLUMN "unitsUsed";

-- AlterTable
ALTER TABLE "message" ADD COLUMN "weightedTokens" INTEGER;

-- AlterTable: the multiplier keeps its column ("unitCost"); tokens-per-unit goes.
ALTER TABLE "model" DROP COLUMN "tokensPerUnit";

-- AlterTable: plans get a weekly token allowance and a usage display setting.
ALTER TABLE "plan" DROP COLUMN "fairUseDaily",
DROP COLUMN "limit12h",
DROP COLUMN "limitWeekly",
ADD COLUMN "usageDisplay" "UsageDisplay" NOT NULL DEFAULT 'BOTH',
ADD COLUMN "weeklyTokens" INTEGER NOT NULL DEFAULT 150000;

-- Starting allowances (editable in the admin) and the new Max price. Past payments keep their amounts.
UPDATE "plan" SET "weeklyTokens" = 100000 WHERE "id" = 'guest';
UPDATE "plan" SET "weeklyTokens" = 150000 WHERE "id" = 'free';
UPDATE "plan" SET "weeklyTokens" = 1500000 WHERE "id" = 'plus';
UPDATE "plan" SET "weeklyTokens" = 4000000 WHERE "id" = 'pro';
UPDATE "plan" SET "weeklyTokens" = 10000000, "priceBdt" = 1999 WHERE "id" = 'max';

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN "effort" TEXT,
ADD COLUMN "multiplier" INTEGER,
ADD COLUMN "weightedTokens" INTEGER;

COMMIT;
