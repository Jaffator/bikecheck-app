import { hasPro } from "./bikeLimit";
import type { BillingMe, DevProState } from "./billing.types";

export const DEV_PRO_STATES: DevProState[] = [
  "free",
  "renewing",
  "cancelled",
  "payment_failed",
  "ended",
  "key",
  "key_ending",
];
export const DEV_AI_QUESTIONS = [0, 99, 100] as const;

// As the backend's key_ending dates it.
const KEY_ENDING_DAYS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

// Which switch state the account reads as, so the Select shows where it stands.
export function devProStateOf(me: BillingMe): DevProState {
  const { entitlement } = me;
  if (entitlement === null) return "free";
  if (!hasPro(me)) return "ended";
  if (entitlement.source !== "key") return entitlement.state;
  return isEndingSoon(entitlement.period_end) ? "key_ending" : "key";
}

function isEndingSoon(periodEnd: string | null): boolean {
  return (
    periodEnd !== null &&
    new Date(periodEnd).getTime() - Date.now() <= KEY_ENDING_DAYS * DAY_MS
  );
}
