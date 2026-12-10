import { pro_entitlements } from '@prisma/client';
import { DAY_MS, addCalendarMonths, graceEnd } from '../pro-entitlement';

export const DEV_PRO_STATES = [
  'free',
  'renewing',
  'cancelled',
  'payment_failed',
  'ended',
  'key',
  'key_ending',
] as const;
export type DevProState = (typeof DEV_PRO_STATES)[number];

export type DevEntitlement = Omit<pro_entitlements, 'user_id'>;

const WITHDRAW_DAYS = 14;
const KEY_MONTHS = 3;
const KEY_ENDING_DAYS = 5;

// The board each state shows, dated from today; null is Free.
export function devEntitlement(state: DevProState, now: Date): DevEntitlement | null {
  const yesterday = daysFrom(now, -1);
  switch (state) {
    case 'free':
      return null;
    case 'renewing':
      return paid('renewing', now, addCalendarMonths(now, 1));
    case 'cancelled':
      return paid('cancelled', daysFrom(now, -10), daysFrom(now, 20));
    case 'payment_failed':
      return { ...paid('payment_failed', addCalendarMonths(yesterday, -1), yesterday), grace_end: graceEnd(yesterday) };
    case 'ended':
      return paid('cancelled', addCalendarMonths(yesterday, -1), yesterday);
    case 'key':
      return key(now, addCalendarMonths(now, KEY_MONTHS));
    case 'key_ending': {
      const periodEnd = daysFrom(now, KEY_ENDING_DAYS);
      return key(addCalendarMonths(periodEnd, -KEY_MONTHS), periodEnd);
    }
  }
}

function paid(state: DevEntitlement['state'], startedAt: Date, periodEnd: Date): DevEntitlement {
  return {
    source: 'stripe',
    state,
    started_at: startedAt,
    period_end: periodEnd,
    grace_end: null,
    external_id: null,
    withdraw_until: daysFrom(startedAt, WITHDRAW_DAYS),
  };
}

function key(startedAt: Date, periodEnd: Date): DevEntitlement {
  return {
    source: 'key',
    state: 'key',
    started_at: startedAt,
    period_end: periodEnd,
    grace_end: null,
    external_id: null,
    withdraw_until: null,
  };
}

function daysFrom(from: Date, days: number): Date {
  return new Date(from.getTime() + days * DAY_MS);
}
