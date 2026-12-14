import type { AgentName } from '../ai-core/ai.config';
import type { ResponseChatMessageDto } from './dto/response-chat-message.dto';

// What a held POST /ai-chat sends down the line, one JSON per line. A `step` says which agent
// is working and which tool its round started with, nothing else - the sentence is the
// frontend's, in the user's language. `ping` says nothing at all, and is the only thing sent while a round is running:
// without it a silent line and a thinking model read the same. `done` carries the saved answer;
// `error` says why there is none. `retry_at` is ISO and belongs to `budget` alone: the refusal
// names the moment the window frees up, and the sentence around that moment is the frontend's.
// `interrupt` says the run paused for the owner; `resume` continues it by `thread_id`. A Search
// Worker's `step` also names its `source` and the `part` (or bike) it looks for.
export type ChatStreamEvent =
  | { type: 'step'; agent: AgentName; tool: string; source?: string; part?: string }
  | { type: 'ping' }
  | { type: 'interrupt'; thread_id: string; value: ShopperPause }
  | { type: 'done'; message: ResponseChatMessageDto }
  | { type: 'error'; reason: ChatErrorReason; retry_at?: string };

export type ChatErrorReason = 'timeout' | 'failed' | 'budget';

// How the loop reports progress. It never waits for the line to be taken: a dropped
// connection must not kill a turn the tool rounds have already been paid for. A listener
// returns false once its line is gone, so the run knows the owner left.
export type EmitChatEvent = (event: ChatStreamEvent) => boolean | void;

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
