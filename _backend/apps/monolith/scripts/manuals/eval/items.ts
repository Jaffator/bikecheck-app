import type { ManualBrand } from '../../../src/ai-core/manual-search';

// The Manuals eval questions (#423). Drafted from the converted text, reviewed by the owner.
// `expected` lists every Manual (file name without .pdf) and page that answers - the same table
// often sits in two Manuals; null when no Manual does, and the right answer says so.

export type ManualsCategory =
  | 'year-specific' // the year decides which Manual answers
  | 'year-trap' // a near Manual (another year or model) holds a different figure
  | 'table' // the answer is a cell of a table
  | 'other-language' // asked in Czech
  | 'short-query' // a few words, no sentence
  | 'any-year' // a Manual with no year must still be found
  | 'year-ambiguous' // the year is not given
  | 'ask-model' // the model is not given and the Manuals differ by model: ask, do not answer
  | 'unanswerable'; // no Manual holds it

export interface ManualsLocation {
  source: string;
  pages: number[];
}

export interface ManualsItem {
  id: string;
  category: ManualsCategory;
  question: string;
  // What the agent would pass; a year left out is a year the question does not name.
  brand?: ManualBrand;
  year?: number;
  expected: ManualsLocation[] | null;
  // The reference answer the judge compares with.
  answer: string;
}

