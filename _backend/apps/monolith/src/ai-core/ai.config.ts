// Which model each agent runs on, and what the models cost. Moving an agent to another model is
// one line here; the model factory and the cost read both follow it.

export type AgentName =
  | 'orchestrator'
  | 'garage'
  | 'compatibility'
  | 'diagnostic'
  | 'market'
  | 'shopper'
  | 'search_worker';

export const AGENT_MODELS: Record<AgentName, string> = {
  orchestrator: 'gpt-6-luna',
  garage: 'gpt-6-luna',
  // Luna is enough (#419 eval, 2026-12-13): 6/6 items vs Terra 5/6, at a tenth of the price.
  compatibility: 'gpt-6-luna',
  diagnostic: 'gpt-6.1-terra',
  market: 'gpt-6-luna',
  shopper: 'gpt-6-luna',
  search_worker: 'gpt-6-luna',
};

// USD per 1M tokens, from the OpenAI pricing page (December 2026).
export interface ModelPrice {
  input: number;
  cachedInput: number;
  output: number;
}

export const MODEL_PRICES_USD: Record<string, ModelPrice> = {
  'gpt-6-luna': { input: 0.1, cachedInput: 0.01, output: 0.5 },
  'gpt-6.1-terra': { input: 1, cachedInput: 0.1, output: 5 },
  'gpt-5-mini': { input: 0.25, cachedInput: 0.025, output: 2 },
};

// The cost is shown in CZK as an approximation; the rate is overridable without a build.
const DEFAULT_USD_TO_CZK = 21;

export function usdToCzk(): number {
  const configured = Number(process.env.USD_TO_CZK);

  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_USD_TO_CZK;
}
