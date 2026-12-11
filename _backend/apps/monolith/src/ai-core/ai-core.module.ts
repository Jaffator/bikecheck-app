import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { CHECKPOINTER, checkpointerProvider } from './checkpointer';
import { ModelFactory } from './model-factory';
import { TavilyWebSearch, WEB_SEARCH } from './web-search';

// Shared AI infrastructure: the model factory, the checkpointer and the web-search port, written
// once for every graph.
@Module({
  providers: [ModelFactory, checkpointerProvider, { provide: WEB_SEARCH, useClass: TavilyWebSearch }],
  exports: [ModelFactory, CHECKPOINTER, WEB_SEARCH],
})
export class AiCoreModule implements OnModuleDestroy {
  constructor(@Inject(CHECKPOINTER) private readonly checkpointer: BaseCheckpointSaver) {}

  // PostgresSaver holds its own pool; closed with the app so tests and shutdown do not hang.
  async onModuleDestroy(): Promise<void> {
    if (this.checkpointer instanceof PostgresSaver) await this.checkpointer.end();
  }
}
