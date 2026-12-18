// The Manuals eval on Langfuse (#423), over the ingested dev database. Two parts:
//   retrieval - search_manuals' search alone, in three modes (fulltext, vector, hybrid):
//               hit@6 (an expected page in the top 6) and MRR@10. The winner stays in the app.
//   answer    - the diagnostic agent with only search_manuals; an LLM judge checks the figure
//               against the reference and that the Manual and page are cited.
//
//   npm run manuals:eval                    both
//   npm run manuals:eval -- retrieval M1 M2 one part, only these items
//
// Needs the dev database with Manuals ingested, OPENAI_API_KEY and the LANGFUSE_* keys.
import { config } from 'dotenv';
import { resolve } from 'path';
import { HumanMessage } from '@langchain/core/messages';
import { ChatOpenAI } from '@langchain/openai';
import { LangfuseClient, type Evaluation } from '@langfuse/client';
import { z } from 'zod';
import { AGENT_MODELS } from '../../../src/ai-core/ai.config';
import { shutdownTracing, startTracing } from '../../../src/ai-core/tracing';
import { PgManualSearch, type ManualPassage, type ManualSearchMode } from '../../../src/ai-core/manual-search';
import { diagnosticAgent } from '../../../src/ai-chat/agents/diagnostic/diagnostic.agent';
import { langChainTool } from '../../../src/ai-chat/tools/langchain-tool';
import { manualsTools } from '../../../src/ai-chat/tools/manuals.tools';
import type { TurnContext } from '../../../src/ai-chat/orchestrator/chat.state';
import { itemIdOf, syncDataset, traced, type DatasetItem, type LangfuseItem } from '../../chatEval/eval_harness';
import { MANUALS_ITEMS, type ManualsItem } from './manuals-rag-items';

config({ path: resolve(__dirname, '../../../.env') });
startTracing();

const DATASET = 'bikecheck-manuals';
const MODES: ManualSearchMode[] = ['fulltext', 'vector', 'hybrid'];
const HIT_AT = 6;
const MRR_AT = 10;
const JUDGE_MODEL = 'gpt-6.1-terra';

const search = new PgManualSearch();
const langfuse = new LangfuseClient();

// ======================================================================
// datasetItems
//
// What:    turns the repo items (manuals-rag-items.ts) into Langfuse dataset items.
// Returns: one dataset item per question, with the reference answer as expected output.
// Why:     the Langfuse dataset is a copy; the repo file is the single source of truth.
// ======================================================================
function datasetItems(items: ManualsItem[]): DatasetItem[] {
  return items.map((item) => ({
    id: item.id,
    inputs: { item_id: item.id, question: item.question, brand: item.brand ?? null, year: item.year ?? null },
    outputs: { expected: item.expected, answer: item.answer, category: item.category },
  }));
}

// ======================================================================
// byId
//
// What:    finds an eval item by its id ("M1"), throws when the id does not exist.
// Returns: the full item - question, brand/year filters, expected pages, reference answer.
// Why:     Langfuse returns only the id, everything else is read from the repo.
// ======================================================================
function byId(id: string): ManualsItem {
  const item = MANUALS_ITEMS.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`no item ${id}`);
  return item;
}

// ---------- Retrieval ----------
// ======================================================================
// firstHit
//
// What:    finds where in the search results the right Manual page first appears.
// Returns: its position (1 = top result), or null when it is not in the results.
// Why:     both retrieval scores come from this position. A chunk covers pages
//          page..pageTo, so an expected page anywhere in that range counts.
// ======================================================================
function firstHit(item: ManualsItem, passages: ManualPassage[]): number | null {
  const expected = item.expected;
  if (expected === null) return null;
  const index = passages.findIndex((row) =>
    expected.some(
      (place) => row.source === place.source && place.pages.some((page) => page >= row.page && page <= row.pageTo),
    ),
  );

  return index === -1 ? null : index + 1;
}

// ======================================================================
// retrieval
//
// What:    runs only the search (no agent, no LLM) for every question, three times:
//          fulltext, vector and hybrid. Scores each run in Langfuse and prints a summary.
// Scores:  hit@6  - 1 when the right page is in the top 6 results the agent gets.
//          mrr@10 - 1 / position of the right page (1st = 1, 2nd = 0.5, ...).
// Why:     shows which search mode finds the right page best; that mode stays in the app.
//          Questions with no answer in any Manual are skipped - nothing to find.
// ======================================================================
async function retrieval(items: ManualsItem[], selected: LangfuseItem[]): Promise<void> {
  // An unanswerable question has nothing to find; it is the answer part's to check.
  const answerable = new Set(items.filter((item) => item.expected !== null).map((item) => item.id));
  const data = selected.filter((item) => answerable.has(itemIdOf(item)));
  const startedAt = new Date().toISOString();

  for (const mode of MODES) {
    const ranks: (number | null)[] = [];
    const result = await langfuse.experiment.run({
      name: `manuals-retrieval-${mode}`,
      runName: `manuals-retrieval-${mode}-${startedAt}`,
      data,
      task: async (dataItem): Promise<{ rank: number | null; found: string[] }> => {
        const item = byId(itemIdOf(dataItem));
        const passages = await search.search({
          query: item.question,
          brand: item.brand,
          product: item.product,
          year: item.year,
          limit: MRR_AT,
          mode,
        });
        const rank = firstHit(item, passages);
        ranks.push(rank);

        return { rank, found: passages.map((row) => `${row.source}, page ${row.page}`) };
      },
      evaluators: [
        ({ output }): Promise<Evaluation[]> => {
          const rank = (output as { rank: number | null }).rank;
          return Promise.resolve([
            { name: `hit@${HIT_AT}`, value: rank !== null && rank <= HIT_AT ? 1 : 0 },
            { name: `mrr@${MRR_AT}`, value: rank === null ? 0 : 1 / rank },
          ]);
        },
      ],
      maxConcurrency: 4,
    });

    const hit = ranks.filter((rank) => rank !== null && rank <= HIT_AT).length / Math.max(ranks.length, 1);
    const mrr =
      ranks.reduce<number>((sum, rank) => sum + (rank === null ? 0 : 1 / rank), 0) / Math.max(ranks.length, 1);
    console.log(
      `${mode.padEnd(8)} hit@${HIT_AT} ${hit.toFixed(2)}  mrr@${MRR_AT} ${mrr.toFixed(2)}  (${result.runName})`,
    );
  }
}

