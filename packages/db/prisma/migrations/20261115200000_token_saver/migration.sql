-- Token saver: before/after estimates per request, provider-reported cached tokens, and the running summary of long chats.
ALTER TABLE "request_log" ADD COLUMN "optimizerMode" TEXT;
ALTER TABLE "request_log" ADD COLUMN "promptTokensBefore" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "promptTokensAfter" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "historyDropped" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "optimizeMs" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "cachedTokens" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "summaryInputTokens" INTEGER;
ALTER TABLE "request_log" ADD COLUMN "summaryOutputTokens" INTEGER;

ALTER TABLE "conversation" ADD COLUMN "summary" TEXT;
ALTER TABLE "conversation" ADD COLUMN "summaryUntil" TIMESTAMP(3);
