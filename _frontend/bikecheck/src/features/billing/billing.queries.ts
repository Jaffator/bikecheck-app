import {
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { changePaidPro, getBillingMe, redeemKey, setDevProState } from "./billing.api";
import type { BillingMe, DevProSwitch, PaidProChange } from "./billing.types";

export const BILLING_ME_QUERY_KEY = ["billingMe"] as const;

export const billingMeQuery = queryOptions({
  queryKey: BILLING_ME_QUERY_KEY,
  queryFn: getBillingMe,
});

export function useBillingMe(): UseQueryResult<BillingMe> {
  return useQuery(billingMeQuery);
}

// A hook option, not mutate's own: Pro lands even when the sheet is gone by then.
export function useRedeemKey(): UseMutationResult<BillingMe, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: redeemKey,
    onSuccess: async (me) => {
      // A read already under way would come back without Pro.
      await queryClient.cancelQueries({ queryKey: BILLING_ME_QUERY_KEY });
      queryClient.setQueryData(BILLING_ME_QUERY_KEY, me);
    },
  });
}

// Cancelling locks nothing yet, so only the plan is replaced.
export function useChangePaidPro(): UseMutationResult<BillingMe, Error, PaidProChange> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: changePaidPro,
    onSuccess: async (me) => {
      await queryClient.cancelQueries({ queryKey: BILLING_ME_QUERY_KEY });
      queryClient.setQueryData(BILLING_ME_QUERY_KEY, me);
    },
  });
}

// Development only: the garage follows, since its locks hang on the plan.
export function useSetDevProState(): UseMutationResult<BillingMe, Error, DevProSwitch> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: setDevProState,
    onSuccess: async () => await refreshAfterPlanChange(queryClient),
  });
}

export async function refreshAfterPlanChange(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
  await queryClient.invalidateQueries({ queryKey: ["bikes"] });
}
