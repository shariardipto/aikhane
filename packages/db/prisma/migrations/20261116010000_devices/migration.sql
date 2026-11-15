-- Devices: where each sign-in came from, when it was last active, and why a device was signed out remotely.
ALTER TABLE "session" ADD COLUMN "city" TEXT,
ADD COLUMN "country" TEXT,
ADD COLUMN "lastActiveAt" TIMESTAMP(3),
ADD COLUMN "deviceHash" TEXT,
ADD COLUMN "notice" TEXT;

CREATE TABLE "session_end" (
    "deviceHash" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "byDevice" TEXT,
    "endedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_end_pkey" PRIMARY KEY ("deviceHash")
);

CREATE INDEX "session_end_expiresAt_idx" ON "session_end"("expiresAt");
