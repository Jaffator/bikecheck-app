import { z } from 'zod';
import { runAgentLoop, type AgentEntry, type StopReason } from '../../../ai-core/agent-loop';
import type { TokenUsage } from '../../../ai-core/agent-run';
import type { AgentDeps, AgentInput } from '../../orchestrator/chat.state';
import { choicesCards, type ModelCard } from '../../answer-cards';
import { marketPrompt } from './market.prompt';

// The market agent: "what does my bike cost in bazaars", "find me a Canyon Strive". It works out
// what to look for - a whole bike or a part the owner names - and hands it to the Shopper's pause.

export const marketResultSchema = z
  .object({
    answer: z
      .string()
      .describe('One sentence naming what will be searched for, or the question back when it is too vague.'),
    item: z
      .object({
        part: z.string().describe('The bike or part as it is sold: brand, model and variant, e.g. "Orbea Rallon M10".'),
        key_specs: z
          .array(z.string())
          .describe('The specs a listing has to match, each with its value, e.g. "model year: 2022", "frame size: L".'),
      })
      .nullable()
      .describe('What to look for in bazaars; null when the question does not say enough to search.'),
    cards: choicesCards,
  })
  .meta({ title: 'market_result' });

export type MarketResult = z.infer<typeof marketResultSchema>;

export interface MarketAgentResult {
  answer: string;
  result: MarketResult;
  cards: ModelCard[];
  status: 'completed' | 'stopped';
  stop_reason?: StopReason;
  usage: TokenUsage;
}

export function marketAgent(deps: AgentDeps): AgentEntry<AgentInput, MarketAgentResult> {
  return {
    invoke: async (input: AgentInput): Promise<MarketAgentResult> => {
      const result = await runAgentLoop({
        model: deps.model,
        tools: deps.tools,
        systemPrompt: marketPrompt(input.context),
        messages: input.messages,
        output: marketResultSchema,
      });
      if (result.output === undefined || result.output.answer.trim() === '') {
        throw new Error('the market model returned no result');
      }

      return {
        answer: result.output.answer.trim(),
        result: result.output,
        cards: result.output.cards ?? [],
        status: result.status,
        stop_reason: result.stop_reason,
        usage: result.usage,
      };
    },
  };
}
