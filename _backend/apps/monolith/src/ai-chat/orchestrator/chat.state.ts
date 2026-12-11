import { Annotation } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import type { AgentRunRecord } from '../../ai-core/agent-run';

// What every agent knows about the turn besides the conversation.
export interface TurnContext {
  userId: number;
  today: string; // ISO
  userLanguage: string; // users.language ?? 'cs'
  currency: string; // users.currency ?? 'CZK'
  selectedBike: string | null; // "Santa Cruz Hightower" from the chat's picker
  stravaConnected: boolean; // users.strava_athlete_id
}

// The state of one chat turn. The checkpointer keeps it, so a paused turn resumes with its
// question and the trace of the agents that already ran.
export const ChatState = Annotation.Root({
  // The trimmed history and the question, as the agents read them.
  messages: Annotation<BaseMessage[]>,
  context: Annotation<TurnContext>,
  question: Annotation<string>,
  bike_id: Annotation<number | null>,
  answer: Annotation<string>,
  runs: Annotation<AgentRunRecord[]>({
    reducer: (all, added) => all.concat(added),
    default: () => [],
  }),
});

export type ChatStateValues = typeof ChatState.State;
