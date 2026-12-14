// The Manuals eval on LangSmith (#423), over the ingested dev database. Two parts:
//   retrieval - search_manuals' search alone, in three modes (fulltext, vector, hybrid):
//               hit@6 (an expected page in the top 6) and MRR@10. The winner stays in the app.
//   answer    - the garage agent with only search_manuals; an LLM judge checks the figure
//               against the reference and that the Manual and page are cited.
//
//   npm run manuals:eval                    both
//   npm run manuals:eval -- retrieval M1 M2 one part, only these items
//
// Needs the dev database with Manuals ingested, OPENAI_API_KEY and LANGSMITH_API_KEY.
import { config } from 'dotenv';
import { resolve } from 'path';
import { HumanMessage } from '@langchain/core/messages';
import { ChatOpenAI } from '@langchain/openai';
import { Client } from 'langsmith';
import { evaluate, type EvaluationResult } from 'langsmith/evaluation';
import { z } from 'zod';
import { AGENT_MODELS } from '../../../src/ai-core/ai.config';
import { ModelFactory } from '../../../src/ai-core/model-factory';
import { PgManualSearch, type ManualPassage, type ManualSearchMode } from '../../../src/ai-core/manual-search';
import { garageAgent } from '../../../src/ai-chat/agents/garage/garage.agent';
import { langChainTool } from '../../../src/ai-chat/tools/langchain-tool';
import { manualsTools } from '../../../src/ai-chat/tools/manuals.tools';
import type { TurnContext } from '../../../src/ai-chat/orchestrator/chat.state';
import { syncDataset, type DatasetItem } from '../../chatEval/eval_harness';
import { MANUALS_ITEMS, type ManualsItem } from './items';

config({ path: resolve(__dirname, '../../../.env') });

const DATASET = 'bikecheck-manuals';
const MODES: ManualSearchMode[] = ['fulltext', 'vector', 'hybrid'];
const HIT_AT = 6;
const MRR_AT = 10;
const JUDGE_MODEL = 'gpt-6.1-terra';

const search = new PgManualSearch();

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

async function retrieval(items: ManualsItem[], examples: Awaited<ReturnType<typeof syncDataset>>): Promise<void> {
  // An unanswerable question has nothing to find; it is the answer part's to check.
  const answerable = new Set(items.filter((item) => item.expected !== null).map((item) => item.id));
  const data = examples.filter((example) => answerable.has(String(example.metadata?.item_id)));

  for (const mode of MODES) {
    const ranks: (number | null)[] = [];
    const results = await evaluate(
      async (inputs: Record<string, unknown>): Promise<{ rank: number | null; found: string[] }> => {
        const item = byId(String(inputs.item_id));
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
      {
        data,
        evaluators: [
          ({ outputs }): EvaluationResult => {
            const rank = outputs.rank as number | null;
            return { key: `hit@${HIT_AT}`, score: rank !== null && rank <= HIT_AT ? 1 : 0 };
          },
          ({ outputs }): EvaluationResult => {
            const rank = outputs.rank as number | null;
            return { key: `mrr@${MRR_AT}`, score: rank === null ? 0 : 1 / rank };
          },
        ],
        maxConcurrency: 4,
        experimentPrefix: `manuals-retrieval-${mode}`,
      },
    );

    const hit = ranks.filter((rank) => rank !== null && rank <= HIT_AT).length / Math.max(ranks.length, 1);
    const mrr =
      ranks.reduce<number>((sum, rank) => sum + (rank === null ? 0 : 1 / rank), 0) / Math.max(ranks.length, 1);
    console.log(
      `${mode.padEnd(8)} hit@${HIT_AT} ${hit.toFixed(2)}  mrr@${MRR_AT} ${mrr.toFixed(2)}  (${results.experimentName})`,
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

async function answers(items: ManualsItem[], examples: Awaited<ReturnType<typeof syncDataset>>): Promise<void> {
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
  const wanted = new Set(items.map((item) => item.id));

  const results = await evaluate(
    async (inputs: Record<string, unknown>): Promise<{ answer: string }> => {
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
      const result = await agent.invoke({ context, messages: [new HumanMessage(String(inputs.question))] });

      return { answer: result.answer };
    },
    {
      data: examples.filter((example) => wanted.has(String(example.metadata?.item_id))),
      evaluators: [
        async ({ inputs, outputs }): Promise<EvaluationResult[]> => {
          const item = byId(String(inputs.item_id));
          const verdict = await judge.invoke(
            `Question: ${item.question}\nReference: ${item.expected === null ? item.answer : `${item.answer} (${item.expected.map((place) => `${place.source}, page ${place.pages.join('/')}`).join('; ')})`}\n\nAnswer to judge:\n${String(outputs.answer)}`,
          );
          return [
            { key: 'correct', score: verdict.correct ? 1 : 0, comment: verdict.reason },
            { key: 'cites', score: verdict.cites ? 1 : 0 },
          ];
        },
      ],
      maxConcurrency: 4,
      experimentPrefix: `manuals-answer-${AGENT_MODELS.garage}`,
      metadata: { models: AGENT_MODELS },
    },
  );
  console.log(`Experiment: ${results.experimentName}`);
}

async function main(): Promise<void> {
  const [part, ...ids] = process.argv.slice(2);
  const items = ids.length > 0 ? ids.map(byId) : MANUALS_ITEMS;
  const examples = await syncDataset(new Client(), DATASET, datasetItems(MANUALS_ITEMS));
  const selected = examples.filter((example) => items.some((item) => item.id === String(example.metadata?.item_id)));

  if (part === undefined || part === 'retrieval') await retrieval(items, selected);
  if (part === undefined || part === 'answer') await answers(items, selected);
  await search.onModuleDestroy();
}

void main();
