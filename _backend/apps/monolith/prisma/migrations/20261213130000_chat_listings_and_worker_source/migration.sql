-- The Shopper's listings behind an answer, drawn as cards in the chat.
ALTER TABLE "chat_messages" ADD COLUMN "listings" JSONB;
-- The source a Search Worker searched, shown per worker in the trace.
ALTER TABLE "agent_runs" ADD COLUMN "source" VARCHAR;
