-- The Free AI limit counts here, not from chat_messages, which "delete my chat" wipes.
ALTER TABLE "users" ADD COLUMN "ai_questions_month" TIMESTAMPTZ(6);
ALTER TABLE "users" ADD COLUMN "ai_questions_used" INTEGER NOT NULL DEFAULT 0;
