// Mirrors the backend gear-linking DTOs (monolith strava/dto/*).
import type { BikeWoreOff } from "@/features/rides/rides.types";

// A bike as Strava knows it. The id is the gear id ("b1234567").
export interface StravaBike {
  id: string;
  name: string;
}

// BikeCheck bike fields required by the linking screen.
export interface GearLinkingBike {
  id: number;
  strava_gear_id: string | null;
  bikename: string | null;
  bike_brand: string;
  bike_model: string | null;
  year: number | null;
}

// Mirrors ResponseUnmatchedStravaGearDto.
export interface GearLinkingData {
  user_id: number;
  athlete_id: number;
  strava_bikes: StravaBike[];
  bikecheck_bikes: GearLinkingBike[];
}

// GearLinkDto row; null gear id unpairs the bike while retaining existing rides.
export interface GearLink {
  stravaBikeId: string | null;
  // Only the gear list knows what Strava calls the gear, so the name is sent along with
  // the pairing and stored on the bike. Null when unpairing.
  stravaBikeName: string | null;
  bikecheckBikeId: number;
}

// Pending Strava ride whose BigInt activity id remains a precision-safe string.
export interface PendingRide {
  activity_id: string;
  gear_id: string | null;
  started_at: string;
  // Strava ride title; older empty values fall back to the date.
  name: string;
  // Strava's simplified route, encoded. Null for rides recorded without GPS.
  summary_polyline: string | null;
  // Strava's sport type, e.g. "MountainBikeRide"; null where Strava sent none.
  sport_type: string | null;
  // Strava shows it only to its rider; marked in the lists, not hidden.
  is_private: boolean;
  distance_km: number;
  duration_min: number;
  elevation_up_m: number;
  // Null for rows parked before the import kept the figure.
  elevation_down_m: number | null;
  speed_avg: number | null;
  max_speed_kmh: number | null;
  created_at: string;
  // What it would wear off each active bike, so the drawer previews the picked one before saving.
  wore_off_by_bike: BikeWoreOff[];
  // The Locked Bike whose gear it came on; it lands there on unlock and cannot be assigned meanwhile.
  waiting_for_bike_id: number | null;
}

// Mirrors ResponseResolvePendingActivityDto: the ride the pending one became.
export interface ResolvedPendingRide {
  success: boolean;
  rideId: number;
}

// Mirrors ResponseStravaSyncDto; queued rides land a few seconds later, not in the response.
export interface StravaSyncResult {
  queued: number;
  synced_at: string;
}

// Joins available athlete name parts or returns null for a username fallback.
export function stravaDisplayName(user: { strava_firstname: string | null; strava_lastname: string | null }): string | null {
  const name = [user.strava_firstname, user.strava_lastname].filter(Boolean).join(" ").trim();
  return name.length > 0 ? name : null;
}
