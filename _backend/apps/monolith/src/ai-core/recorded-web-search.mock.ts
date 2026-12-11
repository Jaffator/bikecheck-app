import type { WebSearch, WebSearchQuery, WebSearchResult } from './web-search';

// For tests and evals: the web-search port answered from recorded responses, so a run is stable
// and spends no Tavily credits.

// One recorded response, replayed for a query that contains every word of `match`.
export interface RecordedSearch {
  match: string[];
  results: WebSearchResult[];
}

export class RecordedWebSearch implements WebSearch {
  // Every query asked, in order, for a test to read back.
  readonly queries: WebSearchQuery[] = [];

  constructor(private readonly recordings: RecordedSearch[]) {}

  // A model words its queries its own way, so a recording is matched by words, not by the
  // exact query; a query nothing was recorded for finds nothing, like a search that misses.
  search(query: WebSearchQuery): Promise<WebSearchResult[]> {
    this.queries.push(query);
    const asked = query.query.toLowerCase();
    const recording = this.recordings.find(({ match }) => match.every((word) => asked.includes(word.toLowerCase())));

    return Promise.resolve(recording?.results ?? []);
  }
}
