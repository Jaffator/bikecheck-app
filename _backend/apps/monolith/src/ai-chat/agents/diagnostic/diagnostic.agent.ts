import { z } from 'zod';
import { runAgentLoop, type AgentEntry, type StopReason } from '../../../ai-core/agent-loop';
import type { TokenUsage } from '../../../ai-core/agent-run';
import type { AgentDeps, AgentInput } from '../../orchestrator/chat.state';
import { choicesCards, type ModelCard } from '../../answer-cards';
import { diagnosticPrompt } from './diagnostic.prompt';

// The Diagnostic agent: a symptom to its likely cause on this Bike. Asks back when ambiguous, and
// names a needed part so the orchestrator can hand it on to the compatibility agent.

export const diagnosticResultSchema = z
  .object({
    answer: z
      .string()
      .describe(
        'The answer for the owner, in the language of their last message, as # WRITING THE ANSWER says. ' +
          'When asking back, the question itself.',
      ),
    needs_follow_up: z
      .boolean()
      .describe('true when the answer is a question back to the owner instead of a diagnosis.'),
    likely_cause: z
      .string()
      .describe(
        'The likely cause in a few English words, e.g. "worn chain, 132% of its interval". Empty when asking back.',
      ),
    confidence: z
      .enum(['high', 'medium', 'low'])
      .describe('high: the data points to one cause; medium: the likeliest of a few; low: a guess, or asking back.'),
    part: z
      .string()
      .nullable()
      .describe(
        'The part to replace, in English with the specs read from the garage, e.g. "chain, 11-speed, Shimano HG". ' +
          'null when nothing needs buying (an adjustment, tightening, cleaning) or when asking back.',
      ),
    cards: choicesCards,
  })
  .meta({ title: 'diagnostic_result' });

export type DiagnosticResult = z.infer<typeof diagnosticResultSchema>;

export interface DiagnosticAgentResult {
  answer: string;
  result: DiagnosticResult;
  cards: ModelCard[];
  status: 'completed' | 'stopped';
  stop_reason?: StopReason;
  usage: TokenUsage;
}

export function diagnosticAgent(deps: AgentDeps): AgentEntry<AgentInput, DiagnosticAgentResult> {
  return {
    invoke: async (input: AgentInput): Promise<DiagnosticAgentResult> => {
      const result = await runAgentLoop({
        model: deps.model,
        tools: deps.tools,
        systemPrompt: diagnosticPrompt(input.context),
        messages: input.messages,
        output: diagnosticResultSchema,
      });
      // An answer with nothing in it is not an answer, so the turn fails instead of storing silence.
      if (result.output === undefined || result.output.answer.trim() === '') {
        throw new Error('the diagnostic model returned no result');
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
