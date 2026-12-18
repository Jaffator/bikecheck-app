import { Annotation } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentRunRecord } from '../../ai-core/agent-run';
import type { ResponseChatMessageDto } from '../dto/response-chat-message.dto';
import type { ShopperAnswer, ShopperPause } from '../ai-chat.types';
import type { CompatibilityResult } from '../agents/compatibility/compatibility.agent';
import type { DiagnosticResult } from '../agents/diagnostic/diagnostic.agent';
import type { ModelCard } from '../answer-cards';
import type { Listing, ShoppedPart } from '../agents/search-worker/search-worker.agent';

// What every agent knows about the turn besides the conversation.
export interface TurnContext {
  userId: number;
  today: string; // ISO
  userLanguage: string; // users.language ?? 'cs'
  currency: string; // users.currency ?? 'CZK'
  selectedBike: string | null; // "Santa Cruz Hightower" from the chat's picker
  stravaConnected: boolean; // users.strava_athlete_id
}

// A turn saved before it paused: its answer message, and the database id of each run written.
export interface SavedTurn {
  message: ResponseChatMessageDto;
  run_ids: Record<string, number>;
}

// The "search bazaars?" pause of a turn, and what the owner said to it.
export interface TurnPause {
  kind: ShopperPause['kind'];
  part: string;
  answer: ShopperAnswer;
}

// What a chat agent is built with, once per turn.
export interface AgentDeps {
  model: BaseChatModel;
  tools: StructuredToolInterface[];
}

// What a chat agent is asked: the turn's context and the conversation ending in the question.
export interface AgentInput {
  context: TurnContext;
  messages: BaseMessage[];
  // What the agent before it found, when the orchestrator chains one agent after another.
  handoff?: string;
}

// The state of one chat turn. The checkpointer keeps it, so a paused turn resumes with its
// question and the trace of the agents that already ran.
export const ChatState = Annotation.Root({
  // The trimmed history and the question, as the agents read them.
  messages: Annotation<BaseMessage[]>,
  context: Annotation<TurnContext>,
  question: Annotation<string>,
  bike_id: Annotation<number | null>,
  // The answer message, written empty when the run starts; the end of the turn fills it in.
  answer_id: Annotation<number>,
  // Every agent that answers in the turn adds its part, in order: a diagnosis, then the parts that fit.
  answer: Annotation<string>({
    reducer: (all, added) => (all === '' ? added : `${all}\n\n${added}`),
    default: () => '',
  }),
  // The cards every agent adds under its part, as the model wrote them; filled in when saved.
  cards: Annotation<ModelCard[]>({
    reducer: (all, added) => all.concat(added),
    default: () => [],
  }),
  // The diagnostic agent's finding; a needed part sends the turn on to the compatibility agent.
  diagnosis: Annotation<DiagnosticResult | undefined>,
  // The parts the compatibility agent found to fit, for the agent the orchestrator calls next.
  fitting_parts: Annotation<CompatibilityResult | undefined>,
  // The bike or part the market agent named, for the Shopper; unset, it takes the best fitting part.
  searched_for: Annotation<ShoppedPart | undefined>,
  // What the Shopper found, saved with the answer for the listing cards.
  listings: Annotation<Listing[] | undefined>,
  // The router's sentence of what it understood, saved with the answer.
  intent: Annotation<string | undefined>,
  // The pause and the owner's answer to it, saved with the answer once resumed.
  pause: Annotation<TurnPause | undefined>,
  // Set when the turn was saved at the pause; the end of the turn then adds to it.
  saved: Annotation<SavedTurn | undefined>,
  runs: Annotation<AgentRunRecord[]>({
    reducer: (all, added) => all.concat(added),
    default: () => [],
  }),
});

export type ChatStateValues = typeof ChatState.State;
