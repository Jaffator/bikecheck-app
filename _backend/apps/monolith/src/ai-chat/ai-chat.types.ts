import type { AgentName } from '../ai-core/ai.config';
import type { StopReason } from '../ai-core/agent-loop';
import type { ResponseChatMessageDto } from './dto/response-chat-message.dto';

// What a held POST /ai-chat sends down the line, one JSON per line. The run timeline comes first:
// `understood` (the router's intent sentence, for everyone), then `agent_*` and `tool_*` in the
// order they happen, `run_id` and `parent_id` building the agent tree and `call_id` pairing a
// tool's start with its end. `pause` and `pause_answer` are the "search bazaars?" row. The
// sentences are the frontend's, in the user's language. `ping` says nothing at all: without it a
// silent line and a thinking model read the same. `done` carries the saved answer; `error` says
// why there is none, `retry_at` (ISO) belonging to `budget` alone. `interrupt` says the run paused
// for the owner; `resume` continues it by `thread_id`.
export type ChatStreamEvent =
  | ChatTimelineEvent
  | { type: 'ping' }
  | { type: 'interrupt'; thread_id: string; value: ShopperPause }
  | { type: 'done'; message: ResponseChatMessageDto }
  | { type: 'error'; reason: ChatErrorReason; retry_at?: string };

// What the registry buffers for a client that reattaches mid-run.
export type ChatTimelineEvent =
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
