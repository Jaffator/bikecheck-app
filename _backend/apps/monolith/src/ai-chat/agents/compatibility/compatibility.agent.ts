import { z } from 'zod';
import { runAgentLoop, type AgentEntry, type StopReason } from '../../../ai-core/agent-loop';
import type { TokenUsage } from '../../../ai-core/agent-run';
import type { AgentDeps, AgentInput } from '../../orchestrator/chat.state';
import { compatibilityCards, type ModelCard } from '../../answer-cards';
import { compatibilityPrompt } from './compatibility.prompt';

// The Compatibility & upgrades agent: "what fits my Bike" and "I want an upgrade", answered with
// parts that fit, from the Bike's Mounted Components and the web. It ends with a structured result
// the orchestrator can hand on (to the Shopper, later), and the prose answer for the owner.

const compatiblePart = z.object({
  part: z
    .string()
    .describe(
      'The part as it is sold: brand, model and variant, e.g. "RockShox Lyrik Ultimate 29 160 mm 44 mm offset".',
    ),
  key_specs: z
    .array(z.string())
    .describe('The specs that decide the fit, each with its value, e.g. "axle: 15x110 Boost".'),
  confidence: z
    .enum(['fits', 'likely', 'uncertain'])
    .describe(
      'fits: every standard checked against a source; likely: one minor spec unconfirmed; uncertain: a deciding spec unknown.',
    ),
});

export const compatibilityResultSchema = z
  .object({
    answer: z
      .string()
      .describe('The answer for the owner, in the language of their last message, as # WRITING THE ANSWER says.'),
    standards_checked: z
      .array(z.string())
      .describe(
        'Every standard checked, with the Bike\'s value, e.g. "wheel size: 29\\"", "brake mount: post mount 180 mm".',
      ),
    parts: z.array(compatiblePart).describe('The parts suggested, best first. Empty when none can be named.'),
    wants_part: z
      .boolean()
      .describe(
        'True when the user wants to get a part: asks what to buy, for suggestions or where to get one. False when they only ask whether a part they named fits.',
      ),
    cards: compatibilityCards,
  })
  .meta({ title: 'compatibility_result' });

export type CompatibilityResult = z.infer<typeof compatibilityResultSchema>;

export interface CompatibilityAgentResult {
  answer: string;
  result: CompatibilityResult;
  cards: ModelCard[];
  status: 'completed' | 'stopped';
  stop_reason?: StopReason;
  usage: TokenUsage;
}

export function compatibilityAgent(deps: AgentDeps): AgentEntry<AgentInput, CompatibilityAgentResult> {
  return {
    invoke: async (input: AgentInput): Promise<CompatibilityAgentResult> => {
      const result = await runAgentLoop({
        model: deps.model,
        tools: deps.tools,
        systemPrompt: compatibilityPrompt(input.context, input.handoff),
        messages: input.messages,
        output: compatibilityResultSchema,
      });
      // An answer with nothing in it is not an answer, so the turn fails instead of storing silence.
      if (result.output === undefined || result.output.answer.trim() === '') {
        throw new Error('the compatibility model returned no result');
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
