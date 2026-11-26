import type { components } from "@/api/schema";

export type BillingMe = components["schemas"]["ResponseBillingMeDto"];

export type DevProSwitch = components["schemas"]["SetDevEntitlementDto"];
export type DevProState = NonNullable<DevProSwitch["state"]>;

export type PaidProChange = "cancel" | "resume";
