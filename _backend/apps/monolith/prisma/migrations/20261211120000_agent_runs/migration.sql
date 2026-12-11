-- One row per agent that worked on an answer: the orchestrator, and each agent it called under it.
-- Tokens are stored, money is not: the cost is priced at read time from the config.
CREATE TABLE "agent_runs" (
  "id"             SERIAL         PRIMARY KEY,
  "message_id"     INTEGER        NOT NULL REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "parent_run_id"  INTEGER        REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "agent"          VARCHAR        NOT NULL,
  "model"          VARCHAR        NOT NULL,
  -- completed | stopped (out of rounds or time, answered from what it read)
  "status"         VARCHAR        NOT NULL,
  "input_summary"  TEXT,
  "output_summary" TEXT,
  "input_tokens"   INTEGER        NOT NULL DEFAULT 0,
  "cached_tokens"  INTEGER        NOT NULL DEFAULT 0,
  "output_tokens"  INTEGER        NOT NULL DEFAULT 0,
  "duration_ms"    INTEGER,
  "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE INDEX "agent_runs_message" ON "agent_runs" ("message_id");

ALTER TABLE "chat_tool_calls"
  ADD COLUMN "agent_run_id" INTEGER REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Admins see tokens and cost under each answer; set by hand.
ALTER TABLE "users" ADD COLUMN "is_admin" BOOLEAN NOT NULL DEFAULT false;
