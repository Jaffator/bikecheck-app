import { HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { z } from 'zod';
import { runAgentLoop, type AgentEntry } from '../../../ai-core/agent-loop';
import type { TokenUsage, ToolCallRecord } from '../../../ai-core/agent-run';
import { onDomains, type WebSearch } from '../../../ai-core/web-search';
import type { EmitChatEvent } from '../../ai-chat.types';
import { langChainTool } from '../../tools/langchain-tool';
import { listingTools } from '../../tools/listing.tools';
import type { SearchSource } from './search-sources';
import { searchWorkerPrompt } from './search-worker.prompt';

// The Search Worker: one part - or a whole bike - on one source, up to seven of them in parallel under the Shopper.
// It sees no user data and has no garage tools; what it returns is validated, not prose.

const listingSchema = z.object({
  part: z.string().describe('The item as the listing names it.'),
  price: z.number().describe('The asking price as a number, e.g. 8500.'),
  currency: z.enum(['CZK', 'EUR']),
  condition: z.string().describe('As the listing says: "new", "used, one season"; "unknown" when it says nothing.'),
  location: z.string().nullable().describe('As the listing gives it; null when it does not.'),
  link: z.string().describe("The listing's url, one you opened with extract."),
});

export const searchWorkerResultSchema = z
  .object({ listings: z.array(listingSchema).describe('Live listings that fit, best first. Empty when none.') })
  .meta({ title: 'search_worker_result' });

// One listing as the Shopper gets it: what the worker found, and which source it came from.
export type Listing = z.infer<typeof listingSchema> & { source: string };

// The part to look for: its name and the specs a listing has to match.
export interface ShoppedPart {
  part: string;
  key_specs: string[];
}

export interface SearchWorkerDeps {
  model: BaseChatModel;
  webSearch: WebSearch;
  emit: EmitChatEvent;
}

export interface SearchWorkerInput {
  source: SearchSource;
  part: ShoppedPart;
}

export interface SearchWorkerResult {
  listings: Listing[];
  status: 'completed' | 'stopped';
  usage: TokenUsage;
  calls: ToolCallRecord[];
}

export function searchWorker(deps: SearchWorkerDeps): AgentEntry<SearchWorkerInput, SearchWorkerResult> {
  return {
    invoke: async ({ source, part }: SearchWorkerInput): Promise<SearchWorkerResult> => {
      const calls: ToolCallRecord[] = [];
      const read = new Set<string>();
      const tools = listingTools(deps.webSearch, source, read);
      const onCall = (record: ToolCallRecord): void => {
        calls.push(record);
      };

      const result = await runAgentLoop({
        model: deps.model,
        tools: [langChainTool('search', tools.search, onCall), langChainTool('extract', tools.extract, onCall)],
        systemPrompt: searchWorkerPrompt(source),
        messages: [
          new HumanMessage(`Part: ${part.part}\nSpecs it must match: ${part.key_specs.join('; ') || 'none given'}`),
        ],
        onRound: (tool) =>
          deps.emit({ type: 'step', agent: 'search_worker', tool, source: source.id, part: part.part }),
        output: searchWorkerResultSchema,
      });
      if (result.output === undefined) throw new Error(`the search worker for ${source.id} returned no result`);

      // A link that was never opened, or is off the source, is the model's word only: dropped.
      const listings = result.output.listings
        .filter((listing) => read.has(listing.link) && onDomains(listing.link, source.domains))
        .map((listing) => ({ ...listing, source: source.id }));

      return { listings, status: result.status, usage: result.usage, calls };
    },
  };
}
