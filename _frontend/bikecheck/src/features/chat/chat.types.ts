// Backend ai-chat response types. The streamed route is written by hand: `gen:api` reads
// OpenAPI, which cannot describe a body delivered one line at a time.
import type { AttentionLevel, WearAxis } from "../service_tracking/tracking.types";

export type ChatRole = "user" | "assistant";

// Where an answer's run is. The answer is written empty when its run starts, so a page opened
// mid-run finds it `running`; a question is always `done`.
export type ChatMessageStatus = "running" | "paused" | "done" | "failed";

// A paused run's "search bazaars?" (Pro) or the Pro offer (Free), as the thread reads it back.
export interface ChatPause {
  thread_id: string;
  kind: "search_bazaars" | "pro_offer";
  part: string;
}

// One listing the Shopper found, drawn as a card under its answer.
export interface ChatListing {
  part: string;
  price: number;
  currency: "CZK" | "EUR";
  condition: string;
  location: string | null;
  link: string;
  source: string;
}

// One Tracked Action on a wear card; every number is the server's, read from the database.
export interface ChatWearItem {
  bike_id: number;
  bike: string;
  component_type: string;
  component_desc: string;
  action_name: string;
  axis: WearAxis;
  current: number;
  interval: number;
  percentage: number;
  level: AttentionLevel;
}

// The small cards under an answer: wear bars, verified / missing, and answers to send on a click.
export type ChatCard =
  | { type: "wear"; items: ChatWearItem[] }
  | { type: "checklist"; verified: string[]; missing: string[] }
  | { type: "choices"; options: string[] };

// One conversation in the owner's list, newest question first. Title null until the router names it.
export interface ChatConversation {
  id: number;
  title: string | null;
  updated_at: string;
}

// The conversation a run is in; id null until a new conversation's first question is saved.
export interface RunConversation {
  id: number | null;
  title: string | null;
}

// One turn of a conversation as GET /ai-chat/conversations/:id/messages returns it. What the model
// did to answer is never returned: the thread is what was said, not how it was found out.
export interface ChatMessage {
  id: number;
  conversation_id: number;
  role: ChatRole;
  content: string;
  // The bike the picker had bound when the question was asked; a change between consecutive
  // turns is where the thread draws its divider. Null is all bikes.
  bike_id: number | null;
  created_at: string;
  status: ChatMessageStatus;
  // Only on a paused answer.
  pause?: ChatPause;
  // Only on the Shopper's answer.
  listings?: ChatListing[];
  // Only on an answer the agent added cards to.
  cards?: ChatCard[];
}

// The saved run timeline of one answer: the rows the live events drew, read back. Admins also
// get the router, the models, every argument, the errors and the total.
export interface ToolTrace {
  call_id: string;
  tool: string;
  args: Record<string, string | number | boolean>;
  status: "completed" | "failed";
  row_count: number;
  truncated: boolean;
  duration_ms: number | null;
  raw_args?: Record<string, unknown>;
  error?: string | null;
}

// Why an agent stopped early: out of time or out of tool rounds.
export type StopReason = "timeout" | "rounds";

export interface AgentTrace {
  run_id: string;
  parent_id: string | null;
  agent: string;
  // A Search Worker's source; null on every other agent.
  source: string | null;
  status: "completed" | "stopped" | "failed";
  reason: StopReason | null;
  duration_ms: number | null;
  model?: string;
  tools: ToolTrace[];
}

export interface TraceTotal {
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  // Null when a model has no price.
  cost_czk: number | null;
}

// The pause the answer stopped at; `answer` stays null until the owner answers.
export interface TracePause {
  kind: ChatPause["kind"];
  part: string;
  answer: ShopperAnswer | null;
}

export interface AnswerTrace {
  message_id: number;
  intent: string | null;
  agents: AgentTrace[];
  pause: TracePause | null;
  total?: TraceTotal;
}

// The owner's answer to the "search bazaars?" pause.
export type ShopperAnswer = "search" | "decline";

// What deleting a conversation, or all of them, answers with: how many messages it reached.
export interface ChatDeleted {
  count: number;
}

export type ChatErrorReason = "timeout" | "failed" | "budget";

// One NDJSON line of POST /ai-chat: the run timeline (ids build the agent → tool tree), then the
// run's end. `ping` only proves the line is alive; `retry_at` (ISO) comes with `budget` alone.
export type ChatTimelineEvent =
  | { type: "understood"; text: string }
  | { type: "agent_start"; run_id: string; parent_id: string | null; agent: string; source?: string }
  | { type: "agent_end"; run_id: string; status: "completed" | "stopped" | "failed"; reason?: StopReason; duration_ms: number }
  | { type: "tool_start"; call_id: string; run_id: string; tool: string; args: Record<string, string | number | boolean> }
  | {
      type: "tool_end";
      call_id: string;
      status: "completed" | "failed";
      row_count: number;
      truncated: boolean;
      duration_ms: number;
      error?: string;
    }
  | { type: "pause"; kind: ChatPause["kind"]; part: string }
  | { type: "pause_answer"; answer: ShopperAnswer };

export type ChatStreamEvent =
  | ChatTimelineEvent
  // Where the run is: at its start, and again once the router titles a new conversation.
  | { type: "conversation"; conversation_id: number; title: string | null }
  | { type: "ping" }
  | { type: "interrupt"; thread_id: string; value: { kind: ChatPause["kind"]; part: string; message: ChatMessage } }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; reason: ChatErrorReason; retry_at?: string };
