import { Injectable } from '@nestjs/common';
import { TavilySearchAPIWrapper } from '@langchain/tavily';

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

export interface WebSearch {
  search(query: WebSearchQuery): Promise<WebSearchResult[]>;
}

const MAX_RESULTS = 5;

@Injectable()
export class TavilyWebSearch implements WebSearch {
  // Created on first use, so the app boots without TAVILY_API_KEY and fails only when searching.
  private tavily: TavilySearchAPIWrapper | undefined;

  async search(query: WebSearchQuery): Promise<WebSearchResult[]> {
    this.tavily ??= new TavilySearchAPIWrapper({});

    const response = await this.tavily.rawResults({
      query: query.query,
      include_domains: query.include_domains,
      max_results: MAX_RESULTS,
    });

    return response.results.map(({ title, url, content }) => ({ title, url, content }));
  }
}
