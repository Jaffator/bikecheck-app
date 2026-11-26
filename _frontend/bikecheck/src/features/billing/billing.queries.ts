import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { getBillingMe, redeemKey } from "./billing.api";
import type { BillingMe } from "./billing.types";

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
