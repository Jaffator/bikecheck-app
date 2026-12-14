// Backend ai-chat response types. The streamed route is written by hand: `gen:api` reads
// OpenAPI, which cannot describe a body delivered one line at a time.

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

// One turn of the thread as GET /ai-chat/thread returns it. What the model did to answer is
// never returned: the thread is what was said, not how it was found out.
export interface ChatMessage {
  id: number;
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
}

// "How I got there": the agents behind one answer, in the order they ran, routing left out.
export interface AgentTrace {
  agent: string;
  // A Search Worker's source; null on every other agent.
  source: string | null;
  status: "completed" | "stopped" | "failed";
  summary: string | null;
}

export interface AnswerTrace {
  message_id: number;
  agents: AgentTrace[];
}

// What an answer cost, admins only: tokens and approximate CZK, per agent and model.
export interface AgentCost {
  agent: string;
  model: string;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  // Null when the model has no price.
  cost_czk: number | null;
}

export interface AnswerCost {
  message_id: number;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  cost_czk: number | null;
  agents: AgentCost[];
}

// The owner's answer to the "search bazaars?" pause.
export type ShopperAnswer = "search" | "decline";

// What deleting the thread answers with: how many messages it reached. The count is the
// server's, never the length of the thread the page happened to be showing.
export interface ChatThreadDeleted {
  count: number;
}

export type ChatErrorReason = "timeout" | "failed" | "budget";

// One line of the NDJSON body POST /ai-chat holds the connection open for. The run timeline
// comes first (`understood`, `agent_*`, `tool_*`, `pause*`; ids build the agent → tool tree), then
// the run's end. A `ping` carries nothing and is only proof the line is still alive. `retry_at`
// comes with `budget` alone: the moment the token window frees up, ISO. `interrupt` is the run
// pausing for the owner, with the answer already saved.
export type ChatTimelineEvent =
  | { type: "understood"; text: string }
  | { type: "agent_start"; run_id: string; parent_id: string | null; agent: string; source?: string }
  | { type: "agent_end"; run_id: string; status: "completed" | "stopped" | "failed"; reason?: "timeout" | "rounds"; duration_ms: number }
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
  | { type: "ping" }
  | { type: "interrupt"; thread_id: string; value: { kind: ChatPause["kind"]; part: string; message: ChatMessage } }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; reason: ChatErrorReason; retry_at?: string };
