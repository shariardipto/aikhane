-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "ipHash" TEXT;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "isAnonymous" BOOLEAN DEFAULT false;

-- CreateIndex
CREATE INDEX "request_log_ipHash_createdAt_idx" ON "request_log"("ipHash", "createdAt");
