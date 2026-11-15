-- AlterTable
ALTER TABLE "request_log" ADD COLUMN     "identityQuestion" BOOLEAN NOT NULL DEFAULT false;

-- Identity questions answered by the old fixed reply count as identity questions too.
UPDATE "request_log" SET "identityQuestion" = true WHERE "answeredBy" = 'IDENTITY';
