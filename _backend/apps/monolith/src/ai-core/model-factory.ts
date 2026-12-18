import { Injectable } from '@nestjs/common';
import { ChatOpenAI } from '@langchain/openai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AGENT_MODELS, type AgentName } from './ai.config';

// The only place a model is created. Tests replace this provider to hand each agent a fake model.
@Injectable()
export class ModelFactory {
  model(agent: AgentName): BaseChatModel {
    // Responses API: reasoning models refuse function tools on Chat Completions.
    return new ChatOpenAI({ model: AGENT_MODELS[agent], useResponsesApi: true });
  }
}
