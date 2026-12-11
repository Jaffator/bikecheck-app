import { createAgent } from 'langchain';
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { tokenUsage, type TokenUsage } from '../../../ai-core/agent-run';
import type { EmitChatEvent } from '../../ai-chat.types';
import type { TurnContext } from '../../orchestrator/chat.state';
import { garagePrompt } from './garage.prompt';

// The garage agent: questions about the owner's Bikes, Mounted Components, Services and wear,
// answered from the read-only garage tools.

// Ten tool rounds to an answer, and one minute for the whole loop. Both are stopping rules
// rather than errors - on either, the model gets one last turn with the tools switched off.
const MAX_TOOL_ROUNDS = 10;
const TIMEOUT_MS = 60_000;

// A round is two graph steps: the model asking, then the tools answering.
const RECURSION_LIMIT = MAX_TOOL_ROUNDS * 2;

// What the model is told when it has run out of rounds or time.
const LAST_WORD =
  'You have no tools left for this question. Answer now from what you have already read, and ' +
  'say in the same sentence what the answer is missing.';

export interface GarageAgentInput {
  model: BaseChatModel;
  tools: StructuredToolInterface[];
  context: TurnContext;
  messages: BaseMessage[];
  emit: EmitChatEvent;
}

export interface GarageAgentResult {
  answer: string;
  status: 'completed' | 'stopped';
  usage: TokenUsage;
}

// ---------- One question through the garage agent ----------
// Streamed so that each tool round shows a progress line, and so that a loop cut short by the
// cap or the clock still has everything it read for the last word.
export async function runGarageAgent(input: GarageAgentInput): Promise<GarageAgentResult> {
  const system = garagePrompt(input.context);
  const agent = createAgent({ model: input.model, tools: input.tools, systemPrompt: system });

  let read: BaseMessage[] = input.messages;
  let timedOut = false;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);

  try {
    const stream = await agent.stream(
      { messages: input.messages },
      { streamMode: 'values', recursionLimit: RECURSION_LIMIT, signal: controller.signal },
    );

    for await (const state of stream) {
      read = state.messages;

      // One progress line per round, naming the tool the round starts with.
      const tool = requestedTool(read.at(-1));
      if (tool !== undefined) input.emit({ type: 'step', agent: 'garage', tool });
    }
  } catch (error) {
    const outOfRounds = error instanceof Error && error.name === 'GraphRecursionError';
    if (!timedOut && !outOfRounds) throw error;

    // The rounds are already paid for, so the model answers from them with its tools switched off.
    const finished = withoutUnansweredCall(read);
    const lastWord = await input.model
      .bindTools?.(input.tools, { tool_choice: 'none' })
      .invoke([new SystemMessage(system), ...finished, new HumanMessage(LAST_WORD)], {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    if (lastWord === undefined) throw new Error('the garage model cannot bind tools');

    const added = [...finished.slice(input.messages.length), lastWord];

    return { answer: answered(lastWord), status: 'stopped', usage: tokenUsage(added) };
  } finally {
    clearTimeout(timer);
  }

  const added = read.slice(input.messages.length);

  return { answer: answered(read.at(-1)), status: 'completed', usage: tokenUsage(added) };
}

// The first tool a model reply asks for, if it asks for any.
function requestedTool(message: BaseMessage | undefined): string | undefined {
  return AIMessage.isInstance(message) ? message.tool_calls?.[0]?.name : undefined;
}

// A loop cut off mid-round leaves a tool request nobody answered; the provider refuses that, so
// it is dropped and the last word is asked from the finished rounds only.
function withoutUnansweredCall(messages: BaseMessage[]): BaseMessage[] {
  return requestedTool(messages.at(-1)) === undefined ? messages : messages.slice(0, -1);
}

// An answer with nothing in it is not an answer, so the turn fails instead of storing silence.
function answered(message: BaseMessage | undefined): string {
  const answer = message === undefined ? '' : message.text.trim();
  if (answer === '') throw new Error('the model returned no text');

  return answer;
}
