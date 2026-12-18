// The RAG eval on Langfuse: a fork-oil question through the whole chat, on B2 Canyon Spectral
// (Fox 36 Factory) from the eval garage. Passes when search_manuals is the first tool that looks
// anything up (web_search may follow, never come first).
//
//   npm run chat:eval:rag           both items
//   npm run chat:eval:rag -- R1     only this item
//
// Needs the Manuals ingested in the dev database, OPENAI_API_KEY and the LANGFUSE_* keys.
import { AGENT_MODELS } from '../../src/ai-core/ai.config';
import type { ChatStreamEvent } from '../../src/ai-chat/ai-chat.types';
import { byId, cliSelection, experiment, startEval, type AppContext } from './eval_harness';
import { bike } from './fixture';

interface RagItem {
  id: string;
  question: string;
}

interface RagOutput {
  agents: string[];
  tools: string[];
  answer: string;
}

const ITEMS: RagItem[] = [
  { id: 'R1', question: 'jaky olej patří do vidlice' },
  { id: 'R2', question: 'jaky olej mam dat do vidlice' },
];

// The bike with a fork the Manuals cover.
const BIKE_KEY = 'B2';

// Tools that fetch knowledge; garage reads before them are fine.
const LOOKUP_TOOLS = ['search_manuals', 'web_search'];

// ---------- One question through the whole chat, on the Spectral ----------
async function runItem(app: AppContext, bikeId: number, item: RagItem): Promise<RagOutput> {
  const userId = app.garage.userId;
  await app.chat.deleteConversations(userId);

  let answer: { id: number; content: string } | undefined;
  const emit = (event: ChatStreamEvent): void => {
    if (event.type === 'done') answer = event.message;
  };
  await app.chat.ask(userId, { question: item.question, bike_id: bikeId }, emit);
  if (answer === undefined) return { agents: ['failed'], tools: [], answer: '' };

  const [runs, calls] = await Promise.all([
    app.prisma.agent_runs.findMany({
      where: { message_id: answer.id, parent_run_id: { not: null } },
      orderBy: { id: 'asc' },
      select: { agent: true },
    }),
    app.prisma.chat_tool_calls.findMany({
      where: { message_id: answer.id },
      orderBy: { id: 'asc' },
      select: { tool_name: true },
    }),
  ]);

  return { agents: runs.map((run) => run.agent), tools: calls.map((call) => call.tool_name), answer: answer.content };
}

function checkItem(output: RagOutput): string[] {
  const firstLookup = output.tools.find((tool) => LOOKUP_TOOLS.includes(tool));
  if (firstLookup === 'search_manuals') return [];

  return [
    `first lookup ${firstLookup ?? 'none'} (tools: ${output.tools.join(', ') || 'none'}; agents: ${output.agents.join(' > ')})`,
  ];
}

async function main(): Promise<void> {
  const { pick } = cliSelection(['agent']);
  const app = await startEval();

  let passed = true;
  try {
    const bikeId = app.garage.bikeIds.get(BIKE_KEY);
    if (bikeId === undefined) throw new Error(`Eval garage has no ${BIKE_KEY}`);
    const picked = bike(BIKE_KEY);

    passed = await experiment({
      name: 'bikecheck-rag',
      prefix: `rag-${AGENT_MODELS.diagnostic}`,
      items: pick(ITEMS).map((item) => ({
        id: item.id,
        inputs: {
          item_id: item.id,
          question: item.question,
          bike: `${picked.brand} ${picked.model} ${String(picked.year)}`,
        },
        outputs: { first_lookup: 'search_manuals' },
      })),
      run: async (id) => await runItem(app, bikeId, byId(ITEMS, id)),
      check: (_id, output: RagOutput) => checkItem(output),
    });
  } finally {
    await app.close();
  }

  process.exitCode = passed ? 0 : 1;
}

void main();
