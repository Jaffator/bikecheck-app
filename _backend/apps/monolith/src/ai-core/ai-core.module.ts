import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { CHECKPOINTER, checkpointerProvider } from './checkpointer';
import { ModelFactory } from './model-factory';
import { MANUAL_SEARCH, PgManualSearch } from './manual-search';
import { TavilyWebSearch, WEB_SEARCH } from './web-search';
import { shutdownTracing } from './tracing';

// Shared AI infrastructure: the model factory, the checkpointer, the web-search and Manuals ports,
// written once for every graph.
@Module({
  providers: [
    ModelFactory,
    checkpointerProvider,
    { provide: WEB_SEARCH, useClass: TavilyWebSearch },
    { provide: MANUAL_SEARCH, useClass: PgManualSearch },
  ],
  exports: [ModelFactory, CHECKPOINTER, WEB_SEARCH, MANUAL_SEARCH],
})
export class AiCoreModule implements OnModuleDestroy {
  constructor(@Inject(CHECKPOINTER) private readonly checkpointer: BaseCheckpointSaver) {}

  // PostgresSaver holds its own pool; closed with the app so tests and shutdown do not hang.
  // Buffered Langfuse spans are flushed on the way out.
  async onModuleDestroy(): Promise<void> {
    if (this.checkpointer instanceof PostgresSaver) await this.checkpointer.end();
    await shutdownTracing();
  }
}
