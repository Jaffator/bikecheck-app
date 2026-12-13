-- An answer is written when its run starts, so it carries where the run is: running | paused | done | failed.
-- Rows from before are finished answers (and their questions), hence the default.
ALTER TABLE "chat_messages" ADD COLUMN "status" VARCHAR NOT NULL DEFAULT 'done';
-- The graph thread of the run that wrote the answer, so a paused run can be resumed after leaving the page.
ALTER TABLE "chat_messages" ADD COLUMN "thread_id" UUID;
