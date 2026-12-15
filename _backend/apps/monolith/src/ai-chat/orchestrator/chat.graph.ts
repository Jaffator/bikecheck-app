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
import type { AgentEntry, StopReason } from '../../ai-core/agent-loop';
import type { WebSearch } from '../../ai-core/web-search';
import type { AgentEndStatus, EmitTimelineEvent, ShopperAnswer, ShopperPause } from '../ai-chat.types';
import type { ToolTrace } from '../tools/langchain-tool';
import { garageAgent } from '../agents/garage/garage.agent';
import { compatibilityAgent } from '../agents/compatibility/compatibility.agent';
import { diagnosticAgent, type DiagnosticResult } from '../agents/diagnostic/diagnostic.agent';
import { marketAgent } from '../agents/market/market.agent';
import { shopperAgent, type ShopperResult } from '../agents/shopper/shopper.agent';
import type { ShoppedPart } from '../agents/search-worker/search-worker.agent';
import type { ModelCard } from '../answer-cards';
import { ChatState, type AgentDeps, type AgentInput, type ChatStateValues, type SavedTurn } from './chat.state';

// The chat as a graph: the orchestrator decides which agent takes the question, the agent
// answers. Supervisor style - agents are offered to the orchestrator as tools. Parts that fit, or
// a bike or part the market agent named, pause the turn for the owner's "search bazaars?" before
// the Shopper runs.

export interface ChatGraphDeps {
  models: ModelFactory;
  // The tools of one agent run for this user, each call on the timeline and in the trace.
  tools: (agent: CalledAgent, trace: ToolTrace) => StructuredToolInterface[];
  emit: EmitTimelineEvent;
  checkpointer: BaseCheckpointSaver;
  // The Shopper's bazaar search is Pro only, read when it would start.
  isPro: () => Promise<boolean>;
  // The Search Workers' only window outside the app.
  webSearch: WebSearch;
  // Writes the turn so far, so an owner who never answers the pause still has the answer.
  saveTurn: (state: ChatStateValues) => Promise<SavedTurn>;
  // Set on a new conversation's first question only: the router titles it in the same call.
  nameConversation?: (title: string) => Promise<void>;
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

// Every route carries the intent sentence, the first row of the owner's run timeline.
const routeSchema = z.object({
  intent: z
    .string()
    .describe(
      "What you understood the user wants, as one short phrase in the language of the user's last message, " +
        'e.g. "kompatibilita kazety pro Santa Cruz Megatower".',
    ),
});

// The first question of a conversation also names it.
const titledRouteSchema = routeSchema.extend({
  title: z
    .string()
    .describe(
      'A 2-5 word title of the conversation in the language of the user\'s message, e.g. "Kazeta pro Megatower".',
    ),
});

const TITLE_MAX_CHARS = 80;

const ROUTES = Object.entries(AGENTS).map(([name, description]) => ({ name, description, schema: routeSchema }));
const TITLED_ROUTES = ROUTES.map((route) => ({ ...route, schema: titledRouteSchema }));

const ORCHESTRATOR_PROMPT = `
You route the user's last message in a bike maintenance app to exactly one agent. Read the
conversation for context and call the tool of the agent that should answer, with a short intent
phrase saying what you understood. Never answer yourself.
`.trim();

const TITLE_PROMPT = 'This message starts the conversation: also give it a short title.';

// The compiled graph as the service drives it.
export interface ChatGraph {
  invoke(input: Partial<ChatStateValues> | Command, config: RunnableConfig): Promise<unknown>;
  getState(config: RunnableConfig): Promise<StateSnapshot>;
}

// What a called agent's node needs from the agent's answer.
interface CalledAgentResult {
  answer: string;
  cards: ModelCard[];
  status: AgentRunRecord['status'];
  stop_reason?: StopReason;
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
  // ---------- An agent run's end on the timeline; returns its duration for the trace ----------
  const agentEnd = (runId: string, started: number, end: { status: AgentEndStatus; reason?: StopReason }): number => {
    const duration_ms = Math.round(performance.now() - started);
    deps.emit({ type: 'agent_end', run_id: runId, ...end, duration_ms });
    return duration_ms;
  };

