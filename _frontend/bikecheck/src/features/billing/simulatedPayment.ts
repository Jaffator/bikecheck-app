import { setDevProState } from "./billing.api";
import type { ProPayment } from "./proPayment";

const WAIT_MS = 1900;

// Development only: a paid outcome writes renewing Pro through the dev switch.
export const simulatedPayment: ProPayment = {
  pay: async () => {
    await new Promise((resolve) => window.setTimeout(resolve, WAIT_MS));
    if (import.meta.env.VITE_PRO_PAYMENT === "failed") return { status: "failed" };
    try {
      const me = await setDevProState({ state: "renewing" });
      return { status: "paid", paidAt: me.entitlement?.started_at ?? new Date().toISOString() };
    } catch {
      return { status: "failed" };
    }
  },
};
