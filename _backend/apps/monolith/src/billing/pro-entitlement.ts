import { pro_entitlements, pro_state } from '@prisma/client';
import { PaidSource } from './store/store-adapter';

export type EntitlementDates = Pick<pro_entitlements, 'period_end' | 'grace_end'>;
type ChangeableEntitlement = Pick<pro_entitlements, 'source' | 'state' | 'period_end' | 'grace_end'>;

// After a failed payment, for both stores.
const PAYMENT_GRACE_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

// No end, before the period's end, or before the grace's end (ADR 0049).
export function hasPro(entitlement: EntitlementDates | null, now: Date): boolean {
  if (entitlement === null) return false;
  const { period_end, grace_end } = entitlement;
  return period_end === null || now < period_end || (grace_end !== null && now < grace_end);
}

// Computed, never stored: an account that never had Pro has not ended it.
export function hasEnded<T extends EntitlementDates>(entitlement: T | null, now: Date): entitlement is T {
  return entitlement !== null && !hasPro(entitlement, now);
}

// The last moment of Pro, grace included; null for a Key without end.
export function proEnd(entitlement: EntitlementDates): Date | null {
  const { period_end, grace_end } = entitlement;
  if (period_end === null) return null;
  return grace_end !== null && grace_end > period_end ? grace_end : period_end;
}

export function graceEnd(periodEnd: Date): Date {
  return new Date(periodEnd.getTime() + PAYMENT_GRACE_DAYS * DAY_MS);
}

// A day the target month lacks falls on its last one.
export function addCalendarMonths(from: Date, months: number): Date {
  const target = new Date(from);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return target;
}

export type PaidChange = 'cancel' | 'resume';

const CHANGE_FROM: Record<PaidChange, pro_state> = { cancel: 'renewing', resume: 'cancelled' };
export const CHANGE_TO: Record<PaidChange, pro_state> = { cancel: 'cancelled', resume: 'renewing' };

// Only running paid Pro changes; an ended one is bought again, a failed payment fixed by a card.
export function mayChange<T extends ChangeableEntitlement>(
  entitlement: T | null,
  change: PaidChange,
  now: Date,
): entitlement is T & { source: PaidSource } {
  if (entitlement === null || entitlement.source === 'key' || !hasPro(entitlement, now)) return false;
  return entitlement.state === CHANGE_FROM[change];
}

export interface LockPlan {
  entitlement: EntitlementDates | null;
  bike_limit: number;
}

// The first added bikes up to the limit keep their place, archived or not; never having had Pro locks nothing.
export function lockedBikeIds(plan: LockPlan, bikeIds: number[], now: Date): number[] {
  if (!hasEnded(plan.entitlement, now)) return [];
  return [...bikeIds].sort((one, other) => one - other).slice(plan.bike_limit);
}
