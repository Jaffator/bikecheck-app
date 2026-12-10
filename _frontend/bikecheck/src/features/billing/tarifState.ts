import { hasPro, keyEndsSoon } from "./bikeLimit";
import type { BillingMe } from "./billing.types";

// What the Tarif section in Settings shows; an ended Pro reads as Free.
export type TarifState =
  | { kind: "free" }
  | { kind: "renewing"; renewsAt: string }
  | { kind: "cancelled"; endsAt: string }
  | { kind: "paymentFailed"; graceEnd: string }
  | { kind: "key"; endsAt: string | null; endsSoon: boolean };

export type ProTarif = Exclude<TarifState, { kind: "free" }>;

export function tarifState(me: BillingMe): TarifState {
  const { entitlement } = me;
  if (entitlement === null || !hasPro(me)) return { kind: "free" };
  if (entitlement.state === "key") {
    return { kind: "key", endsAt: entitlement.period_end, endsSoon: keyEndsSoon(me) };
  }

  // Paid Pro always has a period end; the start only keeps the card whole if it had none.
  const periodEnd = entitlement.period_end ?? entitlement.started_at;
  if (entitlement.state === "renewing") return { kind: "renewing", renewsAt: periodEnd };
  if (entitlement.state === "cancelled") return { kind: "cancelled", endsAt: periodEnd };
  return { kind: "paymentFailed", graceEnd: entitlement.grace_end ?? periodEnd };
}
