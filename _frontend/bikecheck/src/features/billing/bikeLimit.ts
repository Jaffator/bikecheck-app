import type { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { BILLING_ME_QUERY_KEY, billingMeQuery } from "./billing.queries";
import type { BillingMe } from "./billing.types";

const BIKE_LIMIT_REACHED = "BIKE_LIMIT_REACHED";

export function isBikeLimitError(error: unknown): boolean {
  return error instanceof ApiError && error.details.includes(BIKE_LIMIT_REACHED);
}

export function hasPro({ plan }: BillingMe): boolean {
  return plan === "pro";
}

// When running Pro from a Key ends; null for any other Pro, or a Key without end.
export function keyProEnd(state: BillingMe): string | null {
  return hasPro(state) && state.entitlement?.source === "key" ? state.entitlement.period_end : null;
}

// Paid Pro is offered only in a Key's last days, so it can start when the Key ends.
const KEY_CONTINUE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function keyEndsSoon(state: BillingMe): boolean {
  const end = keyProEnd(state);
  return end !== null && new Date(end).getTime() - Date.now() <= KEY_CONTINUE_DAYS * DAY_MS;
}

// Pro has no bike limit.
export function hasRoom(state: BillingMe): boolean {
  return hasPro(state) || state.bike_count < state.bike_limit;
}

// Read without a request, so the wizard opens in the same tick as the tap.
export function knownToHaveRoom(queryClient: QueryClient): boolean {
  const state = queryClient.getQueryState<BillingMe>(BILLING_ME_QUERY_KEY);
  return state?.data !== undefined && !state.isInvalidated && hasRoom(state.data);
}

// A cached refusal is asked again: Pro or a higher limit may have come meanwhile.
export async function askForRoom(queryClient: QueryClient): Promise<boolean> {
  try {
    return hasRoom(await queryClient.fetchQuery({ ...billingMeQuery, staleTime: 0 }));
  } catch {
    // Unreachable: go by the last answer, or let the server decide on save.
    const last = queryClient.getQueryData(billingMeQuery.queryKey);
    return last === undefined || hasRoom(last);
  }
}
