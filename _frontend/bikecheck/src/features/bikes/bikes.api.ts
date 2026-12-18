// Access bike endpoints through the shared authenticated API client.
import { apiFetch } from "@/api/client";
import type {
  Bike,
  BikeFormOptions,
  BikeSearchResult,
  CreateBikeInput,
  ExternalBikeComponent,
  ListedBike,
  PhotoToneReading,
  RiddenBike,
  UpdateBikeInput,
} from "./bikes.types";

// GET /bike — the garage, or the archive behind the Settings row. Same shape either way.
export async function getBikes(archived = false): Promise<ListedBike[]> {
  return apiFetch<ListedBike[]>(archived ? "/bike?archived=true" : "/bike");
}

// GET /bike/photo-tones — what each garage photo stands on; a bike without a readable photo is left out.
export async function getPhotoTones(): Promise<PhotoToneReading[]> {
  return apiFetch<PhotoToneReading[]>("/bike/photo-tones");
}

// GET /bike/:id — one bike by id.
export async function getBike(id: number): Promise<RiddenBike> {
  return apiFetch<RiddenBike>(`/bike/${id}`);
}

export async function getBikeFormOptions(): Promise<BikeFormOptions> {
  return apiFetch<BikeFormOptions>(`/bike/form-options`);
}

// GET /bike/external — scrapes bike specs from an external source.
export async function searchBikeExternal(bikeName: string, year: string): Promise<BikeSearchResult[]> {
  const query = new URLSearchParams({ bikeName, year });
  return apiFetch<BikeSearchResult[]>(`/bike/external?${query.toString()}`);
}

// GET /bike/external/family — scrapes the bikes filed under one collection.
export async function getExternalFamilyBikes(url: string): Promise<BikeSearchResult[]> {
  const query = new URLSearchParams({ url });
  return apiFetch<BikeSearchResult[]>(`/bike/external/family?${query.toString()}`);
}

// GET /bike/external/components — scrapes the component list of one bike.
export async function getExternalBikeComponents(bikeUrl: string): Promise<ExternalBikeComponent[]> {
  const query = new URLSearchParams({ bikeUrl });
  return apiFetch<ExternalBikeComponent[]>(`/bike/external/components?${query.toString()}`);
}

// Supply an extension when Capacitor images lack a filename.
const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

function uploadFilename(image: File): string {
  if (/\.[a-z0-9]+$/i.test(image.name)) return image.name;
  return `bike${EXTENSION_BY_TYPE[image.type] ?? ".jpg"}`;
}

// Submit bike data and optional device photo as multipart form data.
export async function createBike(input: CreateBikeInput): Promise<Bike> {
  const form = new FormData();
  form.append("data", JSON.stringify({ bike: input.bike, components: input.components }));
  if (input.image) {
    form.append("image", input.image, uploadFilename(input.image));
  }

  return apiFetch<Bike>("/bike/create", { method: "POST", body: form });
}

// PATCH /bike/:id - corrects a bike. Multipart, exactly like create: the fields as a JSON
// string beside the optional replacement photo, so text and photo save as one act.
export async function updateBike(input: UpdateBikeInput): Promise<Bike> {
  const form = new FormData();
  form.append("data", JSON.stringify(input.bike));
  if (input.image) {
    form.append("image", input.image, uploadFilename(input.image));
  }

  return apiFetch<Bike>(`/bike/${String(input.id)}`, { method: "PATCH", body: form });
}

// DELETE /bike/delsoft/:id — archives the bike. It leaves the garage and every total,
// keeps its whole history, and is unpaired from Strava for good (ADR 0024).
export async function archiveBike(id: number): Promise<Bike> {
  return apiFetch<Bike>(`/bike/delsoft/${id}`, { method: "DELETE" });
}

// POST /bike/unarchive/:id — back into use. The Strava gear is picked again by hand.
export async function unarchiveBike(id: number): Promise<Bike> {
  return apiFetch<Bike>(`/bike/unarchive/${id}`, { method: "POST" });
}

// DELETE /bike/delhard/:id — destroys the bike and everything belonging to it. The typed
// name guards this dialog only; the server refuses a bike that is not archived.
export async function deleteBikePermanently(id: number): Promise<Bike> {
  return apiFetch<Bike>(`/bike/delhard/${id}`, { method: "DELETE" });
}
