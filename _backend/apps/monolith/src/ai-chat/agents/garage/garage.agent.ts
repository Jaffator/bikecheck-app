import { z } from 'zod';
import { runAgentLoop, type AgentEntry, type StopReason } from '../../../ai-core/agent-loop';
import type { TokenUsage } from '../../../ai-core/agent-run';
import type { AgentDeps, AgentInput } from '../../orchestrator/chat.state';
import { garageCards, type ModelCard } from '../../answer-cards';
import { garagePrompt } from './garage.prompt';

// The garage agent: questions about the owner's Bikes, Mounted Components, Services and wear,
// answered from the read-only garage tools.

export const garageResultSchema = z
  .object({
    answer: z
      .string()
      .describe('The answer for the owner, in the language of their last message, as # WRITING THE ANSWER says.'),
    cards: garageCards,
  })
  .meta({ title: 'garage_result' });

export interface GarageAgentResult {
  answer: string;
  cards: ModelCard[];
  status: 'completed' | 'stopped';
  stop_reason?: StopReason;
  usage: TokenUsage;
}

export function garageAgent(deps: AgentDeps): AgentEntry<AgentInput, GarageAgentResult> {
  return {
    invoke: async (input: AgentInput): Promise<GarageAgentResult> => {
      const result = await runAgentLoop({
        model: deps.model,
        tools: deps.tools,
        systemPrompt: garagePrompt(input.context),
        messages: input.messages,
        output: garageResultSchema,
      });
      // An answer with nothing in it is not an answer, so the turn fails instead of storing silence.
      if (result.output === undefined || result.output.answer.trim() === '') {
        throw new Error('the garage model returned no result');
      }

      return {
        answer: result.output.answer.trim(),
        cards: result.output.cards ?? [],
        status: result.status,
        stop_reason: result.stop_reason,
        usage: result.usage,
      };
    },
  };
}
