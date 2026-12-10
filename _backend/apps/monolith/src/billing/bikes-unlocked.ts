// Strava's own queue: the rides an unlock assigns are Strava's, and its service cannot be called from here.
export const BIKES_UNLOCKED_QUEUE = 'strava-monolith-queue';
export const BIKES_UNLOCKED_JOB = 'bikes-unlocked';

export interface BikesUnlockedJob {
  userId: number;
  // The end of the Pro that locked bikes (ISO), or null when nothing was locked and nothing is announced.
  lockedSince: string | null;
}
