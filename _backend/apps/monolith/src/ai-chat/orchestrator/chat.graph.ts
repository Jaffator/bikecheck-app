import { randomUUID } from 'node:crypto';
import {
  Command,
  END,
  START,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
  type StateSnapshot,
} from '@langchain/langgraph';
import type { RunnableConfig } from '@langchain/core/runnables';
import { AIMessage, SystemMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import { AGENT_MODELS, type AgentName } from '../../ai-core/ai.config';
import {
  summary,
  tokenUsage,
  type AgentRunRecord,
  type TokenUsage,
  type ToolCallRecord,
} from '../../ai-core/agent-run';
import type { ModelFactory } from '../../ai-core/model-factory';
import type { AgentEntry } from '../../ai-core/agent-loop';
import type { WebSearch } from '../../ai-core/web-search';
import type { EmitChatEvent, ShopperAnswer, ShopperPause } from '../ai-chat.types';
import { garageAgent } from '../agents/garage/garage.agent';
import { compatibilityAgent } from '../agents/compatibility/compatibility.agent';
import { diagnosticAgent, type DiagnosticResult } from '../agents/diagnostic/diagnostic.agent';
import { marketAgent } from '../agents/market/market.agent';
import { shopperAgent } from '../agents/shopper/shopper.agent';
import type { ShoppedPart } from '../agents/search-worker/search-worker.agent';
import { ChatState, type AgentDeps, type AgentInput, type ChatStateValues, type SavedTurn } from './chat.state';

// The chat as a graph: the orchestrator decides which agent takes the question, the agent
// answers. Supervisor style - agents are offered to the orchestrator as tools. Parts that fit, or
// a bike or part the market agent named, pause the turn for the owner's "search bazaars?" before
// the Shopper runs.

export interface ChatGraphDeps {
  models: ModelFactory;
  // The tools of one agent for this user, each reporting its calls to `onCall`.
  tools: (agent: CalledAgent, onCall: (record: ToolCallRecord) => void) => StructuredToolInterface[];
  emit: EmitChatEvent;
  checkpointer: BaseCheckpointSaver;
  // The Shopper's bazaar search is Pro only, read when it would start.
  isPro: () => Promise<boolean>;
  // The Search Workers' only window outside the app.
  webSearch: WebSearch;
  // Writes the turn so far, so an owner who never answers the pause still has the answer.
  saveTurn: (state: ChatStateValues) => Promise<SavedTurn>;
}

// The agents the orchestrator can hand a question to, described for its model.
const AGENTS = {
  garage:
    "Questions about the user's own bikes, mounted components, services, setup, costs and wear, " +
    'technical specs of a part from its Manual (oil volume, air pressure, torque, service steps) - ' +
    'and anything that fits no other agent, which the garage agent turns away itself.',
  compatibility:
    'Which part fits the user\'s bike, and upgrades: "what fork fits my bike", "I want lighter ' +
    'wheels", "will this cassette work". Questions about parts the user does not have yet.',
  diagnostic:
    'A symptom or a problem on the bike to find the cause of: "it clicks when I pedal", "the brake ' +
    'rubs", "the chain skips" - and the user\'s answer to a question the diagnostic agent asked back.',
  market:
    'Finding a whole bike or a named part in bazaars, or what it costs there: "what is my Orbea worth ' +
    'in bazaars", "find me a Canyon Strive", "kolik stojí Lyrik v bazaru". Not which part fits - that is compatibility.',
} satisfies Partial<Record<AgentName, string>>;

export type CalledAgent = keyof typeof AGENTS;

const ROUTES = Object.entries(AGENTS).map(([name, description]) => ({ name, description, schema: z.object({}) }));

const ORCHESTRATOR_PROMPT = `
You route the user's last message in a bike maintenance app to exactly one agent. Read the
conversation for context and call the tool of the agent that should answer. Never answer yourself.
`.trim();

// The compiled graph as the service drives it.
export interface ChatGraph {
  invoke(input: Partial<ChatStateValues> | Command, config: RunnableConfig): Promise<unknown>;
  getState(config: RunnableConfig): Promise<StateSnapshot>;
}

// What a called agent's node needs from the agent's answer.
interface CalledAgentResult {
  answer: string;
  status: AgentRunRecord['status'];
  usage: TokenUsage;
}

// How a called agent's node feeds the state and, when chained, what it is told from before.
interface CalledAgentOptions<Result> {
  update?: (result: Result) => Partial<ChatStateValues>;
  handoff?: (state: ChatStateValues) => string | undefined;
}

// A diagnosis that names a part, and is not still waiting on the owner's answer.
function partNeeded(diagnosis: DiagnosticResult | undefined): diagnosis is DiagnosticResult & { part: string } {
  return diagnosis !== undefined && !diagnosis.needs_follow_up && diagnosis.part !== null;
}

// ---------- The bike or part the Shopper looks for ----------
// What the market agent named, else the compatibility agent's best. Also read back for a saved pause.
export function searchedItem(
  state: Pick<ChatStateValues, 'searched_for' | 'fitting_parts'> | undefined,
): ShoppedPart | undefined {
  return state?.searched_for ?? state?.fitting_parts?.parts[0];
}

// The gate is only reached with one.
function shoppedPart(state: ChatStateValues): ShoppedPart {
  const part = searchedItem(state);
  if (part === undefined) throw new Error('the shopper has no part to look for');

  return part;
}

// ---------- The chat graph for one turn ----------
// Compiled per turn: the tools close over the user and the stream, the structure never changes.
export function buildChatGraph(deps: ChatGraphDeps): ChatGraph {
  const orchestrator = async (state: ChatStateValues): Promise<Command> => {
    const started = performance.now();
    const router = deps.models.model('orchestrator').bindTools?.(ROUTES, { tool_choice: 'required' });
    if (router === undefined) throw new Error('the orchestrator model cannot bind tools');

    const reply = await router.invoke([new SystemMessage(ORCHESTRATOR_PROMPT), ...state.messages]);
    const chosen = AIMessage.isInstance(reply) ? reply.tool_calls?.[0]?.name : undefined;
    const agent: CalledAgent = chosen !== undefined && chosen in AGENTS ? (chosen as CalledAgent) : 'garage';

    const run: AgentRunRecord = {
      key: randomUUID(),
      parentKey: null,
      agent: 'orchestrator',
      model: AGENT_MODELS.orchestrator,
      status: 'completed',
      input_summary: summary(state.question),
      output_summary: agent,
      ...tokenUsage([reply]),
      duration_ms: Math.round(performance.now() - started),
      calls: [],
    };

    return new Command({ goto: agent, update: { runs: [run] } });
  };

  // ---------- A node for an agent the orchestrator calls ----------
  // Runs the agent with its model and tools, and traces it under the orchestrator.
  const calledAgentNode =
    <Result extends CalledAgentResult>(
      agent: CalledAgent,
      build: (agentDeps: AgentDeps) => AgentEntry<AgentInput, Result>,
      options: CalledAgentOptions<Result> = {},
    ): ((state: ChatStateValues) => Promise<Partial<ChatStateValues>>) =>
    async (state: ChatStateValues): Promise<Partial<ChatStateValues>> => {
      const started = performance.now();
      const calls: ToolCallRecord[] = [];
      const result = await build({
        model: deps.models.model(agent),
        tools: deps.tools(agent, (record) => calls.push(record)),
        emit: deps.emit,
      }).invoke({ context: state.context, messages: state.messages, handoff: options.handoff?.(state) });

      const record: AgentRunRecord = {
        key: randomUUID(),
        parentKey: state.runs.findLast((caller) => caller.agent === 'orchestrator')?.key ?? null,
        agent,
        model: AGENT_MODELS[agent],
        status: result.status,
        input_summary: summary(state.question),
        output_summary: summary(result.answer),
        ...result.usage,
        duration_ms: Math.round(performance.now() - started),
        calls,
      };

      return { answer: result.answer, runs: [record], ...options.update?.(result) };
    };

  // ---------- The pause before the Shopper ----------
  // A node rerun from its top on resume, so Pro is read again when the search would start. The
  // save is its own node before it, which a resume does not run again.
  const shopperGate = async (state: ChatStateValues): Promise<Command> => {
    if (state.saved === undefined) throw new Error('the turn was not saved before the pause');

    const pro = await deps.isPro();
    const said = interrupt<ShopperPause, ShopperAnswer>({
      kind: pro ? 'search_bazaars' : 'pro_offer',
      part: shoppedPart(state).part,
      message: state.saved.message,
    });

    return new Command({ goto: pro && said === 'search' ? 'shopper' : END });
  };

  // ---------- The Shopper and its Search Workers ----------
  // Traced as the Shopper under the orchestrator, and each worker under the Shopper.
  const shopper = async (state: ChatStateValues): Promise<Partial<ChatStateValues>> => {
    const started = performance.now();
    const part = shoppedPart(state);
    const result = await shopperAgent({
      model: deps.models.model('shopper'),
      workerModel: () => deps.models.model('search_worker'),
      webSearch: deps.webSearch,
      emit: deps.emit,
    }).invoke({ context: state.context, part });

    const run: AgentRunRecord = {
      key: randomUUID(),
      parentKey: state.runs.findLast((caller) => caller.agent === 'orchestrator')?.key ?? null,
      agent: 'shopper',
      model: AGENT_MODELS.shopper,
      status: result.status,
      input_summary: summary(part.part),
      output_summary: summary(result.answer),
      ...result.usage,
      duration_ms: Math.round(performance.now() - started),
      calls: [],
    };
    const workers: AgentRunRecord[] = result.workers.map(({ source, ...worker }) => ({
      ...worker,
      source,
      key: randomUUID(),
      parentKey: run.key,
      agent: 'search_worker',
      model: AGENT_MODELS.search_worker,
      input_summary: summary(`${source}: ${part.part}`),
    }));

    return { answer: result.answer, listings: result.listings, runs: [run, ...workers] };
  };

  return (
    new StateGraph(ChatState)
      .addNode('orchestrator', orchestrator, { ends: Object.keys(AGENTS) })
      .addNode('garage', calledAgentNode('garage', garageAgent))
      .addNode(
        'compatibility',
        calledAgentNode('compatibility', compatibilityAgent, {
          update: (result) => ({ fitting_parts: result.result }),
          handoff: ({ diagnosis }) =>
            partNeeded(diagnosis)
              ? `likely cause: ${diagnosis.likely_cause}; part needed: ${diagnosis.part}.`
              : undefined,
        }),
      )
      .addNode(
        'diagnostic',
        calledAgentNode('diagnostic', diagnosticAgent, { update: (result) => ({ diagnosis: result.result }) }),
      )
      .addNode(
        'market',
        calledAgentNode('market', marketAgent, {
          update: (result) => ({ searched_for: result.result.item ?? undefined }),
        }),
      )
      .addNode('save_before_pause', async (state) => ({ saved: await deps.saveTurn(state) }))
      .addNode('shopper_gate', shopperGate, { ends: ['shopper', END] })
      .addNode('shopper', shopper)
      .addEdge(START, 'orchestrator')
      .addEdge('garage', END)
      // Search only for a part the owner wants (asked for one, or the diagnosis needs one); a fit check ends the turn.
      .addConditionalEdges(
        'compatibility',
        ({ fitting_parts, diagnosis }) =>
          (fitting_parts?.wants_part === true || partNeeded(diagnosis)) && (fitting_parts?.parts.length ?? 0) > 0
            ? 'save_before_pause'
            : END,
        ['save_before_pause', END],
      )
      // Something to look for goes to the pause; a question back ends the turn.
      .addConditionalEdges('market', ({ searched_for }) => (searched_for !== undefined ? 'save_before_pause' : END), [
        'save_before_pause',
        END,
      ])
      .addEdge('save_before_pause', 'shopper_gate')
      .addEdge('shopper', END)
      // A diagnosis that ends in a part goes on to find one that fits; anything else ends the turn.
      .addConditionalEdges('diagnostic', ({ diagnosis }) => (partNeeded(diagnosis) ? 'compatibility' : END), [
        'compatibility',
        END,
      ])
      .compile({ checkpointer: deps.checkpointer })
  );
}
