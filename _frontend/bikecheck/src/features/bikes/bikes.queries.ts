// Encapsulate bike loading, mutations, and cache state.
import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { isBikeLimitError } from "@/features/billing/bikeLimit";
import { BILLING_ME_QUERY_KEY } from "@/features/billing/billing.queries";
import {
  getBikes,
  getBike,
  getPhotoTones,
  getBikeFormOptions,
  searchBikeExternal,
  getExternalFamilyBikes,
  getExternalBikeComponents,
  createBike,
  updateBike,
  archiveBike,
  unarchiveBike,
  deleteBikePermanently,
} from "./bikes.api";
import type {
  Bike,
  BikeFormOptions,
  BikeSearchResult,
  CreateBikeInput,
  ExternalBikeComponent,
  ListedBike,
  PhotoTone,
  RiddenBike,
  UpdateBikeInput,
} from "./bikes.types";

interface BikeSearchInput {
  bikeName: string;
  year: string;
}

export function useBikes(): UseQueryResult<ListedBike[]> {
  return useQuery({
    queryKey: ["bikes"],
    queryFn: () => getBikes(),
  });
}

// Null until it is known. Under the garage's own key, so a new photo is read with the list it arrives in.
export function usePhotoTone(bikeId: number): PhotoTone | null {
  const { data: tones, isPending } = useQuery({ queryKey: ["bikes", "photo-tones"], queryFn: getPhotoTones });
  if (isPending) return null;
  return tones?.find((reading) => reading.bike_id === bikeId)?.tone ?? "scene";
}

// The archive behind the Settings row. Its own key, so putting a bike aside never has to
// be reconciled into the garage list.
export function useArchivedBikes(enabled = true): UseQueryResult<ListedBike[]> {
  return useQuery({
    queryKey: ["bikes", "archived"],
    queryFn: () => getBikes(true),
    enabled,
  });
}

export function useBike(id: number): UseQueryResult<RiddenBike> {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ["bikes", id],
    queryFn: () => getBike(id),
    // Seed details from the garage cache while refetching.
    initialData: () => queryClient.getQueryData<ListedBike[]>(["bikes"])?.find((bike) => bike.id === id),
    // Preserve the garage cache timestamp for stale-data refetching.
    initialDataUpdatedAt: () => queryClient.getQueryState(["bikes"])?.dataUpdatedAt,
  });
}
export function useBikeFormOptions(): UseQueryResult<BikeFormOptions> {
  return useQuery({
    queryKey: ["bike-form-options"],
    queryFn: getBikeFormOptions,
  });
}

// A mutation, not a query — the search runs on submit, not on render.
export function useSearchBikeExternal(): UseMutationResult<BikeSearchResult[], Error, BikeSearchInput> {
  return useMutation({
    mutationFn: ({ bikeName, year }: BikeSearchInput) => searchBikeExternal(bikeName, year),
  });
}

// Collections are read by URL, so a list already opened comes back from cache.
export function useFamilyBikes(url: string | null): UseQueryResult<BikeSearchResult[]> {
  return useQuery({
    queryKey: ["bike-external-family", url],
    queryFn: () => getExternalFamilyBikes(url ?? ""),
    enabled: url !== null,
    staleTime: Infinity,
    // Report failed scrapes without automatic retries.
    retry: false,
  });
}

// Refresh cached bike lists after creation.
export function useCreateBike(): UseMutationResult<Bike, Error, CreateBikeInput> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateBikeInput) => createBike(input),
    onSuccess: async () => {
      void queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
      await queryClient.invalidateQueries({ queryKey: ["bikes"] });
      // Refresh bikes available to the gear-pairing sheet.
      await queryClient.invalidateQueries({ queryKey: ["gearLinking"] });
    },
    // Awaited, so the limit sheet opens on the figures the server refused by.
    onError: async (error) => {
      if (isBikeLimitError(error)) await queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
    },
  });
}

// Refresh the garage, the bike itself and the pairing sheet after a correction.
export function useUpdateBike(): UseMutationResult<Bike, Error, UpdateBikeInput> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpdateBikeInput) => updateBike(input),
    onSuccess: async (bike) => {
      // The detail page reads this key, so it is written before anything is invalidated.
      // The update response has no ride sums, so they are kept from the cached read.
      queryClient.setQueryData<RiddenBike>(["bikes", bike.id], (cached) => (cached ? { ...cached, ...bike } : cached));
      await queryClient.invalidateQueries({ queryKey: ["bikes"] });
      await queryClient.invalidateQueries({ queryKey: ["gearLinking"] });
    },
  });
}

// Cache slow component scrapes by bike URL.
export function useExternalBikeComponents(bikeUrl: string | null): UseQueryResult<ExternalBikeComponent[]> {
  return useQuery({
    queryKey: ["bike-external-components", bikeUrl],
    queryFn: () => getExternalBikeComponents(bikeUrl ?? ""),
    enabled: bikeUrl !== null,
    staleTime: Infinity,
    // Report failed scrapes without automatic retries.
    retry: false,
  });
}

// Everything an archived bike leaves: the garage, the rides list, the service history and
// its totals, the pairing sheet and the pending rides archiving discarded.
async function refreshAfterArchiveChange(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
  await queryClient.invalidateQueries({ queryKey: ["bikes"] });
  await queryClient.invalidateQueries({ queryKey: ["gearLinking"] });
  await queryClient.invalidateQueries({ queryKey: ["rides"] });
  await queryClient.invalidateQueries({ queryKey: ["services"] });
  await queryClient.invalidateQueries({ queryKey: ["pendingRides"] });
}

// Archiving: the bike leaves the garage, keeping its whole history (ADR 0024).
export function useArchiveBike(): UseMutationResult<Bike, Error, number> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => archiveBike(id),
    onSuccess: () => refreshAfterArchiveChange(queryClient),
  });
}

// Back into use, from the archive.
export function useUnarchiveBike(): UseMutationResult<Bike, Error, number> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => unarchiveBike(id),
    onSuccess: () => refreshAfterArchiveChange(queryClient),
  });
}

// The irreversible act, offered nowhere but the archive.
export function useDeleteBikePermanently(): UseMutationResult<Bike, Error, number> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => deleteBikePermanently(id),
    onSuccess: async () => {
      await refreshAfterArchiveChange(queryClient);
      // The documents made from it survive it, but the list is read again all the same.
      await queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });
}
