import type { AgentName } from '../ai-core/ai.config';
import type { StopReason } from '../ai-core/agent-loop';
import type { ResponseChatMessageDto } from './dto/response-chat-message.dto';

// One NDJSON line of POST /ai-chat: the run timeline, then `done`, `error` or `interrupt`.
// `ping` only proves the line is alive; the sentences are the frontend's, in the user's language.
export type ChatStreamEvent =
  | ChatTimelineEvent
  | { type: 'ping' }
  | { type: 'interrupt'; thread_id: string; value: ShopperPause }
  | { type: 'done'; message: ResponseChatMessageDto }
  | { type: 'error'; reason: ChatErrorReason; retry_at?: string };

// What the registry buffers for a client that reattaches mid-run. `conversation` names where the
// run is: sent at its start, and again once the router titles a new conversation.
export type ChatTimelineEvent =
  | { type: 'conversation'; conversation_id: number; title: string | null }
  | { type: 'understood'; text: string }
  | { type: 'agent_start'; run_id: string; parent_id: string | null; agent: AgentName; source?: string }
  | { type: 'agent_end'; run_id: string; status: AgentEndStatus; reason?: StopReason; duration_ms: number }
  | { type: 'tool_start'; call_id: string; run_id: string; tool: string; args: ToolArgs }
  | ToolEndEvent
  | { type: 'pause'; kind: ShopperPause['kind']; part: string }
  | { type: 'pause_answer'; answer: ShopperAnswer };

export interface ToolEndEvent {
  type: 'tool_end';
  call_id: string;
  status: 'completed' | 'failed';
  row_count: number;
  truncated: boolean;
  duration_ms: number;
  error?: string;
}

// Only the arguments worth showing (a web query, a bike, dates) - never a cursor or the user's text.
export type ToolArgs = Record<string, string | number | boolean>;

// stopped: out of time or tool rounds, answered from what it had read.
export type AgentEndStatus = 'completed' | 'stopped' | 'failed';

export type ChatErrorReason = 'timeout' | 'failed' | 'budget';

// How the loop reports progress. It never waits for the line to be taken: a dropped
// connection must not kill a turn the tool rounds have already been paid for. A listener
// returns false once its line is gone, so the run knows the owner left.
export type EmitChatEvent = (event: ChatStreamEvent) => boolean | void;

// How the graph, its agents and their tools add to the run timeline; the registry fans it out.
export type EmitTimelineEvent = (event: ChatTimelineEvent) => void;

// The pause before the Shopper, with the answer already saved. search_bazaars: Pro, the owner
// confirms or declines. pro_offer: Free, the Pro offer in place of the confirm action.
export interface ShopperPause {
  kind: 'search_bazaars' | 'pro_offer';
  part: string;
  message: ResponseChatMessageDto;
}

// The owner's answer to the pause; anything but `search` from a Pro account ends the turn.
export const SHOPPER_ANSWERS = ['search', 'decline'] as const;
export type ShopperAnswer = (typeof SHOPPER_ANSWERS)[number];
