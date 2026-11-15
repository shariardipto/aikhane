-- The Code workspace is for everyone (Fast, Smart and Expert answer there as in Chat); only the Code
-- effort is Max-only. Request logs now say which workspace a message came from, and record the
-- image-reading step the Code effort uses when its models can't see images.
BEGIN;

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "mode" "ConversationMode",
ADD COLUMN     "readerInputTokens" INTEGER,
ADD COLUMN     "readerOutputTokens" INTEGER,
ADD COLUMN     "readerProviderId" TEXT,
ADD COLUMN     "readerUpstreamModel" TEXT;

-- Earlier rows: the Code effort and messages in code conversations were in the Code workspace; the rest in Chat.
UPDATE "request_log" r SET "mode" = 'CODE'
WHERE coalesce(r."requestedModelId", r."modelId") = 'code'
   OR EXISTS (SELECT 1 FROM "conversation" c WHERE c."id" = r."conversationId" AND c."mode" = 'CODE');
UPDATE "request_log" SET "mode" = 'CHAT' WHERE "mode" IS NULL;

-- The coding instructions now come with the Code workspace (every effort), so the Code effort's copy goes
-- (only when it's still the text this project put there: an edited one stays).
UPDATE "model" SET "systemPrompt" = NULL, "updatedAt" = now()
WHERE "id" = 'code' AND "systemPrompt" LIKE 'You are working in AiKhane''s Code workspace, helping with programming.%';
UPDATE "model" SET "description" = 'The Code effort (Code workspace, Max): models for programming.', "updatedAt" = now()
WHERE "id" = 'code' AND "description" = 'The Code workspace: models for programming.';

COMMIT;
