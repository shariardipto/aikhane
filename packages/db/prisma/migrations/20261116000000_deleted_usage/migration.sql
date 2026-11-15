-- Usage of deleted accounts, kept under a keyed hash of the phone number so deleting can't reset the limits.
CREATE TABLE "deleted_usage" (
    "phoneHash" TEXT NOT NULL,
    "windows" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deleted_usage_pkey" PRIMARY KEY ("phoneHash")
);

CREATE INDEX "deleted_usage_expiresAt_idx" ON "deleted_usage"("expiresAt");
