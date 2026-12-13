// Mirrors the backend LoginDto (auth/dto/auth.dtos.ts).
export interface LoginCredentials {
  email: string;
  password: string;
}

// Mirrors the backend CreateUserDto (user/dto/user.dtos.ts).
export interface RegisterCredentials {
  name: string;
  email: string;
  password: string;
  language: string;
}

// Mirrors the backend RegisterResponseDto (auth/dto/auth.dtos.ts): the address the
// Verification Email went to. No user - a placeholder has no profile, and no session.
export interface RegisterResponse {
  email: string;
}

// Mirrors the backend ResendVerificationDto (auth/dto/auth.dtos.ts): the address the
// Verification Email should go to once more.
export interface ResendVerificationPayload {
  email: string;
}

// Mirrors the backend VerifyEmailDto (auth/dto/auth.dtos.ts): the token the link in the
// Verification Email carries, handed back on a tap.
export interface VerifyEmailPayload {
  token: string;
}

// Mirrors the backend VerifyEmailResponseDto: the address that is now verified, so the
// login form can be opened with it already filled in. No user and no session.
export interface VerifyEmailResponse {
  email: string;
}

export interface GoogleTokenCredentials {
  idToken: string;
}

// Mirrors the backend ChangePasswordDto (auth/dto/auth.dtos.ts).
export interface ChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
}

// Mirrors the backend tire_pressure_unit enum. Tyres are read in this unit; suspension is
// always psi (ADR 0029).
export const TIRE_PRESSURE_UNITS = ["bar", "psi"] as const;
export type TirePressureUnit = (typeof TIRE_PRESSURE_UNITS)[number];

// Mirrors UpdateUserDto; the backend ignores undefined fields.
export interface UpdateUserPayload {
  name?: string;
  language?: string;
  currency?: string;
  weight_kg?: number;
  avatar_url?: string;
  notifications_enabled?: boolean;
  tire_pressure_unit?: TirePressureUnit;
  hints_enabled?: boolean;
}

// Mirrors UserResponseDto with JSON dates represented as ISO strings.
export interface User {
  id: number;
  name: string;
  email: string;
  avatar_url: string | null;
  language: string | null;
  currency: string | null;
  weight_kg: number | null;
  // Never null: the account defaults to bar.
  tire_pressure_unit: TirePressureUnit;
  is_active: boolean;
  // Admins see tokens and approximate CZK under each AI answer.
  is_admin: boolean;
  // Whether a local password exists; false for a Google account, which has none to change.
  has_password: boolean;
  // Push only; null means never chosen, which the backend reads as on.
  notifications_enabled: boolean | null;
  // Set once the Strava OAuth flow completes. Null means not linked.
  strava_athlete_id: string | null;
  // Optional linked-athlete snapshot cleared when Strava disconnects.
  strava_firstname: string | null;
  strava_lastname: string | null;
  strava_username: string | null;
  strava_avatar_url: string | null;
  // Moved by an on-demand sync only, never by the webhook. Null until the first one.
  strava_last_sync_at: string | null;
  // Null shows the Welcome.
  welcome_seen_at: string | null;
  hints_seen: string[];
  hints_enabled: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

// Mirrors AccountDeletionSummaryDto. What the account still holds, read out by the delete
// dialog before the rider confirms.
export interface AccountDeletionSummary {
  bikes: number;
  rides: number;
  services: number;
  // Published, unrevoked Share Links - the ones that stop answering the moment the account
  // is gone.
  publicReports: number;
}
