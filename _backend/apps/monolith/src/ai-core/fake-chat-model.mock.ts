import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BindToolsInput,
} from '@langchain/core/language_models/chat_models';
import { AIMessage, type AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import type { Runnable } from '@langchain/core/runnables';
import type { BaseLanguageModelInput } from '@langchain/core/language_models/base';

// For tests: a chat model that answers from a script, in place of a real one via the ModelFactory.

interface FakeCallOptions extends BaseChatModelCallOptions {
  tools?: BindToolsInput[];
}

// What the model was sent in one call: the messages, the tools it may call and the tool choice.
export interface FakeCall {
  messages: BaseMessage[];
  tools: BindToolsInput[];
  toolChoice: unknown;
  signal?: AbortSignal;
}

// One reply per call in order, or a function that decides per call.
export type FakeScript = AIMessage[] | ((call: FakeCall) => Promise<AIMessage> | AIMessage);

export class FakeChatModel extends BaseChatModel<FakeCallOptions> {
  readonly calls: FakeCall[] = [];

  constructor(private readonly script: FakeScript) {
    super({});
  }

  _llmType(): string {
    return 'fake';
  }

  bindTools(
    tools: BindToolsInput[],
    kwargs?: Partial<FakeCallOptions>,
  ): Runnable<BaseLanguageModelInput, AIMessageChunk, FakeCallOptions> {
    return this.withConfig({ ...kwargs, tools });
  }

  async _generate(messages: BaseMessage[], options: this['ParsedCallOptions']): Promise<ChatResult> {
    const call: FakeCall = {
      messages,
      tools: options.tools ?? [],
      toolChoice: options.tool_choice,
      signal: options.signal,
    };
    this.calls.push(call);

    const message = Array.isArray(this.script) ? this.script[this.calls.length - 1] : await this.script(call);
    if (message === undefined) throw new Error(`FakeChatModel has no reply for call ${String(this.calls.length)}`);

    return { generations: [{ text: message.text, message }] };
  }
}

// A reply with text, billed at the given tokens.
export function saysText(
  text: string,
  tokens: { input: number; output: number } = { input: 10, output: 5 },
): AIMessage {
  return new AIMessage({
    content: text,
    usage_metadata: {
      input_tokens: tokens.input,
      output_tokens: tokens.output,
      total_tokens: tokens.input + tokens.output,
    },
  });
}

// A reply that calls one tool.
export function callsTool(name: string, id: string, args: Record<string, unknown> = {}): AIMessage {
  return new AIMessage({
    content: '',
    tool_calls: [{ name, id, args, type: 'tool_call' }],
    usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  });
}

// A reply that fills in an agent's answer schema - the tool named by the schema's title.
export function fillsAnswer(
  tool: string,
  args: Record<string, unknown>,
  tokens: { input: number; output: number } = { input: 10, output: 5 },
): AIMessage {
  return new AIMessage({
    content: '',
    tool_calls: [{ name: tool, id: `${tool}-call`, args, type: 'tool_call' }],
    usage_metadata: {
      input_tokens: tokens.input,
      output_tokens: tokens.output,
      total_tokens: tokens.input + tokens.output,
    },
  });
}
