-- CreateEnum
CREATE TYPE "AttachmentKind" AS ENUM ('IMAGE', 'DOCUMENT', 'TEXT', 'SPREADSHEET', 'PRESENTATION', 'ARCHIVE', 'AUDIO', 'VIDEO', 'OTHER');

-- AlterTable
ALTER TABLE "attachment" ADD COLUMN     "draftId" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "kind" "AttachmentKind" NOT NULL DEFAULT 'IMAGE',
ADD COLUMN     "name" TEXT NOT NULL DEFAULT 'image',
ADD COLUMN     "note" TEXT,
ADD COLUMN     "parts" INTEGER,
ADD COLUMN     "storageKey" TEXT,
ADD COLUMN     "textChars" INTEGER,
ALTER COLUMN "messageId" DROP NOT NULL,
ALTER COLUMN "data" DROP NOT NULL;

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "fileCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "attachment_userId_draftId_idx" ON "attachment"("userId", "draftId");

-- CreateIndex
CREATE INDEX "attachment_expiresAt_idx" ON "attachment"("expiresAt");

-- Images saved before this change: a readable name and the same 15-day retention as new files.
UPDATE "attachment" SET
  "name" = 'image.' || CASE "mime" WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' WHEN 'image/gif' THEN 'gif' ELSE 'img' END,
  "expiresAt" = "createdAt" + interval '15 days'
WHERE "expiresAt" IS NULL;
