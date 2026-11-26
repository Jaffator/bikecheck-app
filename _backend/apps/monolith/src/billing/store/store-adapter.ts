import { pro_entitlements, pro_source } from '@prisma/client';

export type PaidSource = Exclude<pro_source, 'key'>;

// What the store that takes the payment is told when the rider cancels or resumes.
export interface StoreAdapter {
  cancel(entitlement: pro_entitlements): Promise<void>;
  resume(entitlement: pro_entitlements): Promise<void>;
}