// ---------- Answer ----------
const verdictSchema = z
  .object({
    correct: z
      .boolean()
      .describe(
        'The answer gives the reference figure or fact; for an item with no Manual location, it does what the reference says.',
      ),
    cites: z
      .boolean()
      .describe(
        'The answer names the Manual and a page. For an item with no Manual location: true when it gives no figure as if from a Manual.',
      ),
    reason: z.string().describe('One sentence.'),
  })
  .meta({ title: 'verdict' });

// ======================================================================
// answers
//
// What:    the Diagnostic agent answers every question with search_manuals as its only
//          tool; an LLM judge compares each answer with the reference.
// Scores:  correct - the answer gives the reference figure (or says the Manuals have nothing).
//          cites   - the answer names the Manual and page it used.
// Why:     finding the page is not enough - this checks the agent reads it right and does
//          not invent figures. EVAL_MODEL=<model> tries another model, config untouched.
// ======================================================================
async function answers(items: ManualsItem[], selected: LangfuseItem[]): Promise<void> {
  // EVAL_MODEL tries the agent on another model without touching the config.
  const modelName = process.env.EVAL_MODEL ?? AGENT_MODELS.diagnostic;
  const judge = new ChatOpenAI({ model: JUDGE_MODEL, useResponsesApi: true }).withStructuredOutput(verdictSchema);
  const context: TurnContext = {
    userId: 0,
    today: new Date().toISOString().slice(0, 10),
    userLanguage: 'en',
    currency: 'CZK',
    selectedBike: null,
    stravaConnected: false,
  };
  const prefix = `manuals-answer-${modelName}`;

  const result = await langfuse.experiment.run({
    name: prefix,
    runName: `${prefix}-${new Date().toISOString()}`,
    data: selected,
    task: async (dataItem): Promise<{ answer: string }> => {
      const agent = diagnosticAgent({
        model: new ChatOpenAI({ model: modelName, useResponsesApi: true }),
        tools: [
          langChainTool('search_manuals', manualsTools(search).search_manuals, {
            runId: 'manuals-eval',
            emit: () => undefined,
            onCall: () => undefined,
          }),
        ],
      });
      const question = byId(itemIdOf(dataItem)).question;
      const run = await traced(async () => await agent.invoke({ context, messages: [new HumanMessage(question)] }));

      return { answer: run.answer };
    },
    evaluators: [
      async ({ input, output }): Promise<Evaluation[]> => {
        const item = byId(itemIdOf({ input }));
        const verdict = await judge.invoke(
          `Question: ${item.question}\nReference: ${item.expected === null ? item.answer : `${item.answer} (${item.expected.map((place) => `${place.source}, page ${place.pages.join('/')}`).join('; ')})`}\n\nAnswer to judge:\n${(output as { answer: string }).answer}`,
        );
        return [
          { name: 'correct', value: verdict.correct ? 1 : 0, comment: verdict.reason },
          { name: 'cites', value: verdict.cites ? 1 : 0 },
        ];
      },
    ],
    maxConcurrency: 4,
    metadata: { models: AGENT_MODELS },
  });
  console.log(`Experiment: ${result.runName}`);
}

// ======================================================================
// main
//
// What:    reads the CLI args, syncs the dataset to Langfuse, runs the chosen parts.
// Usage:   npm run manuals:eval [-- retrieval|answer [M1 M2 ...]]
// Why:     closes the DB pool and flushes Langfuse at the end, otherwise the last
//          results may never be sent.
// ======================================================================
async function main(): Promise<void> {
  const [part, ...ids] = process.argv.slice(2);
  const items = ids.length > 0 ? ids.map(byId) : MANUALS_ITEMS;
  const synced = await syncDataset(langfuse, { name: DATASET }, datasetItems(MANUALS_ITEMS));
  const selected = synced.filter((dataItem) => items.some((item) => item.id === itemIdOf(dataItem)));

  if (part === undefined || part === 'retrieval') await retrieval(items, selected);
  if (part === undefined || part === 'answer') await answers(items, selected);
  await search.onModuleDestroy();
  await langfuse.flush();
  await shutdownTracing();
}

void main();