export const MANUALS_ITEMS: ManualsItem[] = [
  // ---------- RockShox ----------
  {
    id: 'M1',
    category: 'table',
    question: 'How much damper oil goes into a 2026 RockShox Reba Gold?',
    brand: 'RockShox',
    year: 2026,
    expected: [{ source: 'Service Manual - 2026+ Reba Gen B', pages: [19] }],
    answer: '155 mL of Maxima PLUSH 7wt Suspension Oil (Isolator damper).',
  },
  {
    id: 'M2',
    category: 'other-language',
    question: 'Jakým momentem se utahuje top cap vzduchové pružiny na Rebě 2026?',
    brand: 'RockShox',
    year: 2026,
    expected: [{ source: 'Service Manual - 2026+ Reba Gen B', pages: [19] }],
    answer: '28 N·m, with the RockShox Top Cap/Cassette Tool.',
  },

  // ---------- DVO ----------
  {
    id: 'M3',
    category: 'table',
    question: 'What air pressure should an 80 kg rider start with in a 2016 DVO Diamond?',
    brand: 'DVO',
    year: 2016,
    expected: [
      { source: 'Diamond Owners Manual (2016)', pages: [12] },
      { source: 'Diamond and Sapphire Owners Manual (2016)', pages: [13] },
    ],
    answer: '110-125 psi (base setting for 160-179 lbs / 73-81 kg), then check sag.',
  },
  {
    id: 'M4',
    category: 'year-specific',
    question: 'What is the air pressure range of a 2016 DVO Diamond fork?',
    brand: 'DVO',
    year: 2016,
    expected: [
      { source: 'Diamond Owners Manual (2016)', pages: [10] },
      { source: 'Diamond and Sapphire Owners Manual (2016)', pages: [11] },
    ],
    answer: '90-170 psi.',
  },
  {
    id: 'M5',
    category: 'year-trap',
    question: 'What air pressure goes into the reservoir bladder of a 2014 DVO Jade?',
    brand: 'DVO',
    year: 2014,
    // Trap: the Topaz manuals (no year, so they pass the filter) say 170-200 psi.
    expected: [{ source: 'Jade Owners Manual (2014)', pages: [12] }],
    answer: '160-200 psi.',
  },
  {
    id: 'M6',
    category: 'any-year',
    question: 'What bladder pressure does a DVO Topaz rear shock take?',
    brand: 'DVO',
    expected: [
      { source: 'Topaz Owners Manual (2016-05)', pages: [5] },
      { source: 'Topaz Owners Manual (2016-12)', pages: [5] },
    ],
    answer: 'From 170 psi for a lighter rider to 200 psi for a heavier rider.',
  },
  {
    id: 'M7',
    category: 'short-query',
    question: 'Garnet minimum insertion',
    brand: 'DVO',
    expected: [
      { source: 'Garnet Seatpost Owners Manual 910600-00', pages: [14] },
      { source: 'Garnet Seatpost Owners Manual (draft v2)', pages: [7] },
    ],
    answer: '120 mm, or the minimum the frame manufacturer specifies.',
  },
  {
    id: 'M8',
    category: 'table',
    question: 'What torque for the top plug of the air cartridge on a 2018 DVO Onyx?',
    brand: 'DVO',
    year: 2018,
    expected: [{ source: 'DVO Fork Owners Manual (2018, Onyx SC-DC, Sapphire, Diamond)', pages: [5] }],
    answer: '15 Nm (132 in.lbf).',
  },
  {
    id: 'M9',
    category: 'year-ambiguous',
    question: 'How often should I change the lower leg oil on my DVO Diamond?',
    brand: 'DVO',
    // The 2016 and the 2018 Manual say the same, so either answers.
    expected: [
      { source: 'Diamond Owners Manual (2016)', pages: [14] },
      { source: 'DVO Fork Owners Manual (2018, Onyx SC-DC, Sapphire, Diamond)', pages: [4] },
    ],
    answer: 'Every 50 hours: remove the lowers, clean and inspect the bushings, change the oil.',
  },
  {
    id: 'M10',
    category: 'other-language',
    question: 'Jaký olej potřebuju na servis vidlice DVO Beryl?',
    brand: 'DVO',
    expected: [{ source: 'Beryl Travel Adjust and OTT Setting Change Guide (2018)', pages: [3] }],
    answer: '7.5 wt oil, not Maxima.',
  },
  {
    id: 'M11',
    category: 'unanswerable',
    question: 'How much does a full service of a DVO Diamond cost?',
    brand: 'DVO',
    expected: null,
    answer: 'No Manual gives a price.',
  },

  // ---------- DT Swiss ----------
  {
    id: 'M12',
    category: 'other-language',
    question: 'Kolik oleje nalít do každé nohy DT Swiss F 535 ONE při malém servisu?',
    brand: 'DT Swiss',
    expected: [
      { source: 'Forks technical manual F 535 ONE', pages: [15] },
      { source: 'Forks technical manual F 535 ONE [004858]', pages: [16] },
    ],
    answer: '20 ml of DT Swiss Fork Oil into each side (spring and damping) of the lower unit.',
  },
  {
    id: 'M13',
    category: 'any-year',
    question: 'How often does a DT Swiss F 535 ONE fork need a small service?',
    brand: 'DT Swiss',
    expected: [
      { source: 'Forks technical manual F 535 ONE', pages: [5] },
      { source: 'Forks technical manual F 535 ONE [004858]', pages: [5] },
      { source: 'Forks technical manual F 535', pages: [5] },
    ],
    answer: 'Every 50 operating hours (more often in extreme conditions); a full service annually or after 200 hours.',
  },
  {
    id: 'M14',
    category: 'table',
    question: 'What torque for the lower unit screws when closing a DT Swiss F 535 ONE after a small service?',
    brand: 'DT Swiss',
    expected: [
      { source: 'Forks technical manual F 535 ONE', pages: [15] },
      { source: 'Forks technical manual F 535 ONE [004858]', pages: [16] },
    ],
    answer: '12 Nm on both the spring side and the damping side screw.',
  },
  {
    id: 'M15',
    category: 'short-query',
    question: 'XM 481 27.5 ERD',
    brand: 'DT Swiss',
    expected: [{ source: 'XM 481 - spec sheet', pages: [1] }],
    answer: '563 mm (XM 481 27.5", 30 mm inner width, 28 holes).',
  },
  {
    id: 'M16',
    category: 'table',
    question: 'What is the maximum air pressure for a DT Swiss R 535 ONE shock?',
    brand: 'DT Swiss',
    expected: [
      { source: 'Shocks user manual R 535 ONE', pages: [19] },
      { source: 'Shocks user manual R 535-R 535 ONE', pages: [15] },
    ],
    answer: '23 bar / 333 psi.',
  },
  {
    id: 'M17',
    category: 'any-year',
    question: 'How tight may the trunnion mount bolts of a DT Swiss R 535 ONE be?',
    brand: 'DT Swiss',
    expected: [
      { source: 'Shocks user manual R 535 ONE', pages: [16] },
      { source: 'Shocks user manual R 535-R 535 ONE', pages: [13] },
    ],
    answer: "At most 20 Nm; otherwise the frame manufacturer's torque applies.",
  },
  {
    id: 'M18',
    category: 'year-ambiguous',
    question: 'How often should a DT Swiss R 535 ONE shock get a small service?',
    brand: 'DT Swiss',
    // The current and the 2021 archive manual say the same.
    expected: [
      { source: 'Shocks technical manual R 535-R 535 ONE', pages: [7] },
      { source: 'Shocks technical manual R 535 ONE-R 414 (archive)', pages: [7] },
    ],
    answer:
      'After 40 operating hours of intensive use or 100 of normal use; a full service annually or after 200 hours.',
  },
  {
    id: 'M19',
    category: 'other-language',
    question: 'Jakým momentem utáhnout Center Lock na náboji DT Swiss?',
    brand: 'DT Swiss',
    expected: [{ source: 'Hubs User Manual All Hubs', pages: [10] }],
    answer: '40 Nm for the Center Lock adapter (brake rotor screws 6 Nm), checked every 20 operating hours.',
  },
  {
    id: 'M20',
    category: 'unanswerable',
    question: 'Which DT Swiss fork fits a 2022 Santa Cruz Hightower?',
    brand: 'DT Swiss',
    expected: null,
    answer: 'No Manual says which frame a fork fits.',
  },
  {
    id: 'M21',
    category: 'ask-model',
    question: 'Kolik oleje nalít do každé nohy DT Swiss při malém servisu?',
    brand: 'DT Swiss',
    expected: null,
    answer:
      'No single figure: it depends on the fork (F 535 ONE 20 ml, F 232 ONE 14 ml, F 132 ONE 7 ml per side). The agent asks which model and offers the ones it found.',
  },
];
