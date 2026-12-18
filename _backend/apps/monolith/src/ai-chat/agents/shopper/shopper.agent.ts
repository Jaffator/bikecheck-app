import { randomUUID } from 'node:crypto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AgentEntry } from '../../../ai-core/agent-loop';
import { summary, tokenUsage, type AgentRunRecord, type TokenUsage } from '../../../ai-core/agent-run';
import type { WebSearch } from '../../../ai-core/web-search';
import type { EmitTimelineEvent } from '../../ai-chat.types';
import type { TurnContext } from '../../orchestrator/chat.state';
import { SEARCH_SOURCES } from '../search-worker/search-sources';
import { searchWorker, type Listing, type ShoppedPart } from '../search-worker/search-worker.agent';
import { shopperPrompt } from './shopper.prompt';

// The Shopper: one Search Worker per source, all in parallel, then one model call that merges
// what they found into the owner's answer with the price range. A failing source is skipped.

export interface ShopperDeps {
  model: BaseChatModel;
  // A model per worker: they run side by side.
  workerModel: () => BaseChatModel;
  webSearch: WebSearch;
  emit: EmitTimelineEvent;
  // The Shopper's run on the timeline, which its workers sit under.
  runId: string;
}

export interface ShopperInput {
  context: TurnContext;
  part: ShoppedPart;
}

// One worker's part in the trace, which the Shopper's node files under the Shopper's run.
export type WorkerRun = Pick<
  AgentRunRecord,
  'key' | 'status' | 'stop_reason' | 'output_summary' | 'duration_ms' | 'calls' | keyof TokenUsage
> & { source: string };

export interface ShopperResult {
  answer: string;
  status: 'completed';
  usage: TokenUsage;
  workers: WorkerRun[];
  // Cheapest first, one per link; saved with the answer and drawn as cards.
  listings: Listing[];
}

interface PriceRange {
  min: number;
  max: number;
  listings: number;
}

const NO_TOKENS: TokenUsage = { input_tokens: 0, cached_tokens: 0, output_tokens: 0 };

export function shopperAgent(deps: ShopperDeps): AgentEntry<ShopperInput, ShopperResult> {
  return {
    invoke: async ({ context, part }: ShopperInput): Promise<ShopperResult> => {
      const searched = await Promise.all(
        SEARCH_SOURCES.map(async (source): Promise<{ run: WorkerRun; listings: Listing[] }> => {
          const key = randomUUID();
          const started = performance.now();
          const duration = (): number => Math.round(performance.now() - started);
          deps.emit({
            type: 'agent_start',
            run_id: key,
            parent_id: deps.runId,
            agent: 'search_worker',
            source: source.id,
          });
          try {
            const found = await searchWorker({
              model: deps.workerModel(),
              webSearch: deps.webSearch,
              emit: deps.emit,
              runId: key,
            }).invoke({ source, part });

            const run: WorkerRun = {
              key,
              source: source.id,
              status: found.status,
              ...(found.stop_reason === undefined ? {} : { stop_reason: found.stop_reason }),
              output_summary: `${String(found.listings.length)} listings`,
              ...found.usage,
              duration_ms: duration(),
              calls: found.calls,
            };
            deps.emit({
              type: 'agent_end',
              run_id: key,
              status: found.status,
              ...(found.stop_reason === undefined ? {} : { reason: found.stop_reason }),
              duration_ms: run.duration_ms,
            });
            return { run, listings: found.listings };
          } catch (error) {
            // One broken source is reported and skipped; its tokens are lost with its loop.
            const reason = error instanceof Error ? error.message : String(error);
            const run: WorkerRun = {
              key,
              source: source.id,
              status: 'failed',
              output_summary: summary(reason),
              ...NO_TOKENS,
              duration_ms: duration(),
              calls: [],
            };
            deps.emit({ type: 'agent_end', run_id: key, status: 'failed', duration_ms: run.duration_ms });
            return { run, listings: [] };
          }
        }),
      );

      // The open web finds the fixed sources' listings too: one entry per link.
      const byLink = new Map<string, Listing>();
      for (const listing of searched.flatMap((worker) => worker.listings)) {
        if (!byLink.has(listing.link)) byLink.set(listing.link, listing);
      }
      const listings = [...byLink.values()].sort((a, b) => a.price - b.price);

      // Computed here rather than by the model: a range is arithmetic, and it must not drift.
      const priceRange: Record<string, PriceRange> = {};
      for (const { currency, price } of listings) {
        const range = priceRange[currency];
        priceRange[currency] =
          range === undefined
            ? { min: price, max: price, listings: 1 }
            : { min: Math.min(range.min, price), max: Math.max(range.max, price), listings: range.listings + 1 };
      }

      const failed = searched.filter((worker) => worker.run.status === 'failed').map((worker) => worker.run.source);
      const reply = await deps.model.invoke([
        new SystemMessage(shopperPrompt(context)),
        new HumanMessage(
          JSON.stringify({
            part: part.part,
            listings,
            price_range: priceRange,
            searched_sources: SEARCH_SOURCES.map((source) => source.id),
            failed_sources: failed,
          }),
        ),
      ]);
      const answer = reply.text.trim();
      if (answer === '') throw new Error('the shopper model returned no text');

      return {
        answer,
        status: 'completed',
        usage: tokenUsage([reply]),
        workers: searched.map((worker) => worker.run),
        listings,
      };
    },
  };
}
