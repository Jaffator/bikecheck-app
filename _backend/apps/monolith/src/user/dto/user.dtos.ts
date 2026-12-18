import { ApiProperty } from '@nestjs/swagger';
import { tire_pressure_unit } from '@prisma/client';

import {
  IsEmail,
  IsString,
  MinLength,
  MaxLength,
  IsOptional,
  IsInt,
  IsPositive,
  IsBoolean,
  IsEnum,
  IsIn,
  ValidateIf,
} from 'class-validator';

// Every Hint there is; the list bounds what a client can write into users.hints_seen.
export const HINT_KEYS = [
  'tracked_actions',
  'tracked_action_detail',
  'unassigned_ride',
  'check_in',
  'setup',
  'reports',
  'sharing',
] as const;
export type HintKey = (typeof HINT_KEYS)[number];

// ------ DTOs for API ------
// CREATE
export class CreateUserDto {
  // Must have
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @ApiProperty({ example: 'John Doe' })
  name!: string;

  @IsEmail()
  @ApiProperty({ example: 'john.doe@example.com' })
  email!: string;

  // Optional
  @IsOptional()
  @IsString()
  @MinLength(8)
  @ApiProperty({ example: 'strongPassword123' })
  password?: string;

  @IsOptional()
  @IsString()
  googleId?: string;

  @IsOptional()
  @IsString()
  @ApiProperty({ example: 'en' })
  language?: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @ApiProperty({ example: 'John Doe' })
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  googleId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  @ApiProperty({ example: 'en' })
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  @ApiProperty({ example: 'czk' })
  currency?: string;

  @IsOptional()
  @IsPositive()
  @ApiProperty({ example: 70 })
  weight_kg?: number;

  @IsOptional()
  @IsString()
  @ApiProperty({ example: 'https://example.com/avatar.jpg' })
  avatar_url?: string;

  // Mutes push only; the notification row and the bell are unaffected.
  @IsOptional()
  @IsBoolean()
  @ApiProperty({ example: true })
  notifications_enabled?: boolean;

  // Bar or psi for tyre pressures, chosen once for the whole account (ADR 0029).
  // Not IsOptional: the column is never null, so only an absent field is let through.
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(tire_pressure_unit)
  @ApiProperty({ enum: tire_pressure_unit, example: tire_pressure_unit.bar })
  tire_pressure_unit?: tire_pressure_unit;

  // Not IsOptional: the column is never null, so only an absent field is let through.
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  @ApiProperty({ example: true })
  hints_enabled?: boolean;
}

export class HintKeyParamDto {
  @IsIn(HINT_KEYS)
  @ApiProperty({ enum: HINT_KEYS, example: 'tracked_actions' })
  key!: HintKey;
}

// What an account still holds, counted just before it is destroyed. Read by the delete
// dialog so the rider is told what disappears rather than asked to remember it.
export class AccountDeletionSummaryDto {
  @ApiProperty({ example: 3 })
  bikes!: number;
  @ApiProperty({ example: 412 })
  rides!: number;
  @ApiProperty({ example: 27 })
  services!: number;
  // Only the links that answer today: published and not revoked. A closed Report is
  // already unreachable, so counting it would overstate what the world loses.
  @ApiProperty({ example: 2 })
  publicReports!: number;
}

export class UserResponseDto {
  @ApiProperty({ example: 1 })
  id!: number;
  @ApiProperty({ example: 'John Doe' })
  name!: string;
  @ApiProperty()
  email!: string;
  @ApiProperty({ example: 'https://example.com/avatar.jpg', nullable: true })
  avatar_url!: string | null;
  @ApiProperty({ example: 'en', nullable: true })
  language!: string | null;
  @ApiProperty({ example: 'czk', nullable: true })
  currency!: string | null;
  @ApiProperty({ example: 70, nullable: true })
  weight_kg!: number | null;
  // Never null: the column defaults to bar, so every account reads in one unit.
  @ApiProperty({ enum: tire_pressure_unit, example: tire_pressure_unit.bar })
  tire_pressure_unit!: tire_pressure_unit;
  @ApiProperty({ example: true })
  is_active!: boolean;
  // Admins see what each AI answer cost; the guard on those routes reads the flag fresh.
  @ApiProperty({ example: false })
  is_admin!: boolean;
  // Whether a local password exists at all — the hash itself never leaves the server.
  // False for a Google account, which has nothing to change.
  @ApiProperty({ example: true })
  has_password!: boolean;
  // Null means never chosen, which the processor reads as on.
  @ApiProperty({ example: true, nullable: true })
  notifications_enabled!: boolean | null;
  // Set once the user completes the Strava OAuth flow. Null means not linked —
  // this is what the app reads to tell the two states apart.
  @ApiProperty({ example: '20678962', nullable: true })
  strava_athlete_id!: string | null;
  // Snapshot of the linked athlete, taken when the account was linked. Strava
  // returns no email, so these name the account instead of the athlete id.
  // Any of them can be null — Strava guarantees none.
  @ApiProperty({ example: 'Jaroslav', nullable: true })
  strava_firstname!: string | null;
  @ApiProperty({ example: 'Lufinka', nullable: true })
  strava_lastname!: string | null;
  @ApiProperty({ example: 'jlufinka', nullable: true })
  strava_username!: string | null;
  @ApiProperty({ example: 'https://dgalywyr863hv.cloudfront.net/pictures/athletes/.../large.jpg', nullable: true })
  strava_avatar_url!: string | null;
  // Last manual sync; null until the first. Drives "synced X ago" and the sync cooldown.
  @ApiProperty({ example: '2026-09-29T10:00:00Z', nullable: true })
  strava_last_sync_at!: Date | null;
  // Null shows the Welcome.
  @ApiProperty({ example: '2026-11-05T10:00:00Z', nullable: true })
  welcome_seen_at!: Date | null;
  @ApiProperty({ example: ['tracked_actions'], type: [String] })
  hints_seen!: string[];
  @ApiProperty({ example: true })
  hints_enabled!: boolean;
  @ApiProperty({ example: '2024-01-01T12:00:00Z' })
  last_login_at!: Date | null;
  @ApiProperty({ example: '2024-01-01T12:00:00Z' })
  created_at!: Date;
  @ApiProperty({ example: '2024-01-02T12:00:00Z' })
  updated_at!: Date;
}
