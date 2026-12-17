// The Manuals eval on Langfuse (#423), over the ingested dev database. Two parts:
//   retrieval - search_manuals' search alone, in three modes (fulltext, vector, hybrid):
//               hit@6 (an expected page in the top 6) and MRR@10. The winner stays in the app.
//   answer    - the garage agent with only search_manuals; an LLM judge checks the figure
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
import { ModelFactory } from '../../../src/ai-core/model-factory';
import { shutdownTracing, startTracing } from '../../../src/ai-core/tracing';
import { PgManualSearch, type ManualPassage, type ManualSearchMode } from '../../../src/ai-core/manual-search';
import { garageAgent } from '../../../src/ai-chat/agents/garage/garage.agent';
import { langChainTool } from '../../../src/ai-chat/tools/langchain-tool';
import { manualsTools } from '../../../src/ai-chat/tools/manuals.tools';
import type { TurnContext } from '../../../src/ai-chat/orchestrator/chat.state';
import { itemIdOf, syncDataset, traced, type DatasetItem, type LangfuseItem } from '../../chatEval/eval_harness';
import { MANUALS_ITEMS, type ManualsItem } from './items';

config({ path: resolve(__dirname, '../../../.env') });
startTracing();

const DATASET = 'bikecheck-manuals';
const MODES: ManualSearchMode[] = ['fulltext', 'vector', 'hybrid'];
const HIT_AT = 6;
const MRR_AT = 10;
const JUDGE_MODEL = 'gpt-6.1-terra';

const search = new PgManualSearch();
const langfuse = new LangfuseClient();

function datasetItems(items: ManualsItem[]): DatasetItem[] {
  return items.map((item) => ({
    id: item.id,
    inputs: { item_id: item.id, question: item.question, brand: item.brand ?? null, year: item.year ?? null },
    outputs: { expected: item.expected, answer: item.answer, category: item.category },
  }));
}

function byId(id: string): ManualsItem {
  const item = MANUALS_ITEMS.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`no item ${id}`);
  return item;
}

// ---------- Retrieval ----------
// 1-based rank of the first passage from an expected Manual and page; null when none is in the list.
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

async function answers(items: ManualsItem[], selected: LangfuseItem[]): Promise<void> {
  const models = new ModelFactory();
  const judge = new ChatOpenAI({ model: JUDGE_MODEL, useResponsesApi: true }).withStructuredOutput(verdictSchema);
  const context: TurnContext = {
    userId: 0,
    today: new Date().toISOString().slice(0, 10),
    userLanguage: 'en',
    currency: 'CZK',
    selectedBike: null,
    stravaConnected: false,
  };
  const prefix = `manuals-answer-${AGENT_MODELS.garage}`;

  const result = await langfuse.experiment.run({
    name: prefix,
    runName: `${prefix}-${new Date().toISOString()}`,
    data: selected,
    task: async (dataItem): Promise<{ answer: string }> => {
      const agent = garageAgent({
        model: models.model('garage'),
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
