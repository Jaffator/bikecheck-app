import { z } from 'zod';
import type { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import type { ChatCardDto, ChatWearItemDto } from './dto/response-chat-message.dto';

// The small cards under an answer. The model picks what to show; the numbers of a wear card are
// the server's, read from the database. Each agent's schema holds only its own card types.

const MAX_CHOICES = 4;
const MIN_CHOICES = 2;

// Every reading, not only those needing attention: a wear card may show a part in good order.
const ALL_READINGS = 0;

// ---------- The cards as a model writes them ----------
const wearCard = z.object({
  type: z.literal('wear'),
  tracked_actions: z
    .array(
      z.object({
        component_mounted_id: z.number().int(),
        event_action_id: z.number().int(),
      }),
    )
    .describe(
      'The readings to show as wear bars, as list_tracked_actions gave them - only the ids, the app fills in the numbers.',
    ),
});

const checklistCard = z.object({
  type: z.literal('checklist'),
  verified: z.array(z.string()).describe('Short items you confirmed, e.g. "axle: 15x110 Boost".'),
  missing: z.array(z.string()).describe('Short items you could not confirm, e.g. "steerer length".'),
});

const choicesCard = z.object({
  type: z.literal('choices'),
  options: z
    .array(z.string())
    .describe(
      '2-4 short answers to the question your answer ends with, each one the user could send as it is, ' +
        'in the language of the answer.',
    ),
});

const CARDS_DESCRIPTION = 'Small cards shown under the answer. Empty when none helps.';

export const garageCards = z
  .array(z.union([wearCard, choicesCard]))
  .optional()
  .describe(CARDS_DESCRIPTION);
export const compatibilityCards = z
  .array(z.union([checklistCard, choicesCard]))
  .optional()
  .describe(CARDS_DESCRIPTION);
export const choicesCards = z.array(choicesCard).optional().describe(CARDS_DESCRIPTION);

export type ModelCard = z.infer<typeof wearCard> | z.infer<typeof checklistCard> | z.infer<typeof choicesCard>;

// ---------- The model's cards as the owner sees them ----------
// A wear card keeps only the owner's own Tracked Actions; a card left with nothing to show is dropped.
export async function filledCards(
  serviceTracking: Pick<ServiceTrackingService, 'getGarageTrackedActions'>,
  userId: number,
  cards: ModelCard[],
): Promise<ChatCardDto[]> {
  // Read once, and only when a wear card asks: the owner's garage is the whitelist of ids.
  const readings = cards.some((card) => card.type === 'wear')
    ? await serviceTracking.getGarageTrackedActions(userId, ALL_READINGS)
    : [];
  const filled: ChatCardDto[] = [];
  // Only the last choices card counts: there is one question to answer, at the end.
  let choices: ChatCardDto | undefined;

  for (const card of cards) {
    if (card.type === 'wear') {
      const items = card.tracked_actions.flatMap((pick): ChatWearItemDto[] => {
        const reading = readings.find(
          (row) =>
            row.component_mounted_id === pick.component_mounted_id && row.event_action_id === pick.event_action_id,
        );
        if (reading === undefined) return [];

        return [
          {
            bike_id: reading.bike_id,
            bike: [reading.bike_brand, reading.bike_model].filter((part) => part !== null && part !== '').join(' '),
            component_type: reading.component_type,
            component_desc: reading.component_desc ?? '',
            action_name: reading.action_name,
            axis: reading.axis,
            current: reading.current,
            interval: reading.interval,
            percentage: reading.percentage,
            level: reading.level,
          },
        ];
      });
      if (items.length > 0) filled.push({ type: 'wear', items });
    } else if (card.type === 'checklist') {
      const verified = trimmed(card.verified);
      const missing = trimmed(card.missing);
      if (verified.length + missing.length > 0) filled.push({ type: 'checklist', verified, missing });
    } else {
      const options = trimmed(card.options).slice(0, MAX_CHOICES);
      if (options.length >= MIN_CHOICES) choices = { type: 'choices', options };
    }
  }

  return choices === undefined ? filled : [...filled, choices];
}

function trimmed(items: string[]): string[] {
  return items.map((item) => item.trim()).filter((item) => item !== '');
}
