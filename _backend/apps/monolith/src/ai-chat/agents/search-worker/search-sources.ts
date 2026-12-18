import type { ExtractDepth } from '../../../ai-core/web-search';

// The sources the Shopper searches, one Search Worker each, as data: adding a bazaar is adding a
// row. From docs/research/shopper-sources.md (#417), which says why each is here and how it reads.

export interface SearchSource {
  // Stable id, carried by stream steps and the trace.
  id: string;
  // The sites search is limited to and extract is allowed on; empty is the open-web worker.
  domains: string[];
  extract_depth: ExtractDepth;
  // Words that steer the query towards listings, e.g. "bazár predám" on mtbiker.
  query_hint: string;
  // What a listing's detail url looks like, so category pages and forum threads are skipped.
  listing_url: string;
  // How a deleted or expired listing shows on its page.
  dead_marker: string;
}

// The open-web worker plus at most this many fixed ones.
export const MAX_SEARCH_WORKERS = 7;

export const OPEN_WEB_SOURCE: SearchSource = {
  id: 'web',
  domains: [],
  extract_depth: 'advanced',
  query_hint: 'bazar prodám cena',
  listing_url: 'a single offer of a Czech or Slovak seller, a bazaar listing or a shop product page',
  dead_marker: 'words like "smazán", "expirovaný", "prodáno", "nabídka skončila" or "vyprodáno"',
};

export const FIXED_SOURCES: SearchSource[] = [
  {
    id: 'bazos.cz',
    domains: ['sport.bazos.cz'],
    extract_depth: 'basic',
    query_hint: '',
    listing_url: 'a /inzerat/<id>/ page',
    dead_marker: 'the "Vidělo: … Cena: …" table is missing (the page answers but the listing is gone)',
  },
  {
    id: 'bazos.sk',
    domains: ['sport.bazos.sk'],
    extract_depth: 'basic',
    query_hint: '',
    listing_url: 'a /inzerat/<id>/ page',
    dead_marker: 'the "Videlo: … Cena: …" table is missing (the page answers but the listing is gone)',
  },
  {
    id: 'cyklobazar.cz',
    domains: ['cyklobazar.cz'],
    extract_depth: 'advanced',
    query_hint: '',
    listing_url: "one listing's page, not a category or search page",
    dead_marker: '"Tento inzerát byl smazán" or "expirovaný" - the price is still shown on a dead listing',
  },
  {
    // One bazaar under two domains: the same listing ids answer on both.
    id: 'mtbiker',
    domains: ['mtbiker.sk', 'mtbiker.cz'],
    extract_depth: 'advanced',
    query_hint: 'bazár predám',
    listing_url: 'a /bazar/…/<id>/ page - never /shop/, /forum/ or a member profile',
    dead_marker: 'not known; a listing without a price or seller is not live',
  },
  {
    id: 'sbazar.cz',
    domains: ['sbazar.cz'],
    extract_depth: 'advanced',
    query_hint: '',
    listing_url: "one listing's page, not a category or search page",
    dead_marker: 'not known; the location it shows is a default, so leave location empty',
  },
  {
    // New-part prices from many Czech shops: the "fair price" anchor next to used listings.
    id: 'zbozi.cz',
    domains: ['zbozi.cz'],
    extract_depth: 'advanced',
    query_hint: '',
    listing_url: "one product's page with its shop offers, not a category page",
    dead_marker: 'no shop offers the product any more',
  },
];

// Every Search Worker of one run: the fixed sources, capped, and the open web.
export const SEARCH_SOURCES: SearchSource[] = [...FIXED_SOURCES.slice(0, MAX_SEARCH_WORKERS - 1), OPEN_WEB_SOURCE];