  const orchestrator = async (state: ChatStateValues): Promise<Command> => {
    const key = randomUUID();
    const started = performance.now();
    const titling = deps.nameConversation !== undefined;
    const router = deps.models
      .model('orchestrator')
      .bindTools?.(titling ? TITLED_ROUTES : ROUTES, { tool_choice: 'required' });
    if (router === undefined) throw new Error('the orchestrator model cannot bind tools');

    const prompt = titling ? `${ORCHESTRATOR_PROMPT}\n${TITLE_PROMPT}` : ORCHESTRATOR_PROMPT;
    const reply = await router.invoke([new SystemMessage(prompt), ...state.messages]);
    const route = AIMessage.isInstance(reply) ? reply.tool_calls?.[0] : undefined;
    const agent: CalledAgent = route !== undefined && route.name in AGENTS ? (route.name as CalledAgent) : 'garage';

    // The intent is the timeline's first row, so the router's own run is told only after it.
    const said: unknown = route?.args.intent;
    const intent = typeof said === 'string' && said.trim() !== '' ? said.trim() : undefined;
    if (intent !== undefined) deps.emit({ type: 'understood', text: intent });
    const titled: unknown = route?.args.title;
    if (typeof titled === 'string' && titled.trim() !== '') {
      await deps.nameConversation?.(titled.trim().slice(0, TITLE_MAX_CHARS));
    }
    deps.emit({ type: 'agent_start', run_id: key, parent_id: null, agent: 'orchestrator' });

    const run: AgentRunRecord = {
      key,
      parentKey: null,
      agent: 'orchestrator',
      model: AGENT_MODELS.orchestrator,
      status: 'completed',
      input_summary: summary(state.question),
      output_summary: agent,
      ...tokenUsage([reply]),
      duration_ms: agentEnd(key, started, { status: 'completed' }),
      calls: [],
    };

    return new Command({ goto: agent, update: { runs: [run], intent } });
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
      const key = randomUUID();
      const parentKey = state.runs.findLast((caller) => caller.agent === 'orchestrator')?.key ?? null;
      const started = performance.now();
      const calls: ToolCallRecord[] = [];
      deps.emit({ type: 'agent_start', run_id: key, parent_id: parentKey, agent });

      let result: Result;
      try {
        result = await build({
          model: deps.models.model(agent),
          tools: deps.tools(agent, { runId: key, emit: deps.emit, onCall: (record) => calls.push(record) }),
        }).invoke({ context: state.context, messages: state.messages, handoff: options.handoff?.(state) });
      } catch (error) {
        agentEnd(key, started, { status: 'failed' });
        throw error;
      }

      const record: AgentRunRecord = {
        key,
        parentKey,
        agent,
        model: AGENT_MODELS[agent],
        status: result.status,
        ...(result.stop_reason === undefined ? {} : { stop_reason: result.stop_reason }),
        input_summary: summary(state.question),
        output_summary: summary(result.answer),
        ...result.usage,
        duration_ms: agentEnd(key, started, { status: result.status, reason: result.stop_reason }),
        calls,
      };

      return { answer: result.answer, cards: result.cards, runs: [record], ...options.update?.(result) };
    };

  // ---------- The pause before the Shopper ----------
  // A node rerun from its top on resume, so Pro is read again when the search would start. The
  // save is its own node before it, which a resume does not run again.
  const shopperGate = async (state: ChatStateValues): Promise<Command> => {
    if (state.saved === undefined) throw new Error('the turn was not saved before the pause');

    const pro = await deps.isPro();
    const kind = pro ? 'search_bazaars' : 'pro_offer';
    const { part } = shoppedPart(state);
    // Told again on resume, as this node reruns, so the resumed stream has the whole pause row.
    deps.emit({ type: 'pause', kind, part });
    const said = interrupt<ShopperPause, ShopperAnswer>({ kind, part, message: state.saved.message });
    deps.emit({ type: 'pause_answer', answer: said });

    return new Command({
      goto: pro && said === 'search' ? 'shopper' : END,
      update: { pause: { kind, part, answer: said } },
    });
  };

  // ---------- The Shopper and its Search Workers ----------
  // Traced as the Shopper under the orchestrator, and each worker under the Shopper.
  const shopper = async (state: ChatStateValues): Promise<Partial<ChatStateValues>> => {
    const key = randomUUID();
    const parentKey = state.runs.findLast((caller) => caller.agent === 'orchestrator')?.key ?? null;
    const started = performance.now();
    const part = shoppedPart(state);
    deps.emit({ type: 'agent_start', run_id: key, parent_id: parentKey, agent: 'shopper' });

    let result: ShopperResult;
    try {
      result = await shopperAgent({
        model: deps.models.model('shopper'),
        workerModel: () => deps.models.model('search_worker'),
        webSearch: deps.webSearch,
        emit: deps.emit,
        runId: key,
      }).invoke({ context: state.context, part });
    } catch (error) {
      agentEnd(key, started, { status: 'failed' });
      throw error;
    }

    const run: AgentRunRecord = {
      key,
      parentKey,
      agent: 'shopper',
      model: AGENT_MODELS.shopper,
      status: result.status,
      input_summary: summary(part.part),
      output_summary: summary(result.answer),
      ...result.usage,
      duration_ms: agentEnd(key, started, { status: result.status }),
      calls: [],
    };
    const workers: AgentRunRecord[] = result.workers.map(({ source, ...worker }) => ({
      ...worker,
      source,
      parentKey: key,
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
