import { hasPro } from "./bikeLimit";
import { useBillingMe } from "./billing.queries";

// False until the answer comes, so a Free account never flashes the plate.
export function useHasPro(): boolean {
  const { data: me } = useBillingMe();
  return me !== undefined && hasPro(me);
}
