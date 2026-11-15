-- CreateEnum
CREATE TYPE "ModelMenu" AS ENUM ('MAIN', 'PREMIUM_MENU');

-- AlterTable
ALTER TABLE "model" ADD COLUMN     "menu" "ModelMenu" NOT NULL DEFAULT 'PREMIUM_MENU';

-- The automatic tiers stay in the main list; everything else moves into the Premium menu.
UPDATE "model" SET "menu" = 'MAIN' WHERE "id" IN ('fast', 'smart', 'expert');
