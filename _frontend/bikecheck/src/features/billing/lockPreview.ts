import type { ListedBike } from "@/features/bikes/bikes.types";

export interface LockPreview {
  keeper: ListedBike | null;
  locking: ListedBike[];
}

// The first bike ever added keeps its place; color_index ranks every bike by id, archived ones too.
export function lockPreview(bikes: ListedBike[]): LockPreview {
  const keeper = bikes.find((bike) => bike.color_index === 0) ?? null;
  return { keeper, locking: bikes.filter((bike) => bike !== keeper) };
}
