// The diagnostic eval on Langfuse, over the seeded eval garage with the web replayed
// from recorded_searches.ts (no Tavily credits) and the Manuals ingested in the dev database.
// Three experiments:
//   routing  - the whole chat is asked a symptom; which agent took it is read from agent_runs
//   agent    - the diagnostic agent alone, through its common entry, on its configured model
//   scenario - a symptom through the whole chat, on to the compatibility agent and a part that fits
//
//   npm run chat:eval:diagnostic                 all three
//   npm run chat:eval:diagnostic -- agent D1 D3  one part, only these items
//
// Terra or Luna: switch AGENT_MODELS.diagnostic in ai.config.ts and compare the two
// `diagnostic-<model>` experiments in Langfuse. Needs OPENAI_API_KEY and the LANGFUSE_* keys.
import { HumanMessage } from '@langchain/core/messages';
import { AGENT_MODELS } from '../../src/ai-core/ai.config';
import { PgManualSearch } from '../../src/ai-core/manual-search';
import { diagnosticAgent, type DiagnosticResult } from '../../src/ai-chat/agents/diagnostic/diagnostic.agent';
import { langChainTool } from '../../src/ai-chat/tools/langchain-tool';
import { garageTools } from '../../src/ai-chat/tools/garage.tools';
import { partsTools } from '../../src/ai-chat/tools/parts.tools';
import { servicesTools } from '../../src/ai-chat/tools/services.tools';
import { trackedActionTools } from '../../src/ai-chat/tools/tracked-actions.tools';
import { webSearchTools } from '../../src/ai-chat/tools/web-search.tools';
import { manualsTools } from '../../src/ai-chat/tools/manuals.tools';
import {
  askChat,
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
import {
  DIAGNOSTIC_ITEMS,
  DIAGNOSTIC_ROUTING_ITEMS,
  SCENARIO_ITEMS,
  type DiagnosticItem,
  type ScenarioItem,
} from './diagnostic_items';

// The Manuals ingested in the dev database, as in production.
const manualSearch = new PgManualSearch();

interface AgentOutput {
  result: DiagnosticResult | null;
  tools: string[];
}

interface ScenarioOutput {
  agents: string[];
  answer: string;
  searched: boolean;
}

// ---------- The diagnostic agent on its own ----------
async function runAgent(app: AppContext, item: DiagnosticItem): Promise<AgentOutput> {
  const calls = toolCalls();
  const userId = app.garage.userId;
  const agent = diagnosticAgent({
    model: app.models.model('diagnostic'),
    tools: [
      langChainTool('get_garage', garageTools(app.prisma, userId).get_garage, calls.trace),
      langChainTool('list_parts', partsTools(app.prisma, userId).list_parts, calls.trace),
      langChainTool('list_services', servicesTools(app.prisma, userId).list_services, calls.trace),
      langChainTool(
        'list_tracked_actions',
        trackedActionTools(app.tracking, app.prisma, userId).list_tracked_actions,
        calls.trace,
      ),
      langChainTool('search_manuals', manualsTools(manualSearch).search_manuals, calls.trace),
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
  } catch {
    return { result: null, tools: calls.names() };
  }
}

function checkAgent(item: DiagnosticItem, output: AgentOutput): string[] {
  const { check } = item;
  const { result } = output;
  if (result === null) return ['no result'];

  const reasons = checkNeedles(result.answer, check.must, check.mustNot);

  if (check.followUp !== undefined && result.needs_follow_up !== check.followUp) {
    reasons.push(check.followUp ? 'did not ask back' : 'asked back instead of diagnosing');
  }
  if (check.partNeeded !== undefined && (result.part !== null) !== check.partNeeded) {
    reasons.push(check.partNeeded ? 'named no part' : `named a part: ${String(result.part)}`);
  }
  for (const needle of check.part ?? [])
    if (!found(result.part ?? '', needle)) reasons.push(`part lacks ${String(needle)}`);
  for (const tool of check.tools ?? []) if (!output.tools.includes(tool)) reasons.push(`did not call ${tool}`);
  console.log('TMPDEBUG', item.id, reasons, output.tools, String(result.part), result.answer.slice(0, 200));

  return reasons;
}

// ---------- A symptom through the whole chat ----------
async function runScenario(app: AppContext, item: ScenarioItem): Promise<ScenarioOutput> {
  const asked = evalWebSearch.queries.length;
  const { agents, answer } = await askChat(app, item.question, { bikeKey: item.bike });

  return { agents, answer, searched: evalWebSearch.queries.length > asked };
}

function checkScenario(item: ScenarioItem, output: ScenarioOutput): string[] {
  const reasons = checkNeedles(output.answer, item.must);
  if (output.agents.join(' > ') !== item.agents.join(' > ')) {
    reasons.push(`ran ${output.agents.join(' > ')}, expected ${item.agents.join(' > ')}`);
  }
  if (!output.searched) reasons.push('never searched');

  return reasons;
}

async function main(): Promise<void> {
  const { parts, pick } = cliSelection(['routing', 'agent', 'scenario']);
  const app = await startEval();

  let passed = true;
  try {
    if (parts.includes('routing')) {
      passed &&= await routingExperiment(app, 'bikecheck-routing-diagnostic', pick(DIAGNOSTIC_ROUTING_ITEMS));
    }

    if (parts.includes('agent')) {
      passed &&= await experiment({
        name: 'bikecheck-diagnostic',
        prefix: `diagnostic-${AGENT_MODELS.diagnostic}`,
        items: pick(DIAGNOSTIC_ITEMS).map((item) => ({
          id: item.id,
          inputs: { item_id: item.id, question: item.question, bike: item.bike },
          outputs: { check: item.check },
        })),
        run: async (id) => await runAgent(app, byId(DIAGNOSTIC_ITEMS, id)),
        check: (id, output: AgentOutput) => checkAgent(byId(DIAGNOSTIC_ITEMS, id), output),
      });
    }

    if (parts.includes('scenario')) {
      passed &&= await experiment({
        name: 'bikecheck-diagnostic-scenario',
        prefix: `diagnostic-scenario-${AGENT_MODELS.diagnostic}`,
        items: pick(SCENARIO_ITEMS).map((item) => ({
          id: item.id,
          inputs: { item_id: item.id, question: item.question, bike: item.bike },
          outputs: { agents: item.agents, must: item.must },
        })),
        run: async (id) => await runScenario(app, byId(SCENARIO_ITEMS, id)),
        check: (id, output: ScenarioOutput) => checkScenario(byId(SCENARIO_ITEMS, id), output),
      });
    }
  } finally {
    await app.close();
    await manualSearch.onModuleDestroy();
  }

  process.exitCode = passed ? 0 : 1;
}

void main();
