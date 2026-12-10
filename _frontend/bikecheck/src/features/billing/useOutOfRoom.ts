import { hasRoom } from "./bikeLimit";
import { useBillingMe } from "./billing.queries";

// A Free account at its bike limit; false until the answer comes, so nothing flashes by.
export function useOutOfRoom(): boolean {
  const { data: me } = useBillingMe();
  return me !== undefined && !hasRoom(me);
}
