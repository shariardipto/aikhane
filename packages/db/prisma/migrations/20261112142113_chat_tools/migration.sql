-- AlterTable
ALTER TABLE "message" ADD COLUMN     "sources" JSONB;

-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "tool" TEXT;
