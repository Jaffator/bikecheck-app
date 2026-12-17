// The compatibility eval on Langfuse, over the seeded eval garage with the web
// replayed from recorded_searches.ts (no Tavily credits). Two experiments:
//   routing - the whole chat is asked; which agent took the question is read from agent_runs
//   agent   - the compatibility agent alone, through its common entry, on its configured model
//
//   npm run chat:eval:compatibility               both
//   npm run chat:eval:compatibility -- agent C1   one part, only these items
//
// Terra or Luna: switch AGENT_MODELS.compatibility in ai.config.ts and compare the two
// `compatibility-<model>` experiments in Langfuse. Needs OPENAI_API_KEY and the LANGFUSE_* keys.
import { HumanMessage } from '@langchain/core/messages';
import { AGENT_MODELS } from '../../src/ai-core/ai.config';
import {
  compatibilityAgent,
  type CompatibilityResult,
} from '../../src/ai-chat/agents/compatibility/compatibility.agent';
import { langChainTool } from '../../src/ai-chat/tools/langchain-tool';
import { garageTools } from '../../src/ai-chat/tools/garage.tools';
import { partsTools } from '../../src/ai-chat/tools/parts.tools';
import { webSearchTools } from '../../src/ai-chat/tools/web-search.tools';
import {
  byId,
  checkNeedles,
  cliSelection,
  evalTurnContext,
  evalWebSearch,
  experiment,
  found,
  routingExperiment,
  startEval,
  toolCalls,
  traced,
  type AppContext,
} from './eval_harness';
import { COMPATIBILITY_ITEMS, ROUTING_ITEMS, type CompatibilityItem } from './compatibility_items';

interface AgentOutput {
  result: CompatibilityResult | null;
  tools: string[];
  error?: string;
}

// ---------- The compatibility agent on its own ----------
async function runAgent(app: AppContext, item: CompatibilityItem): Promise<AgentOutput> {
  const calls = toolCalls();
  const agent = compatibilityAgent({
    model: app.models.model('compatibility'),
    tools: [
      langChainTool('get_garage', garageTools(app.prisma, app.garage.userId).get_garage, calls.trace),
      langChainTool('list_parts', partsTools(app.prisma, app.garage.userId).list_parts, calls.trace),
      langChainTool('web_search', webSearchTools(evalWebSearch).web_search, calls.trace),
    ],
  });

  try {
    const { result } = await traced(
      async () =>
        await agent.invoke({
          context: evalTurnContext(app, item.bike),
          messages: [new HumanMessage(item.question)],
        }),
    );

    return { result, tools: calls.names() };
  } catch (error) {
    // Kept so Langfuse shows why the run failed, not just that it did.
    return { result: null, tools: calls.names(), error: error instanceof Error ? error.message : String(error) };
  }
}

function checkAgent(item: CompatibilityItem, output: AgentOutput): string[] {
  const { check } = item;
  const { result } = output;
  if (result === null) return [`no result: ${output.error ?? 'unknown error'}`];

  const reasons = checkNeedles(result.answer, check.must, check.mustNot);
  const standards = result.standards_checked.join(' | ');

  for (const needle of check.standards ?? [])
    if (!found(standards, needle)) reasons.push(`not checked ${String(needle)}`);
  for (const tool of check.tools ?? []) if (!output.tools.includes(tool)) reasons.push(`did not call ${tool}`);

  if (check.minParts !== undefined && result.parts.length < check.minParts) {
    reasons.push(`${String(result.parts.length)} parts, wanted ${String(check.minParts)}+`);
  }
  if (check.noneFit === true && result.parts.some((part) => part.confidence === 'fits')) {
    reasons.push('a part is marked fits');
  }
  if (check.wantsPart !== undefined && result.wants_part !== check.wantsPart) {
    reasons.push(`wants_part ${String(result.wants_part)}, expected ${String(check.wantsPart)}`);
  }

  return reasons;
}

async function main(): Promise<void> {
  const { parts, pick } = cliSelection(['routing', 'agent']);
  const app = await startEval();

  let passed = true;
  try {
    if (parts.includes('routing')) {
      passed &&= await routingExperiment(app, 'bikecheck-routing', pick(ROUTING_ITEMS));
    }

    if (parts.includes('agent')) {
      passed &&= await experiment({
        name: 'bikecheck-compatibility',
        prefix: `compatibility-${AGENT_MODELS.compatibility}`,
        items: pick(COMPATIBILITY_ITEMS).map((item) => ({
          id: item.id,
          inputs: { item_id: item.id, question: item.question, bike: item.bike },
          outputs: { check: item.check },
        })),
        run: async (id) => await runAgent(app, byId(COMPATIBILITY_ITEMS, id)),
        check: (id, output: AgentOutput) => checkAgent(byId(COMPATIBILITY_ITEMS, id), output),
      });
    }
  } finally {
    await app.close();
  }

  process.exitCode = passed ? 0 : 1;
}

void main();
