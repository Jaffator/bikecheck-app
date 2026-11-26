import { pro_entitlements } from '@prisma/client';
import { addCalendarMonths, graceEnd, hasEnded, hasPro, mayChange } from './pro-entitlement';

const NOW = new Date('2026-11-26T10:00:00.000Z');
const BEFORE = new Date('2026-11-26T09:59:59.999Z');
const AFTER = new Date('2026-11-26T10:00:00.001Z');

function entitlement(fields: Partial<pro_entitlements>): pro_entitlements {
  return {
    user_id: 1,
    source: 'stripe',
    state: 'renewing',
    started_at: new Date('2026-10-26T10:00:00.000Z'),
    period_end: null,
    grace_end: null,
    external_id: null,
    withdraw_until: null,
    ...fields,
  };
}

describe('hasPro and hasEnded', () => {
  it('gives an account without an entitlement no Pro, and nothing that ended', () => {
    expect(hasPro(null, NOW)).toBe(false);
    expect(hasEnded(null, NOW)).toBe(false);
  });

  it('never ends an entitlement without an end', () => {
    const key = entitlement({ source: 'key', state: 'key' });

    expect(hasPro(key, NOW)).toBe(true);
    expect(hasEnded(key, NOW)).toBe(false);
  });

  it('runs until the moment the period ends', () => {
    const running = entitlement({ period_end: AFTER });
    const ended = entitlement({ period_end: NOW });

    expect([hasPro(running, NOW), hasEnded(running, NOW)]).toEqual([true, false]);
    expect([hasPro(ended, NOW), hasEnded(ended, NOW)]).toEqual([false, true]);
  });

  it.each(['renewing', 'cancelled', 'payment_failed', 'key'] as const)('reads %s by its dates alone', (state) => {
    expect(hasPro(entitlement({ state, period_end: AFTER }), NOW)).toBe(true);
    expect(hasPro(entitlement({ state, period_end: BEFORE }), NOW)).toBe(false);
  });

  it('keeps Pro through the grace after the period', () => {
    const inGrace = entitlement({ state: 'payment_failed', period_end: BEFORE, grace_end: AFTER });
    const graceOver = entitlement({ state: 'payment_failed', period_end: BEFORE, grace_end: NOW });

    expect([hasPro(inGrace, NOW), hasEnded(inGrace, NOW)]).toEqual([true, false]);
    expect([hasPro(graceOver, NOW), hasEnded(graceOver, NOW)]).toEqual([false, true]);
  });
});

describe('graceEnd', () => {
  it('is seven days after the period', () => {
    expect(graceEnd(NOW)).toEqual(new Date('2026-12-03T10:00:00.000Z'));
  });
});

describe('addCalendarMonths', () => {
  it('keeps the day and the time', () => {
    expect(addCalendarMonths(NOW, 3)).toEqual(new Date('2027-02-26T10:00:00.000Z'));
  });

  it('crosses the year', () => {
    expect(addCalendarMonths(new Date('2026-12-15T08:00:00.000Z'), 1)).toEqual(new Date('2027-01-15T08:00:00.000Z'));
  });

  it('lands a missing day on the last of the month', () => {
    expect(addCalendarMonths(new Date('2026-11-30T12:00:00.000Z'), 3)).toEqual(new Date('2027-02-28T12:00:00.000Z'));
    expect(addCalendarMonths(new Date('2027-08-31T12:00:00.000Z'), 1)).toEqual(new Date('2027-09-30T12:00:00.000Z'));
  });

  it('knows a leap February', () => {
    expect(addCalendarMonths(new Date('2027-11-30T12:00:00.000Z'), 3)).toEqual(new Date('2028-02-29T12:00:00.000Z'));
  });
});

describe('mayChange', () => {
  it('cancels renewing paid Pro from either store', () => {
    expect(mayChange(entitlement({ period_end: AFTER }), 'cancel', NOW)).toBe(true);
    expect(mayChange(entitlement({ source: 'google_play', period_end: AFTER }), 'cancel', NOW)).toBe(true);
  });

  it('resumes cancelled paid Pro while it still runs', () => {
    expect(mayChange(entitlement({ state: 'cancelled', period_end: AFTER }), 'resume', NOW)).toBe(true);
    expect(mayChange(entitlement({ state: 'cancelled', period_end: NOW }), 'resume', NOW)).toBe(false);
  });

  it.each([
    ['cancelled', 'cancel'],
    ['payment_failed', 'cancel'],
    ['renewing', 'resume'],
    ['payment_failed', 'resume'],
  ] as const)('leaves %s alone on %s', (state, change) => {
    expect(mayChange(entitlement({ state, period_end: AFTER, grace_end: AFTER }), change, NOW)).toBe(false);
  });

  it('changes nothing that ended, came from a Key or does not exist', () => {
    expect(mayChange(entitlement({ period_end: BEFORE }), 'cancel', NOW)).toBe(false);
    expect(mayChange(entitlement({ source: 'key', state: 'key', period_end: AFTER }), 'cancel', NOW)).toBe(false);
    expect(mayChange(null, 'resume', NOW)).toBe(false);
  });
});
