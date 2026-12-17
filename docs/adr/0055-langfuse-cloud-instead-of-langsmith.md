# Langfuse Cloud instead of LangSmith

Agent runs were traced, and the AI evals run, on LangSmith. **Both now go to Langfuse Cloud, EU
region (`https://cloud.langfuse.com`), and LangSmith is gone.** There are two Langfuse projects,
dev and prod, each with its own keys, and tracing runs locally and in production.

- **Tracing.** `src/instrumentation.ts` is the first import of `main.ts`: it starts OpenTelemetry
  (`NodeSDK` with `LangfuseSpanProcessor`). `AiChatService.runGraph` passes a Langfuse
  `CallbackHandler` to `graph.invoke`, so one chat run is one trace with the whole tree: graph,
  nodes, LLM calls and tools. The trace carries `userId` (the owner's id) and `sessionId` (the run's
  `threadId`). Buffered spans are flushed when the app shuts down.
- **Off without keys.** No `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` means no OpenTelemetry and
  no handler: tests and CI send nothing.
- **Evals.** Datasets live in Langfuse and are synced from the items in code, which stay the source
  of truth: upserted by id, stale items deleted (one `syncDataset` in `eval_harness.ts`). An eval is
  three dataset runs; an item passes in two of three, counted and printed in the console as before.
  The evaluators (`checks`, `hit@k`, `mrr@k`, the LLM judge's `correct` / `cites`) and the run name
  prefixes (`garage-<model>`, `manuals-retrieval-<mode>`, ...) did not change.

## Considered options

- **Stay on LangSmith**: production was never traced there; Langfuse gives the same run tree,
  datasets and experiments, with an EU region.
- **Self-hosted Langfuse**: no third party, but one more set of containers (Postgres, ClickHouse,
  Redis, blob storage) to run and back up on the server.
- **Trace only in dev**: production is where an answer goes wrong for a real owner.

## Consequences

- **Production traces go to a third party.** Questions, answers and tool results of a chat turn
  are sent to Langfuse Cloud (EU), tagged with the owner's `userId` and the run's `sessionId`. This
  is the reason for the EU region and the separate prod project.
- The LangSmith history was backed up locally (`D:\Projects\langsmith-backup-2026-12-17`) and is
  not migrated.
- A hand-built agent in an eval (compatibility, diagnostic, Manuals answer) runs under the same
  handler through `traced()`, so its LLM calls land in the item's trace too.
