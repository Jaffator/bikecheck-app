import { useMemo } from "react";
import { useBikes } from "@/features/bikes/bikes.queries";
import type { ListedBike } from "@/features/bikes/bikes.types";
import { usePendingRides } from "@/features/strava/strava.queries";
import { useBillingMe } from "./billing.queries";

const NONE: number[] = [];

// Empty until the plan is read, so no bike flashes locked.
export function useLockedBikeIds(): number[] {
  const { data: me } = useBillingMe();
  return me?.locked_bike_ids ?? NONE;
}

export function useIsBikeLocked(bikeId: number | undefined): boolean {
  const locked = useLockedBikeIds();
  return bikeId !== undefined && locked.includes(bikeId);
}

interface CountedBikes {
  data: ListedBike[] | undefined;
  isLoading: boolean;
}

// The garage without its Locked Bikes: what Home, service, stats and the chat count.
export function useCountedBikes(): CountedBikes {
  const { data: bikes, isLoading } = useBikes();
  const locked = useLockedBikeIds();
  const data = useMemo(() => bikes?.filter((bike) => !locked.includes(bike.id)), [bikes, locked]);
  return { data, isLoading };
}

// Unassigned Rides on a Locked Bike's gear, which land on it once it unlocks.
export function useWaitingRideCount(bikeId: number): number {
  const { data: pending } = usePendingRides();
  return pending?.filter((ride) => ride.waiting_for_bike_id === bikeId).length ?? 0;
}
