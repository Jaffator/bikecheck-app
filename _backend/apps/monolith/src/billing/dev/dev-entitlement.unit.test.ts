import { addCalendarMonths, graceEnd, hasEnded, hasPro } from '../pro-entitlement';
import { aiMonthStart } from '../ai-month';
import { devEntitlement } from './dev-entitlement';

const NOW = new Date('2026-11-26T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

describe('devEntitlement', () => {
  it('gives Free no entitlement', () => {
    expect(devEntitlement('free', NOW)).toBeNull();
  });

  it.each([
    ['renewing', 'stripe', 'renewing'],
    ['cancelled', 'stripe', 'cancelled'],
    ['payment_failed', 'stripe', 'payment_failed'],
    ['key', 'key', 'key'],
    ['key_ending', 'key', 'key'],
  ] as const)('runs Pro for %s', (devState, source, state) => {
    const entitlement = devEntitlement(devState, NOW);

    expect(entitlement).toMatchObject({ source, state });
    expect(hasPro(entitlement, NOW)).toBe(true);
  });

  it('renews a month from today, withdrawable for 14 days', () => {
    expect(devEntitlement('renewing', NOW)).toMatchObject({
      started_at: NOW,
      period_end: addCalendarMonths(NOW, 1),
      withdraw_until: new Date(NOW.getTime() + 14 * DAY_MS),
    });
  });

  it('runs a failed payment on its grace after yesterday', () => {
    const periodEnd = new Date(NOW.getTime() - DAY_MS);

    expect(devEntitlement('payment_failed', NOW)).toMatchObject({
      period_end: periodEnd,
      grace_end: graceEnd(periodEnd),
    });
  });

  it('ends paid Pro yesterday', () => {
    const entitlement = devEntitlement('ended', NOW);

    expect(entitlement?.period_end).toEqual(new Date(NOW.getTime() - DAY_MS));
    expect(hasEnded(entitlement, NOW)).toBe(true);
  });

  it('ends a Key in three months, or in five days', () => {
    expect(devEntitlement('key', NOW)?.period_end).toEqual(addCalendarMonths(NOW, 3));
    expect(devEntitlement('key_ending', NOW)?.period_end).toEqual(new Date(NOW.getTime() + 5 * DAY_MS));
  });
});

describe('aiMonthStart', () => {
  it('starts the month at midnight in Prague, winter time', () => {
    expect(aiMonthStart(NOW)).toEqual(new Date('2026-10-31T23:00:00.000Z'));
  });

  it('starts the month at midnight in Prague, summer time', () => {
    expect(aiMonthStart(new Date('2026-07-15T12:00:00.000Z'))).toEqual(new Date('2026-06-30T22:00:00.000Z'));
  });

  it('counts the first hour of the month in Prague to the new month', () => {
    expect(aiMonthStart(new Date('2026-11-30T23:30:00.000Z'))).toEqual(new Date('2026-11-30T23:00:00.000Z'));
  });
});
