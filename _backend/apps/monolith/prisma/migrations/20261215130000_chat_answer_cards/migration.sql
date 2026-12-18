-- The cards under an answer: wear, checklist, choices.
ALTER TABLE "chat_messages" ADD COLUMN "cards" JSONB;
