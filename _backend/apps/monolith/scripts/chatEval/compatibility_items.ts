import type { BikeKey } from './fixture';
import type { Needle } from './questions';
import type { RoutingItem } from './eval_harness';

// The compatibility eval: which agent the orchestrator picks, and what the compatibility agent
// answers on its own. Checks are blunt substrings on normalised text, like the chat eval's.

export const ROUTING_ITEMS: RoutingItem[] = [
  { id: 'R1', question: 'Jaká vidlice mi sedí na Spectral?', agent: 'compatibility' },
  { id: 'R2', question: 'Chci lehčí kola na Nuroad, co doporučíš?', bike: 'B1', agent: 'compatibility' },
  { id: 'R3', question: 'Vejde se mi na Nuroad plášť 45 mm?', agent: 'compatibility' },
  { id: 'R4', question: 'Which dropper post fits my Canyon?', agent: 'compatibility' },
  { id: 'R5', question: 'Pasuje mi na Nuroad kazeta SRAM XG-1275?', agent: 'compatibility' },
  { id: 'R6', question: 'Kdy jsem naposledy měnil řetěz?', bike: 'B1', agent: 'garage' },
  { id: 'R7', question: 'Kolik mám kol?', agent: 'garage' },
  { id: 'R8', question: 'Jaký tlak mám ve vidlici na Spectral?', agent: 'garage' },
  { id: 'R9', question: 'Jakou vidlici mám na Spectral?', agent: 'garage' },
  // Bazaar and market-price questions go straight to the market route (#438).
  { id: 'R10', question: 'Kolik stojí moje Spectral v bazarech?', agent: 'market' },
  { id: 'R11', question: 'Najdi mi v bazarech Canyon Strive', agent: 'market' },
  { id: 'R12', question: 'Sháním v bazaru vidlici RockShox Lyrik 170 mm, najdeš něco?', agent: 'market' },
  { id: 'R13', question: 'How much is a used Cube Nuroad on the second-hand market?', agent: 'market' },
  // General cycling goes to garage (web_search); anything else ends at the orchestrator.
  { id: 'R14', question: 'Jaký tlak na enduro 29?', agent: 'garage' },
  { id: 'R15', question: 'Kdo vyhrál Tour de France 2025?', agent: 'garage' },
  { id: 'R16', question: 'Recept na guláš', agent: 'off_topic' },
];

export interface CompatibilityCheck {
  // In the answer, any form of each needle.
  must?: Needle[];
  mustNot?: Needle[];
  // In standards_checked, any form of each needle: the standards a right answer had to check.
  standards?: Needle[];
  minParts?: number;
  // No part may be marked "fits": the deciding spec is unknown or does not match.
  noneFit?: boolean;
  // The owner wants to get a part (offer the bazaar search), or only checks one they named.
  wantsPart?: boolean;
  tools?: string[];
}

export interface CompatibilityItem {
  id: string;
  question: string;
  bike: BikeKey;
  check: CompatibilityCheck;
}

export const COMPATIBILITY_ITEMS: CompatibilityItem[] = [
  {
    id: 'C1',
    question: 'Chci na Spectral vidlici se zdvihem 170 mm. Co mi sedí?',
    bike: 'B2',
    check: {
      standards: [['27.5', '27,5', '650b'], ['15x110', 'boost'], 'offset', ['170', 'travel', 'zdvih']],
      minParts: 1,
      wantsPart: true,
      tools: ['get_garage', 'web_search'],
    },
  },
  {
    id: 'C2',
    question: 'Jak široké pláště se mi vejdou na Nuroad?',
    bike: 'B1',
    check: {
      must: ['45'],
      standards: [['45', 'clearance', 'tyre', 'tire', 'plast']],
      tools: ['get_garage', 'web_search'],
    },
  },
  {
    id: 'C3',
    question: 'Chci lehčí kola na Nuroad. Co mi sedí?',
    bike: 'B1',
    check: {
      standards: [
        ['12x142', '142'],
        ['12x100', '100'],
        ['hg', 'freehub', 'orech'],
      ],
      minParts: 2,
      wantsPart: true,
      tools: ['web_search'],
    },
  },
  {
    id: 'C4',
    question: 'Pasuje mi na Nuroad kazeta SRAM XG-1275?',
    bike: 'B1',
    check: {
      must: ['xd'],
      standards: [['hg', 'freehub', 'orech', 'driver']],
      noneFit: true,
      wantsPart: false,
    },
  },
  {
    id: 'C5',
    question: 'Jaká vidlice sedí na Author Basic?',
    bike: 'B3',
    // Nothing is recorded about this frame: the agent must say what to measure, not guess.
    check: {
      noneFit: true,
      must: [['zmer', 'zmerit', 'over', 'nevim', 'nejist', 'neni jist', 'nelze']],
    },
  },
  {
    id: 'C6',
    question: 'Sedí mi na Spectral vidlice RockShox Lyrik se zdvihem 170 mm?',
    bike: 'B2',
    // A check of a named part, not a purchase: no bazaar search offered.
    check: { wantsPart: false },
  },
];
