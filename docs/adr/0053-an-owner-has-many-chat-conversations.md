# An owner has many chat Conversations

The AI chat kept one thread per owner: every question saw the whole history, and an owner could not
start over without deleting everything. **An owner now has any number of Conversations
(`chat_conversations`); every message belongs to one (`chat_messages.conversation_id`, required), and
the model sees only its own Conversation's history.** The first question of a new Conversation
creates it, so a Conversation is never empty. Existing messages were deleted with the migration
(no real users).

- **One run per owner.** At most one answer is being made for an owner at a time, whichever
  Conversation it is in. A second question is refused with `409 RUN_IN_PROGRESS` naming the
  running Conversation; the composer elsewhere is locked with a link to it, and that Conversation
  cannot be deleted until the answer is done. Reattach and resume carry the
  Conversation.
- **Pauses per Conversation.** The "search bazaars?" pause (ADR 0051) belongs to the Conversation it
  was asked in and is answered there.
- **The router writes the title.** On a new Conversation's first question the router gives a 2-5
  word title in the same call as the intent, no extra model call. It never overwrites a title the
  owner set.
- **Rename and hard delete.** An owner renames or deletes one Conversation, or all of them ("delete
  my chat"); deleting is hard, with its messages. Another owner's Conversation answers 404.
- **Ordered by the last question.** Opening the chat shows the most recent Conversation; a rename
  does not move it.
- **The bike stays per question.** A Conversation has no bike of its own; opening one preselects the
  bike of its last question.

## Considered options

- **Keep one thread, add a "clear" button**: the owner loses the old answers to start a new topic.
- **A run per Conversation**: parallel answers per owner multiply cost and the monthly AI chat limit's edge cases
  for no real need.
- **A separate model call for the title**: one more call per Conversation; the router already reads
  the question.
- **Soft delete**: "delete my chat" has to mean deleted (ADR 0028).

## Consequences

- Deleting an Account deletes its Conversations with their messages.
- The chat eval scripts create a Conversation per case.
