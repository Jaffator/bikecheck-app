import { runAgentLoop, type AgentEntry } from '../../../ai-core/agent-loop';
import type { TokenUsage } from '../../../ai-core/agent-run';
import type { AgentDeps, AgentInput } from '../../orchestrator/chat.state';
import { garagePrompt } from './garage.prompt';

// The garage agent: questions about the owner's Bikes, Mounted Components, Services and wear,
// answered from the read-only garage tools.

export interface GarageAgentResult {
  answer: string;
  status: 'completed' | 'stopped';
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
        onRound: (tool) => deps.emit({ type: 'step', agent: 'garage', tool }),
      });

      return { answer: result.text, status: result.status, usage: result.usage };
    },
  };
}
