-- Incognito chats (signed-in users, Chat only): nothing is saved; request logs mark them so they can be counted.
ALTER TABLE "request_log" ADD COLUMN     "incognito" BOOLEAN NOT NULL DEFAULT false;
