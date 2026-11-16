-- Feedback, bug reports and reply ratings; request logs remember the reply they made.
ALTER TABLE "request_log" ADD COLUMN "messageId" TEXT;

CREATE TYPE "FeedbackKind" AS ENUM ('FEEDBACK', 'BUG');
CREATE TYPE "FeedbackStatus" AS ENUM ('NEW', 'SEEN', 'PLANNED', 'FIXED', 'WONT_FIX');
CREATE TYPE "Thumb" AS ENUM ('UP', 'DOWN');

CREATE TABLE "feedback" (
    "id" TEXT NOT NULL,
    "kind" "FeedbackKind" NOT NULL,
    "userId" TEXT,
    "guest" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT,
    "email" TEXT,
    "planId" TEXT,
    "rating" INTEGER,
    "category" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "page" TEXT,
    "device" TEXT,
    "language" TEXT,
    "conversationId" TEXT,
    "messageId" TEXT,
    "requestLogId" TEXT,
    "modelId" TEXT,
    "errorText" TEXT,
    "transcript" JSONB,
    "status" "FeedbackStatus" NOT NULL DEFAULT 'NEW',
    "note" TEXT,
    "handledBy" TEXT,
    "handledAt" TIMESTAMP(3),
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "feedback_kind_status_createdAt_idx" ON "feedback"("kind", "status", "createdAt");
CREATE INDEX "feedback_userId_createdAt_idx" ON "feedback"("userId", "createdAt");
CREATE INDEX "feedback_ipHash_createdAt_idx" ON "feedback"("ipHash", "createdAt");

CREATE TABLE "message_rating" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT,
    "userId" TEXT,
    "thumb" "Thumb" NOT NULL,
    "reason" TEXT,
    "modelId" TEXT,
    "upstreamModel" TEXT,
    "providerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "message_rating_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "message_rating_messageId_userId_key" ON "message_rating"("messageId", "userId");
CREATE INDEX "message_rating_createdAt_idx" ON "message_rating"("createdAt");
