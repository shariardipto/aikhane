-- CreateEnum
CREATE TYPE "ModelCategory" AS ENUM ('FAST', 'SMART', 'EXPERT', 'GUEST', 'VISION', 'PREMIUM');

-- CreateEnum
CREATE TYPE "ProviderAccess" AS ENUM ('FREE', 'PAID', 'BOTH');

-- CreateEnum
CREATE TYPE "KeyMode" AS ENUM ('REQUIRED', 'OPTIONAL', 'NONE');

-- CreateEnum
CREATE TYPE "ModelAccess" AS ENUM ('FREE', 'PAID', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "SizeTier" AS ENUM ('FRONTIER', 'LARGE', 'MEDIUM', 'SMALL', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('UNKNOWN', 'OK', 'UNAVAILABLE', 'ERROR');

-- AlterEnum
ALTER TYPE "ModelMenu" ADD VALUE 'HIDDEN';

-- AlterTable
ALTER TABLE "model" ADD COLUMN     "category" "ModelCategory";

-- AlterTable
ALTER TABLE "model_route" ADD COLUMN     "providerModelId" TEXT;

-- AlterTable
ALTER TABLE "provider" ADD COLUMN     "access" "ProviderAccess" NOT NULL DEFAULT 'FREE',
ADD COLUMN     "keyMode" "KeyMode" NOT NULL DEFAULT 'REQUIRED',
ADD COLUMN     "keyUrl" TEXT,
ADD COLUMN     "lastSyncError" TEXT,
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3),
ADD COLUMN     "modelsUrl" TEXT;

-- AlterTable
ALTER TABLE "provider_key" ADD COLUMN     "keyless" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastSyncError" TEXT,
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3),
ADD COLUMN     "modelCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "provider_model" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "upstreamId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "ownedBy" TEXT,
    "contextWindow" INTEGER,
    "maxOutput" INTEGER,
    "inputPriceMicros" INTEGER,
    "outputPriceMicros" INTEGER,
    "access" "ModelAccess" NOT NULL DEFAULT 'UNKNOWN',
    "vision" BOOLEAN NOT NULL DEFAULT false,
    "tools" BOOLEAN NOT NULL DEFAULT false,
    "moderated" BOOLEAN,
    "sizeTier" "SizeTier" NOT NULL DEFAULT 'UNKNOWN',
    "intelligenceRank" INTEGER,
    "speedRank" INTEGER,
    "sources" JSONB,
    "missing" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provider_model_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_key_model" (
    "keyId" TEXT NOT NULL,
    "providerModelId" TEXT NOT NULL,
    "listed" BOOLEAN NOT NULL DEFAULT true,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'UNKNOWN',
    "lastCheckedAt" TIMESTAMP(3),
    "lastLatencyMs" INTEGER,
    "lastError" TEXT,

    CONSTRAINT "provider_key_model_pkey" PRIMARY KEY ("keyId","providerModelId")
);

-- CreateTable
CREATE TABLE "attachment" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "provider_model_providerId_upstreamId_key" ON "provider_model"("providerId", "upstreamId");

-- CreateIndex
CREATE INDEX "provider_key_model_providerModelId_idx" ON "provider_key_model"("providerModelId");

-- CreateIndex
CREATE INDEX "attachment_messageId_idx" ON "attachment"("messageId");

-- CreateIndex
CREATE INDEX "model_category_idx" ON "model"("category");

-- CreateIndex
CREATE INDEX "model_route_providerModelId_idx" ON "model_route"("providerModelId");

-- AddForeignKey
ALTER TABLE "model_route" ADD CONSTRAINT "model_route_providerModelId_fkey" FOREIGN KEY ("providerModelId") REFERENCES "provider_model"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_model" ADD CONSTRAINT "provider_model_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "provider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_key_model" ADD CONSTRAINT "provider_key_model_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "provider_key"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provider_key_model" ADD CONSTRAINT "provider_key_model_providerModelId_fkey" FOREIGN KEY ("providerModelId") REFERENCES "provider_model"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Data: start the new model system empty (the owner's choice), keep providers that have keys ──
-- Old models, their routes and plan links go; categories are recreated empty by the seed / API.
DELETE FROM "model";
-- Providers that never got a key were only seeded examples.
DELETE FROM "provider" WHERE NOT EXISTS (SELECT 1 FROM "provider_key" k WHERE k."providerId" = "provider"."id");
-- Access label from the old paid flag; OpenRouter has both free and paid models.
UPDATE "provider" SET "access" = CASE WHEN "isPaid" THEN 'PAID'::"ProviderAccess" ELSE 'FREE'::"ProviderAccess" END;
UPDATE "provider" SET "access" = 'BOTH', "isPaid" = false WHERE "id" = 'openrouter';
