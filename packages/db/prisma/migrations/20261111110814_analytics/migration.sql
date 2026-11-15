-- CreateEnum
CREATE TYPE "AnswerSource" AS ENUM ('MODEL', 'IDENTITY');

-- CreateEnum
CREATE TYPE "CostStatus" AS ENUM ('FREE', 'KNOWN', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'REFUNDED';

-- DropForeignKey
ALTER TABLE "payment" DROP CONSTRAINT "payment_userId_fkey";

-- DropForeignKey
ALTER TABLE "request_log" DROP CONSTRAINT "request_log_providerKeyId_fkey";

-- DropForeignKey
ALTER TABLE "request_log" DROP CONSTRAINT "request_log_userId_fkey";

-- DropForeignKey
ALTER TABLE "subscription" DROP CONSTRAINT "subscription_userId_fkey";

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "refundBdt" INTEGER,
ADD COLUMN     "refundedAt" TIMESTAMP(3),
ADD COLUMN     "refundedBy" TEXT;

-- AlterTable
ALTER TABLE "provider_key" ADD COLUMN     "dailyTokenLimit" INTEGER,
ADD COLUMN     "monthlyTokenLimit" INTEGER,
ADD COLUMN     "quotaGroup" TEXT,
ADD COLUMN     "unlimited" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "answeredBy" "AnswerSource" NOT NULL DEFAULT 'MODEL',
ADD COLUMN     "conversationId" TEXT,
ADD COLUMN     "costStatus" "CostStatus" NOT NULL DEFAULT 'FREE',
ADD COLUMN     "errorKind" TEXT,
ADD COLUMN     "httpStatus" INTEGER,
ADD COLUMN     "imageCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "inputCostMicros" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "modelKey" TEXT,
ADD COLUMN     "outputCostMicros" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "planId" TEXT,
ADD COLUMN     "providerModelId" TEXT,
ADD COLUMN     "requestedModelId" TEXT,
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "tokensEstimated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "request_attempt" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "providerModelId" TEXT,
    "upstreamModel" TEXT,
    "modelKey" TEXT,
    "kind" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "ms" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_hourly" (
    "id" BIGSERIAL NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "planId" TEXT NOT NULL,
    "requestedModelId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "providerModelId" TEXT NOT NULL,
    "modelKey" TEXT NOT NULL,
    "upstreamModel" TEXT NOT NULL,
    "answeredBy" "AnswerSource" NOT NULL,
    "status" "RequestStatus" NOT NULL,
    "errorKind" TEXT NOT NULL,
    "requests" INTEGER NOT NULL,
    "imageRequests" INTEGER NOT NULL,
    "estimatedRequests" INTEGER NOT NULL,
    "inputTokens" BIGINT NOT NULL,
    "outputTokens" BIGINT NOT NULL,
    "inputCostMicros" BIGINT NOT NULL,
    "outputCostMicros" BIGINT NOT NULL,
    "unknownCostRequests" INTEGER NOT NULL,
    "billedCostMicros" BIGINT NOT NULL,
    "latencySumMs" BIGINT NOT NULL,
    "ttftSumMs" BIGINT NOT NULL,
    "ttftCount" INTEGER NOT NULL,
    "latencyHist" INTEGER[],
    "ttftHist" INTEGER[],

    CONSTRAINT "usage_hourly_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt_hourly" (
    "id" BIGSERIAL NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "providerId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "providerModelId" TEXT NOT NULL,
    "modelKey" TEXT NOT NULL,
    "upstreamModel" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "msSum" BIGINT NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attempt_hourly_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_day" (
    "day" DATE NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "requests" INTEGER NOT NULL,
    "ok" INTEGER NOT NULL,
    "errors" INTEGER NOT NULL,
    "imageRequests" INTEGER NOT NULL,
    "inputTokens" BIGINT NOT NULL,
    "outputTokens" BIGINT NOT NULL,
    "costMicros" BIGINT NOT NULL,
    "billedMicros" BIGINT NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "sessions" INTEGER NOT NULL,
    "activeSeconds" INTEGER NOT NULL,

    CONSTRAINT "user_day_pkey" PRIMARY KEY ("day","userId","planId")
);

-- CreateTable
CREATE TABLE "platform_daily" (
    "day" DATE NOT NULL,
    "registeredUsers" INTEGER NOT NULL,
    "newUsers" INTEGER NOT NULL,
    "phoneVerified" INTEGER NOT NULL,
    "newGuests" INTEGER NOT NULL,
    "activePasses" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_daily_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "quota_snapshot" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "providerModelId" TEXT NOT NULL DEFAULT '',
    "unit" TEXT NOT NULL,
    "window" TEXT NOT NULL,
    "limit" DOUBLE PRECISION,
    "remaining" DOUBLE PRECISION,
    "resetAt" TIMESTAMP(3),
    "source" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quota_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archived_connection" (
    "keyId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "providerName" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "keyHint" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archived_connection_pkey" PRIMARY KEY ("keyId")
);

-- CreateTable
CREATE TABLE "alert" (
    "id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL DEFAULT '',
    "severity" "AlertSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "data" JSONB,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedBy" TEXT,

    CONSTRAINT "alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "health_check" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,
    "dbOk" BOOLEAN NOT NULL,
    "dbMs" INTEGER,
    "error" TEXT,

    CONSTRAINT "health_check_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rate" (
    "date" DATE NOT NULL,
    "usdToBdt" DECIMAL(12,4) NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rate_pkey" PRIMARY KEY ("date")
);

-- CreateIndex
CREATE INDEX "request_attempt_createdAt_idx" ON "request_attempt"("createdAt");

-- CreateIndex
CREATE INDEX "request_attempt_keyId_createdAt_idx" ON "request_attempt"("keyId", "createdAt");

-- CreateIndex
CREATE INDEX "request_attempt_requestId_idx" ON "request_attempt"("requestId");

-- CreateIndex
CREATE INDEX "usage_hourly_hour_idx" ON "usage_hourly"("hour");

-- CreateIndex
CREATE INDEX "attempt_hourly_hour_idx" ON "attempt_hourly"("hour");

-- CreateIndex
CREATE INDEX "user_day_userId_idx" ON "user_day"("userId");

-- CreateIndex
CREATE INDEX "quota_snapshot_providerId_idx" ON "quota_snapshot"("providerId");

-- CreateIndex
CREATE UNIQUE INDEX "quota_snapshot_keyId_providerModelId_unit_window_key" ON "quota_snapshot"("keyId", "providerModelId", "unit", "window");

-- CreateIndex
CREATE INDEX "alert_resolvedAt_idx" ON "alert"("resolvedAt");

-- CreateIndex
CREATE INDEX "alert_rule_scopeId_idx" ON "alert"("rule", "scopeId");

-- CreateIndex
CREATE INDEX "health_check_at_idx" ON "health_check"("at");

-- CreateIndex
CREATE INDEX "expense_date_idx" ON "expense"("date");

-- CreateIndex
CREATE INDEX "payment_userId_idx" ON "payment"("userId");

-- AddForeignKey
ALTER TABLE "quota_snapshot" ADD CONSTRAINT "quota_snapshot_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "provider_key"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ───────────── Backfill request_log rows written before this migration ─────────────

-- The plan at the time: guests, else the best pass active then, else Free.
UPDATE "request_log" r SET "planId" = 'guest' FROM "user" u WHERE u."id" = r."userId" AND u."isAnonymous" = true;
UPDATE "request_log" r SET "planId" = (
  SELECT s."planId" FROM "subscription" s JOIN "plan" p ON p."id" = s."planId"
  WHERE s."userId" = r."userId" AND s."startsAt" <= r."createdAt" AND s."endsAt" > r."createdAt" AND s."status" <> 'CANCELLED'
  ORDER BY p."priority" DESC LIMIT 1
) WHERE r."planId" IS NULL;
UPDATE "request_log" SET "planId" = 'free' WHERE "planId" IS NULL;

-- What was picked (guests pick Fast; the Guest pool answers), images, identity replies, timing, error kinds.
UPDATE "request_log" SET
  "requestedModelId" = CASE WHEN "modelId" = 'guest' THEN 'fast' ELSE "modelId" END,
  "imageCount" = CASE WHEN "modelId" = 'vision' THEN 1 ELSE 0 END,
  "answeredBy" = CASE WHEN "upstreamModel" = 'identity-filter' THEN 'IDENTITY'::"AnswerSource" ELSE 'MODEL'::"AnswerSource" END,
  "startedAt" = "createdAt" - ("latencyMs" * interval '1 millisecond'),
  "errorKind" = CASE
    WHEN "status" = 'ABORTED' THEN 'aborted'
    WHEN "status" = 'OK' THEN NULL
    WHEN "errorCode" ~ '^(rate_limited|quota|auth|region|not_found|forbidden|bad_request|server|network|timeout|no_routes|no_keys|providers_unavailable)([^a-z_]|$)'
      THEN substring("errorCode" from '^([a-z_]+)')
    WHEN "errorCode" = 'empty_reply' THEN 'empty_reply'
    ELSE 'stream_error'
  END,
  "httpStatus" = CASE WHEN "errorCode" ~ '^[a-z_]+ [0-9]{3}' THEN substring("errorCode" from '^[a-z_]+ ([0-9]{3})')::int END;

UPDATE "request_log" SET "upstreamModel" = NULL WHERE "answeredBy" = 'IDENTITY';

-- The discovered model that answered.
UPDATE "request_log" r SET "providerModelId" = pm."id"
FROM "provider_model" pm
WHERE pm."providerId" = r."providerId" AND pm."upstreamId" = r."upstreamModel";

-- What we paid the provider, from today's price list (the best we have for old rows).
UPDATE "request_log" r SET
  "costStatus" = c."status"::"CostStatus",
  "inputCostMicros" = CASE WHEN c."status" = 'KNOWN' THEN ceil(r."inputTokens"::numeric * coalesce(c."ip", 0) / 1000000)::int ELSE 0 END,
  "outputCostMicros" = CASE WHEN c."status" = 'KNOWN' THEN ceil(r."outputTokens"::numeric * coalesce(c."op", 0) / 1000000)::int ELSE 0 END
FROM (
  SELECT l."id",
    CASE
      WHEN l."answeredBy" = 'IDENTITY' OR (l."status" <> 'OK' AND l."outputTokens" = 0) THEN 'FREE'
      WHEN pm."access" = 'FREE' OR pv."access" = 'FREE' OR l."upstreamModel" LIKE '%:free' THEN 'FREE'
      WHEN pm."inputPriceMicros" IS NOT NULL OR pm."outputPriceMicros" IS NOT NULL THEN 'KNOWN'
      ELSE 'UNKNOWN'
    END AS "status",
    pm."inputPriceMicros" AS "ip",
    pm."outputPriceMicros" AS "op"
  FROM "request_log" l
  LEFT JOIN "provider_model" pm ON pm."id" = l."providerModelId"
  LEFT JOIN "provider" pv ON pv."id" = l."providerId"
) c
WHERE c."id" = r."id";

-- ───────────── Deleted accounts ─────────────
-- Usage, passes and payments stay (by id only) so reports remain correct; the payer's phone
-- number is cleared when the account goes, whoever deletes it (admin, Better Auth, guest cleanup).
CREATE OR REPLACE FUNCTION "anonymize_deleted_user"() RETURNS trigger AS $$
BEGIN
  UPDATE "payment" SET "senderNumber" = NULL WHERE "userId" = OLD."id";
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "user_anonymize_on_delete" ON "user";
CREATE TRIGGER "user_anonymize_on_delete" BEFORE DELETE ON "user"
  FOR EACH ROW EXECUTE FUNCTION "anonymize_deleted_user"();
