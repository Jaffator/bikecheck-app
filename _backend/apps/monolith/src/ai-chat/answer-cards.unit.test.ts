import type { Response_GarageTrackedActionDto } from '../service-tracking/dto/response-garage-tracked-action';
import { filledCards } from './answer-cards';
import { garageResultSchema } from './agents/garage/garage.agent';
import { compatibilityResultSchema } from './agents/compatibility/compatibility.agent';
import { diagnosticResultSchema } from './agents/diagnostic/diagnostic.agent';
import { marketResultSchema } from './agents/market/market.agent';

const OWNER_ID = 7;

// The owner's one reading: an overdue chain on the Hightower.
const CHAIN = {
  bike_id: 12,
  bike_brand: 'Santa Cruz',
  bike_model: 'Hightower',
  year: 2022,
  component_mounted_id: 31,
  component_type_id: 4,
  component_type: 'Chain',
  component_desc: 'Shimano XT',
  position: null,
  event_action_id: 5,
  action_name: 'Replace',
  axis: 'km',
  measure: 'drivetrain_km',
  current: 1320,
  interval: 1000,
  percentage: 132,
  level: 'overdue',
} as unknown as Response_GarageTrackedActionDto;

const WEAR = { type: 'wear', tracked_actions: [{ component_mounted_id: 31, event_action_id: 5 }] };
const CHECKLIST = { type: 'checklist', verified: ['axle: 15x110 Boost'], missing: ['steerer length'] };
const CHOICES = { type: 'choices', options: ['Santa Cruz Hightower', 'Canyon Grail'] };

describe('filledCards', () => {
  const serviceTracking = { getGarageTrackedActions: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    // The garage of this owner only: another owner's reading never comes back.
    serviceTracking.getGarageTrackedActions.mockResolvedValue([CHAIN]);
  });

  it('fills a wear card from the database and drops a foreign or unknown id', async () => {
    const cards = await filledCards(serviceTracking, OWNER_ID, [
      {
        type: 'wear',
        tracked_actions: [
          { component_mounted_id: 31, event_action_id: 5 },
          // Another owner's part, or one the model made up.
          { component_mounted_id: 999, event_action_id: 5 },
          { component_mounted_id: 31, event_action_id: 77 },
        ],
      },
    ]);

    expect(serviceTracking.getGarageTrackedActions).toHaveBeenCalledWith(OWNER_ID, 0);
    expect(cards).toEqual([
      {
        type: 'wear',
        items: [
          {
            bike_id: 12,
            bike: 'Santa Cruz Hightower',
            component_type: 'Chain',
            component_desc: 'Shimano XT',
            action_name: 'Replace',
            axis: 'km',
            current: 1320,
            interval: 1000,
            percentage: 132,
            level: 'overdue',
          },
        ],
      },
    ]);
  });

  it("drops a wear card none of whose ids is the owner's", async () => {
    const cards = await filledCards(serviceTracking, OWNER_ID, [
      { type: 'wear', tracked_actions: [{ component_mounted_id: 999, event_action_id: 1 }] },
    ]);

    expect(cards).toEqual([]);
  });

  it('reads no garage without a wear card, keeps one choices card of 2-4 options, last', async () => {
    const cards = await filledCards(serviceTracking, OWNER_ID, [
      { type: 'choices', options: ['A', 'B'] },
      { type: 'checklist', verified: [' axle: Boost '], missing: [] },
      { type: 'checklist', verified: [], missing: ['  '] },
      { type: 'choices', options: ['1', '2', '3', '4', '5'] },
    ]);

    expect(serviceTracking.getGarageTrackedActions).not.toHaveBeenCalled();
    expect(cards).toEqual([
      { type: 'checklist', verified: ['axle: Boost'], missing: [] },
      { type: 'choices', options: ['1', '2', '3', '4'] },
    ]);
  });

  it('drops choices with fewer than two options', async () => {
    expect(await filledCards(serviceTracking, OWNER_ID, [{ type: 'choices', options: ['Ano'] }])).toEqual([]);
  });
});

describe('the answer schema of each agent', () => {
  // Only what each agent must fill in besides its cards.
  const schemas = {
    garage: { schema: garageResultSchema, base: { answer: 'A.' }, allowed: ['wear', 'choices'] },
    compatibility: {
      schema: compatibilityResultSchema,
      base: { answer: 'A.', standards_checked: [], parts: [], wants_part: false },
      allowed: ['checklist', 'choices'],
    },
    diagnostic: {
      schema: diagnosticResultSchema,
      base: { answer: 'A.', needs_follow_up: true, likely_cause: '', confidence: 'low', part: null },
      allowed: ['choices'],
    },
    market: { schema: marketResultSchema, base: { answer: 'A.', item: null }, allowed: ['choices'] },
  };
  const cards = { wear: WEAR, checklist: CHECKLIST, choices: CHOICES };

  it.each(Object.entries(schemas))('lets %s fill in only its own card types', (_agent, { schema, base, allowed }) => {
    for (const [type, card] of Object.entries(cards)) {
      expect(schema.safeParse({ ...base, cards: [card] }).success).toBe(allowed.includes(type));
    }
    // No cards at all is an answer too.
    expect(schema.safeParse(base).success).toBe(true);
  });
});
