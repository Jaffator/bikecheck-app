import type { ManualBrand } from '../../../src/ai-core/manual-search';

// The Manuals eval questions (#423). Drafted from the converted text, reviewed by the owner.
// `expected` is the Manual (file name without .pdf) and the pages that answer; null when no
// Manual does, and the right answer says so.

export type ManualsCategory =
  | 'year-specific' // the year decides the answer
  | 'year-trap' // a near Manual of another year holds a different figure
  | 'table' // the answer is a cell of a table
  | 'other-language' // asked in Czech
  | 'short-query' // a few words, no sentence
  | 'any-year' // a Manual with no year must still be found
  | 'year-ambiguous' // the year is not given, the answer differs by year
  | 'unanswerable'; // no Manual holds it

export interface ManualsItem {
  id: string;
  category: ManualsCategory;
  question: string;
  // What the agent would pass; a year left out is a year the question does not name.
  brand?: ManualBrand;
  year?: number;
  expected: { source: string; pages: number[] } | null;
  // The reference answer the judge compares with.
  answer: string;
}

export const MANUALS_ITEMS: ManualsItem[] = [
  {
    id: 'M1',
    category: 'table',
    question: 'How much damper oil goes into a 2026 RockShox Reba Gold?',
    brand: 'RockShox',
    year: 2026,
    expected: { source: 'Service Manual - 2026+ Reba Gen B', pages: [19] },
    answer: '155 mL of Maxima PLUSH 7wt Suspension Oil (Isolator damper).',
  },
  {
    id: 'M2',
    category: 'other-language',
    question: 'Jakým momentem se utahuje top cap vzduchové pružiny na Rebě 2026?',
    brand: 'RockShox',
    year: 2026,
    expected: { source: 'Service Manual - 2026+ Reba Gen B', pages: [19] },
    answer: '28 N·m, with the RockShox Top Cap/Cassette Tool.',
  },
];
