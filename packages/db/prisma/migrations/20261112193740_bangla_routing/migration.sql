-- CreateEnum
CREATE TYPE "BanglaMode" AS ENUM ('DIRECT', 'TWO_STEP');

-- AlterTable
ALTER TABLE "model" ADD COLUMN     "banglaMode" "BanglaMode" NOT NULL DEFAULT 'DIRECT';

-- AlterTable
ALTER TABLE "model_route" ADD COLUMN     "bangla" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "banglaBroken" BOOLEAN,
ADD COLUMN     "draftInputTokens" INTEGER,
ADD COLUMN     "draftOutputTokens" INTEGER,
ADD COLUMN     "draftProviderId" TEXT,
ADD COLUMN     "draftUpstreamModel" TEXT,
ADD COLUMN     "language" TEXT;
