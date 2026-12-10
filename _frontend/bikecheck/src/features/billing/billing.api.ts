import { apiFetch } from "@/api/client";
import type { BillingMe, DevProSwitch, PaidProChange } from "./billing.types";

// GET /billing/me: the account's plan, its limit and what counts against it.
export async function getBillingMe(): Promise<BillingMe> {
  return apiFetch<BillingMe>("/billing/me");
}

// POST /billing/redeem-key: the account's plan after the key, with Pro.
export async function redeemKey(code: string): Promise<BillingMe> {
  return apiFetch<BillingMe>("/billing/redeem-key", { method: "POST", body: JSON.stringify({ code }) });
}

// POST /billing/cancel and /billing/resume: the account's plan after the change.
export async function changePaidPro(change: PaidProChange): Promise<BillingMe> {
  return apiFetch<BillingMe>(`/billing/${change}`, { method: "POST" });
}

// PUT /billing/dev/entitlement: development only, the route is absent in production.
export async function setDevProState(body: DevProSwitch): Promise<BillingMe> {
  return apiFetch<BillingMe>("/billing/dev/entitlement", { method: "PUT", body: JSON.stringify(body) });
}
