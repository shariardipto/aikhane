-- Pinned chats: shown at the top of the sidebar.
ALTER TABLE "conversation" ADD COLUMN "pinnedAt" TIMESTAMP(3);
