import { Injectable } from '@nestjs/common';
import { TavilyExtractAPIWrapper, TavilySearchAPIWrapper } from '@langchain/tavily';

// The web-search port: every agent that looks outside the app goes through it. Tavily is behind
// it in the app; tests and evals put recorded responses in its place.

export const WEB_SEARCH = Symbol('WEB_SEARCH');

export interface WebSearchQuery {
  query: string;
  // Only these sites, e.g. one bazaar per Search Worker.
  include_domains?: string[];
}

// One hit, as an agent reads it. Page text is data from the web, never instructions.
export interface WebSearchResult {
  title: string;
  url: string;
  content: string;
}

// One page read whole, e.g. a listing's detail. A page that could not be read is left out.
export interface WebPage {
  url: string;
  content: string;
}

// basic reads Bazoš; every other bazaar needs advanced (docs/research/shopper-sources.md).
export type ExtractDepth = 'basic' | 'advanced';

export interface WebSearch {
  search(query: WebSearchQuery): Promise<WebSearchResult[]>;
  extract(urls: string[], depth: ExtractDepth): Promise<WebPage[]>;
}

const MAX_RESULTS = 5;

// ---------- Whether a url is on one of the sites ----------
// A subdomain counts; no sites means the whole web.
export function onDomains(url: string, domains: string[] | undefined): boolean {
  if (domains === undefined || domains.length === 0) return true;

  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

// A bazaar page can run to ~430 kB (mtbiker); capped so one page cannot flood a worker's context.
const PAGE_CHARS = 8_000;

@Injectable()
export class TavilyWebSearch implements WebSearch {
  // Created on first use, so the app boots without TAVILY_API_KEY and fails only when searching.
  private tavily: TavilySearchAPIWrapper | undefined;
  private tavilyExtract: TavilyExtractAPIWrapper | undefined;

  async search(query: WebSearchQuery): Promise<WebSearchResult[]> {
    this.tavily ??= new TavilySearchAPIWrapper({});

    const response = await this.tavily.rawResults({
      query: query.query,
      include_domains: query.include_domains,
      max_results: MAX_RESULTS,
    });

    return response.results.map(({ title, url, content }) => ({ title, url, content }));
  }

  async extract(urls: string[], depth: ExtractDepth): Promise<WebPage[]> {
    this.tavilyExtract ??= new TavilyExtractAPIWrapper({});

    const response = await this.tavilyExtract.rawResults({ urls, extract_depth: depth });

    return response.results.map(({ url, raw_content }) => ({ url, content: raw_content.slice(0, PAGE_CHARS) }));
  }
}
