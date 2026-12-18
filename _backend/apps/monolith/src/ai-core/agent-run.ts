import type { BaseMessage } from '@langchain/core/messages';
import { AIMessage } from '@langchain/core/messages';
import type { Prisma } from '@prisma/client';
import { MODEL_PRICES_USD, usdToCzk, type AgentName } from './ai.config';
import type { StopReason } from './agent-loop';

// One agent's part in an answer, collected while the graph runs and stored as an `agent_runs` row
// with the answer. `key` links a called agent to its caller before either has a database id.
export interface AgentRunRecord extends TokenUsage {
  key: string;
  parentKey: string | null;
  agent: AgentName;
  model: string;
  // stopped: out of rounds or time, and answered from what it had read; failed: a Search Worker
  // whose source broke, skipped so the others still answer.
  status: 'completed' | 'stopped' | 'failed';
  // Set when stopped.
  stop_reason?: StopReason;
  // A Search Worker's source; absent on every other agent.
  source?: string;
  input_summary: string;
  output_summary: string;
  duration_ms: number;
  calls: ToolCallRecord[];
}

// What is kept about one tool call: what the model asked for and what it cost. Never the tool
// response payload - it is reproducible from the arguments and it is the large part.
export interface ToolCallRecord {
  tool_name: string;
  arguments: Prisma.InputJsonValue;
  row_count: number;
  truncated: boolean;
  duration_ms: number;
  status: 'completed' | 'failed';
  // Why a failed call failed, for admins.
  error?: string;
}

export interface TokenUsage {
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
}

const SUMMARY_CHARS = 200;

// The tokens the model replies among `messages` were billed for.
export function tokenUsage(messages: BaseMessage[]): TokenUsage {
  const usage: TokenUsage = { input_tokens: 0, cached_tokens: 0, output_tokens: 0 };

  for (const message of messages) {
    if (!AIMessage.isInstance(message) || message.usage_metadata === undefined) continue;

    usage.input_tokens += message.usage_metadata.input_tokens;
    usage.cached_tokens += message.usage_metadata.input_token_details?.cache_read ?? 0;
    usage.output_tokens += message.usage_metadata.output_tokens;
  }

  return usage;
}

// A short, single-line summary for the trace.
export function summary(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();

  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line;
}

// Approximate CZK for tokens of one model, priced now. Null for a model with no price in the config.
export function costCzk(model: string, usage: TokenUsage): number | null {
  const price = MODEL_PRICES_USD[model];
  if (price === undefined) return null;

  // Cached input tokens are part of the input count, billed at the cached rate.
  const usd =
    ((usage.input_tokens - usage.cached_tokens) * price.input +
      usage.cached_tokens * price.cachedInput +
      usage.output_tokens * price.output) /
    1_000_000;

  return usd * usdToCzk();
}
