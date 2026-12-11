import { createAgent, toolStrategy } from 'langchain';
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { z } from 'zod';
import { tokenUsage, type TokenUsage } from './agent-run';

// The tool loop every agent runs: the model calls tools until it answers, within a cap on rounds
// and a clock. Written once here; an agent brings its prompt, tools and, optionally, an answer schema.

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

// With an answer schema: nothing read now is confirmed, so a fit claim must say so.
const LAST_WORD_STRUCTURED = `${LAST_WORD} Mark anything you could not confirm as uncertain.`;

// The common entry of every agent: what its graph node calls, and what a per-agent eval calls.
export interface AgentEntry<Input, Output> {
  invoke(input: Input): Promise<Output>;
}

export interface AgentLoopInput<Output> {
  model: BaseChatModel;
  tools: StructuredToolInterface[];
  systemPrompt: string;
  messages: BaseMessage[];
  // Once per tool round, with the tool the round starts with - the agent's progress line.
  onRound: (tool: string) => void;
  // When given, the agent ends by filling this in instead of writing free text.
  output?: z.ZodType<Output>;
}

export interface AgentLoopResult<Output> {
  // The last reply's text; empty when the agent answered with `output`.
  text: string;
  output: Output | undefined;
  status: 'completed' | 'stopped';
  usage: TokenUsage;
}

// ---------- One question through an agent's tool loop ----------
// Streamed so that each tool round reports progress, and so that a loop cut short by the cap or
// the clock still has everything it read for the last word.
export async function runAgentLoop<Output>(input: AgentLoopInput<Output>): Promise<AgentLoopResult<Output>> {
  // The answer schema as one more tool, whose call ends the loop.
  const answerTool = input.output === undefined ? undefined : toolStrategy(input.output)[0];
  const agent = createAgent({
    model: input.model,
    tools: input.tools,
    systemPrompt: input.systemPrompt,
    ...(answerTool === undefined ? {} : { responseFormat: [answerTool] }),
  });

  let read: BaseMessage[] = input.messages;
  let output: Output | undefined;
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
      output = (state as { structuredResponse?: Output }).structuredResponse ?? output;

      // One progress line per round, naming the tool the round starts with.
      const tool = requestedTool(read.at(-1));
      if (tool !== undefined && tool !== answerTool?.name) input.onRound(tool);
    }
  } catch (error) {
    const outOfRounds = error instanceof Error && error.name === 'GraphRecursionError';
    if (!timedOut && !outOfRounds) throw error;

    // The rounds are already paid for, so the model answers from them with its tools switched
    // off - or, with an answer schema, with the answer tool as the one it must call.
    const finished = withoutUnansweredCall(read);
    const lastWord = await input.model
      .bindTools?.(answerTool === undefined ? input.tools : [...input.tools, answerTool.tool], {
        tool_choice: answerTool === undefined ? 'none' : answerTool.name,
      })
      .invoke(
        [
          new SystemMessage(input.systemPrompt),
          ...finished,
          new HumanMessage(answerTool === undefined ? LAST_WORD : LAST_WORD_STRUCTURED),
        ],
        {
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    if (lastWord === undefined) throw new Error('the model cannot bind tools');

    const filled = lastWord.tool_calls?.find((call) => call.name === answerTool?.name);
    const added = [...finished.slice(input.messages.length), lastWord];

    return {
      text: answerTool === undefined ? answered(lastWord) : '',
      output: filled === undefined ? undefined : (answerTool?.parse(filled.args) as Output),
      status: 'stopped',
      usage: tokenUsage(added),
    };
  } finally {
    clearTimeout(timer);
  }

  const added = read.slice(input.messages.length);

  return {
    text: answerTool === undefined ? answered(read.at(-1)) : '',
    output,
    status: 'completed',
    usage: tokenUsage(added),
  };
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
