import { onDomains, type WebPage, type WebSearch, type WebSearchQuery, type WebSearchResult } from './web-search';

// For tests and evals: the web-search port answered from recorded responses, so a run is stable
// and spends no Tavily credits.

// One recorded response, replayed for a query that contains every word of `match`.
export interface RecordedSearch {
  match: string[];
  results: WebSearchResult[];
}

export class RecordedWebSearch implements WebSearch {
  // Every query asked and every page read, in order, for a test to read back.
  readonly queries: WebSearchQuery[] = [];
  readonly extracted: string[] = [];

  constructor(
    private readonly recordings: RecordedSearch[],
    private readonly pages: WebPage[] = [],
  ) {}

  // A model words its queries its own way, so a recording is matched by words, not by the
  // exact query; a query nothing was recorded for finds nothing, like a search that misses.
  // `include_domains` keeps only hits on those sites, as Tavily does.
  search(query: WebSearchQuery): Promise<WebSearchResult[]> {
    this.queries.push(query);
    const asked = query.query.toLowerCase();

    for (const { match, results } of this.recordings) {
      if (!match.every((word) => asked.includes(word.toLowerCase()))) continue;

      const onSites = results.filter((result) => onDomains(result.url, query.include_domains));
      if (onSites.length > 0) return Promise.resolve(onSites);
    }

    return Promise.resolve([]);
  }

  // A page nothing was recorded for could not be read, and is left out like a failed extract.
  extract(urls: string[]): Promise<WebPage[]> {
    this.extracted.push(...urls);

    return Promise.resolve(this.pages.filter((page) => urls.includes(page.url)));
  }
}
