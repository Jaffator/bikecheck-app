-- The saved run timeline: the router's intent and the pause with the owner's answer.
ALTER TABLE "chat_messages" ADD COLUMN "intent" TEXT;
ALTER TABLE "chat_messages" ADD COLUMN "pause_kind" VARCHAR;
ALTER TABLE "chat_messages" ADD COLUMN "pause_part" TEXT;
ALTER TABLE "chat_messages" ADD COLUMN "pause_answer" VARCHAR;
-- A tool call that failed, and why.
ALTER TABLE "chat_tool_calls" ADD COLUMN "status" VARCHAR NOT NULL DEFAULT 'completed';
ALTER TABLE "chat_tool_calls" ADD COLUMN "error" TEXT;
-- Why a stopped agent stopped.
ALTER TABLE "agent_runs" ADD COLUMN "stop_reason" VARCHAR;
