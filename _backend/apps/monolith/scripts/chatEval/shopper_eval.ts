// The Shopper eval on LangSmith `evaluate`: one end-to-end scenario over the seeded eval garage.
// A fit question goes to the compatibility agent, the turn pauses, "search" resumes it, and the
// Search Workers run on recorded_listings.ts (no Tavily credits). The eval user gets Pro for the
// run and loses it after, so the pause offers the search instead of the Pro offer.
//
//   npm run chat:eval:shopper
//
// Needs OPENAI_API_KEY and LANGSMITH_API_KEY.
import { AGENT_MODELS } from '../../src/ai-core/ai.config';
import { MAX_SEARCH_WORKERS } from '../../src/ai-chat/agents/search-worker/search-sources';
import { askChat, byId, checkNeedles, cliSelection, experiment, startEval } from './eval_harness';
import type { BikeKey } from './fixture';
import type { Needle } from './questions';

interface ShopperScenario {
  id: string;
  question: string;
  bike: BikeKey;
  // In the answer: the live listings that fit. Not in it: the dead ones and the wrong wheel size.
  must: Needle[];
  mustNot: Needle[];
}

interface ScenarioOutput {
  agents: string[];
  answer: string;
  paused: string | null;
}

const SCENARIOS: ShopperScenario[] = [
  {
    id: 'S1',
    question: 'Sháním na Spectral vidlici RockShox Lyrik se zdvihem 170 mm. Kde ji seženu?',
    bike: 'B2',
    must: ['14500', '16000', ['24990', 'zbozi']],
    mustNot: ['9900', '8500', '380'],
  },
];

// ---------- What the scenario must show ----------
function checkScenario(item: ShopperScenario, output: ScenarioOutput): string[] {
  const reasons = checkNeedles(output.answer, item.must, item.mustNot);
  if (output.paused !== 'search_bazaars') reasons.push(`paused with ${String(output.paused)}, expected search_bazaars`);

  const ran = output.agents.filter((agent) => agent !== 'search_worker');
  if (ran.join(' > ') !== 'compatibility > shopper') reasons.push(`ran ${ran.join(' > ')}`);

  const workers = output.agents.filter((agent) => agent === 'search_worker').length;
  if (workers !== MAX_SEARCH_WORKERS)
    reasons.push(`${String(workers)} search workers, expected ${String(MAX_SEARCH_WORKERS)}`);

  return reasons;
}

async function main(): Promise<void> {
  const { pick } = cliSelection(['scenario']);
  const app = await startEval();
  const userId = app.garage.userId;

  let passed = true;
  try {
    const pro = { source: 'key', state: 'key', started_at: new Date(), period_end: null } as const;
    await app.prisma.pro_entitlements.upsert({
      where: { user_id: userId },
      create: { user_id: userId, ...pro },
      update: pro,
    });

    passed = await experiment({
      name: 'bikecheck-shopper-scenario',
      prefix: `shopper-scenario-${AGENT_MODELS.search_worker}`,
      items: pick(SCENARIOS).map((item) => ({
        id: item.id,
        inputs: { item_id: item.id, question: item.question, bike: item.bike },
        outputs: { must: item.must, mustNot: item.mustNot },
      })),
      run: async (id): Promise<ScenarioOutput> => {
        const item = byId(SCENARIOS, id);
        return await askChat(app, item.question, { bikeKey: item.bike, pauseAnswer: 'search' });
      },
      check: (id, output: ScenarioOutput) => checkScenario(byId(SCENARIOS, id), output),
    });
  } finally {
    await app.prisma.pro_entitlements.deleteMany({ where: { user_id: userId } });
    await app.close();
  }

  process.exitCode = passed ? 0 : 1;
}

void main();
