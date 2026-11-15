-- Search chats: trigram indexes so "contains" searches on chat titles and message text stay fast.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "message_content_trgm_idx" ON "message" USING GIN ("content" gin_trgm_ops);
CREATE INDEX "conversation_title_trgm_idx" ON "conversation" USING GIN ("title" gin_trgm_ops);
