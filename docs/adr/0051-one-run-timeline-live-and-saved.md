# One run timeline, live and saved, in plain language

While the AI chat worked, the owner saw one grey line overwritten at every step and gone with the
answer; the stream sent only the first tool of a round, with no arguments, end or failure. **Every
answer now carries one Run Timeline above it: a tree of Agents with their Tool calls under them,
each with start and end. The live stream (`understood`, `agent_start`/`agent_end`,
`tool_start`/`tool_end`, `pause`, `pause_answer`) and the saved answer trace (`AgentTraceDto` →
`ToolTraceDto`, tree by `parent_id`) have the same shape, so the frontend draws both with one
`RunTimeline`, live, after a reattach to a running answer and after a reload (from the database).**

- **Two views.** Everyone gets plain language: the Agent as a heading (`Agent Kompatibilita`), under
  it one short sentence per Tool call that changes tense (Načítám → Načetl jsem → Nepodařilo se), no
  arguments or counts; a Search Worker shows only its source and listing count
  (`Agent Hledač · bazos.cz · 4 inzeráty`), and the collapsed heading only agents and time
  (`Agent Kompatibilita · 12 s`). Admins also get raw tool names, arguments, ms per row, model,
  tokens, the step count and the total cost as the last row, behind a "Detail / Jako uživatel" switch.
- **Explicit labels, no icons.** Agents are named in text (`Agent Mechanik`); only the status marks
  ⟳ ✓ ✗ ⏸ stay. A Tool call is shown as its sentence, with no "Nástroj" label (round 2 of PRD #439).
- **The router speaks once.** The first row for everyone is "Rozumím: …", the router's intent in one
  sentence; the router itself (Agent Rozcestník) shows only in the admin view.
- **Calm failures.** A failed call, a stopped agent ("zastaveno, došel čas") or an unavailable source
  ("nedostupný") is grey with ✗, never red; admins see the error text.
- **No answer streaming yet.** The last live row is "Píšu odpověď…"; token streaming is its own work.
- **The "search bazaars?" pause is a row** of the same timeline; one timeline covers the runs before
  and after it.

## Considered options

- **Keep the progress line and add tools to "How I got there"**: two places telling one story, and
  nothing visible while the answer is being made. Both are replaced.
- **One view for everyone with arguments and counts**: web queries and item counts are noise to an
  owner and leak internals; kept for admins.
- **Agent and tool icons, per-agent colours**: icons need learning, text names do not.
- **A separate trace shape for the saved answer**: two renderers drifting apart; one shape instead.

## Consequences

- The old `step` event and the old trace shape are gone, with no compatibility (no real users).
- A new tool needs its admin name and three sentences in i18n; an unknown one falls back to
  "Pracuju / Hotovo / Krok se nepovedl", never a raw name for a regular user.
- For everyone, arguments reach the client only from a whitelist: cursors and ids other than the
  bike's never do. Admins get the raw call.
