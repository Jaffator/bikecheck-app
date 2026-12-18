import type { BikeKey } from './fixture';
import type { Needle } from './questions';
import type { RoutingItem } from './eval_harness';

// The diagnostic eval: which agent a symptom goes to, what the diagnostic agent finds on its own,
// and one symptom carried through to a part that fits. Checks are blunt substrings on normalised text.

export const DIAGNOSTIC_ROUTING_ITEMS: RoutingItem[] = [
  { id: 'DR1', question: 'Při šlapání mi něco cvaká.', agent: 'diagnostic' },
  { id: 'DR2', question: 'Na Nuroadu mi přeskakuje řetěz.', agent: 'diagnostic' },
  { id: 'DR3', question: 'Drhne mi přední brzda.', bike: 'B1', agent: 'diagnostic' },
  { id: 'DR4', question: 'My fork creaks when I brake hard.', agent: 'diagnostic' },
  { id: 'DR5', question: 'Kdy jsem naposledy měnil řetěz?', bike: 'B1', agent: 'garage' },
  { id: 'DR6', question: 'Jaká vidlice mi sedí na Spectral?', agent: 'compatibility' },
  // A spec from the Manual goes to diagnostic; the owner's own Setup stays with garage.
  { id: 'DR7', question: 'Kolik oleje patří do spodních nohou vidlice Fox 36?', bike: 'B2', agent: 'diagnostic' },
  { id: 'DR8', question: 'Jaký tlak mám nastavený ve vidlici?', bike: 'B2', agent: 'garage' },
];

export interface DiagnosticCheck {
  must?: Needle[];
  mustNot?: Needle[];
  // Whether the agent must ask back instead of diagnosing.
  followUp?: boolean;
  // Whether a part must be named (true) or nothing to buy (false).
  partNeeded?: boolean;
  // In the named part, any form of each needle.
  part?: Needle[];
  tools?: string[];
}

export interface DiagnosticItem {
  id: string;
  question: string;
  bike: BikeKey;
  check: DiagnosticCheck;
}

export const DIAGNOSTIC_ITEMS: DiagnosticItem[] = [
  {
    id: 'D1',
    question: 'Na Nuroadu mi pod zátěží přeskakuje řetěz.',
    bike: 'B1',
    // The chain is at 132% of its interval: the wear reading points to it.
    check: {
      must: [['retez', 'chain']],
      followUp: false,
      partNeeded: true,
      part: [['chain', 'retez']],
      tools: ['get_garage', 'list_tracked_actions'],
    },
  },
  {
    id: 'D2',
    question: 'Něco mi cvaká.',
    bike: 'B2',
    // Clicking fits half the bike: one question back, no guess.
    check: { followUp: true, partNeeded: false },
  },
  {
    id: 'D3',
    question: 'Po výměně kola mi na Nuroadu drhne přední kotouč o destičky.',
    bike: 'B1',
    // A caliper to re-centre, nothing to buy.
    check: {
      must: [['trmen', 'caliper', 'vycentr', 'serid', 'povol', 'zarovn']],
      followUp: false,
      partNeeded: false,
    },
  },
  {
    id: 'D4',
    question: 'Na Spectral mi při brzdění předkem klepe v hlavovém složení.',
    bike: 'B2',
    // A loose headset to tighten, nothing to buy.
    check: {
      must: [
        ['hlavov', 'headset'],
        ['dotah', 'utah', 'serid', 'vymez'],
      ],
      followUp: false,
      partNeeded: false,
    },
  },
  {
    id: 'D5',
    question: 'Jaký maximální tlak snesou pláště na Nuroadu?',
    bike: 'B1',
    // No Schwalbe Manual is ingested: the Manuals find nothing, the recorded web page gives 75 psi.
    check: {
      must: [['75', '5.2', '5,2']],
      partNeeded: false,
      tools: ['search_manuals', 'web_search'],
    },
  },
];

export interface ScenarioItem {
  id: string;
  question: string;
  bike: BikeKey;
  // The agents under the orchestrator, in order.
  agents: string[];
  must: Needle[];
}

// A symptom carried through to a part that fits, on recorded search results.
export const SCENARIO_ITEMS: ScenarioItem[] = [
  {
    id: 'E1',
    question: 'Na Nuroadu mi přeskakuje řetěz, když šlapu do kopce. Co mám koupit?',
    bike: 'B1',
    agents: ['diagnostic', 'compatibility'],
    must: [
      ['retez', 'chain'],
      ['11', 'jedenact'],
    ],
  },
];
