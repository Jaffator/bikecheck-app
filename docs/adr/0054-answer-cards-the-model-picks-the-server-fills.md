# Answer Cards: the model picks, the server fills the numbers

An answer was one block of text, with wear figures and "what I checked" buried in prose and a
clarifying question at its end. **An answer is now `{ text, cards[] }`: the text opens with the
conclusion, and the data goes into small Cards under it. The model picks which Cards to show and
what goes in them; the server fills every number from the database.** Cards are saved on
`chat_messages.cards`, sent in the `done` event and read back with the Conversation.

- **Three types.** `wear` (wear bars of Tracked Actions), `checklist` (Ověřeno / Chybí) and
  `choices` (2-4 short answers to the question the text ends with).
- **Card types per Agent.** Each Agent's output schema holds only its own types: Agent Mechanik
  `wear` and `choices`, Agent Kompatibilita `checklist` and `choices`, Agent Diagnostik and Agent
  Nákupčí `choices` only.
- **The model gives ids, not numbers.** A `wear` card names Tracked Actions by id; the server reads
  their percentage and remaining distance or time. Ids that are not the owner's are dropped, and a
  Card left with nothing to show is dropped.
- **One question at a time.** Only the last `choices` card counts. Clicking a choice sends its text as
  the next question; the choices go once that question is asked.

## Considered options

- **The model writes the numbers into the Card**: it can misread or round them; the database is the
  source.
- **One shared Card schema for every Agent**: the model would offer wear bars from a compatibility
  check; a narrower schema per Agent keeps it on topic.
- **Parse the data out of the text**: brittle, and the text would still repeat it.
- **Action buttons (log a service, open a part)**: left for later.

## Consequences

- A new Card type needs a schema in `answer-cards.ts`, a DTO, a frontend component and its i18n.
- Agent Mechanik's free text moved into the same structured result as the other Agents.
