-- Coding replaces Premium (the Code workspace's pool, Max only), conversations are Chat or Code,
-- the premium credit goes, plans get an attachments switch, and two new tables: preferences that follow
-- the user to every device, and messages from the Support page.
BEGIN;

-- CreateEnum
CREATE TYPE "ConversationMode" AS ENUM ('CHAT', 'CODE');
CREATE TYPE "SupportStatus" AS ENUM ('OPEN', 'CLOSED');

-- Premium → Coding (no Premium entries existed when this ran).
ALTER TYPE "ModelCategory" RENAME VALUE 'PREMIUM' TO 'CODING';

-- AlterTable
ALTER TABLE "conversation" ADD COLUMN "mode" "ConversationMode" NOT NULL DEFAULT 'CHAT';

-- AlterTable
ALTER TABLE "plan" DROP COLUMN "premiumCreditsMicros",
ADD COLUMN "attachments" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "user_preference" (
    "userId" TEXT NOT NULL,
    "language" TEXT,
    "defaultEffort" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_preference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "support_message" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "SupportStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "handledBy" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "support_message_status_createdAt_idx" ON "support_message"("status", "createdAt");
CREATE INDEX "conversation_userId_mode_updatedAt_idx" ON "conversation"("userId", "mode", "updatedAt");

-- AddForeignKey
ALTER TABLE "user_preference" ADD CONSTRAINT "user_preference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The Code pool: no models (the admin assigns them), 4× usage, Max only, with editable coding instructions.
INSERT INTO "model" ("id", "displayName", "description", "category", "menu", "sortOrder", "unitCost", "systemPrompt", "updatedAt")
VALUES (
  'code', 'Code', 'The Code workspace: models for programming.', 'CODING', 'HIDDEN', 3, 4,
  'You are working in AiKhane''s Code workspace, helping with programming. Give complete, working code in fenced code blocks marked with the language, with short explanations of what it does and why. Point out bugs, edge cases and security problems you notice. When a request is ambiguous, ask one short question before writing a lot of code. Explain in the user''s language; keep code, identifiers and commands as they are.',
  now()
)
ON CONFLICT ("id") DO NOTHING;
INSERT INTO "plan_model" ("planId", "modelId")
SELECT 'max', 'code' WHERE EXISTS (SELECT 1 FROM "plan" WHERE "id" = 'max')
ON CONFLICT DO NOTHING;

COMMIT;
