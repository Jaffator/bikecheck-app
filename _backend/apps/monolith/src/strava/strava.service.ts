import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type strava_pending_activities } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { RideService } from '../ride/ride.service';
import { BillingService } from '../billing/billing.service';
import {
  BRAKE_PAD_PART,
  carried,
  DRIVETRAIN_PARTS,
  mountedPartsWhere,
  SUSPENSION_PARTS,
  type WearRide,
} from '../service-tracking/ride-wear';
import type { StravaBike, StravaGearResponse } from '@contracts/strava-gear.contract';
import type { StravaReturnTo } from '@contracts/strava-oauth.contract';
import type { PendingActivities } from '../notification/notification-types.config';
import axios from 'axios';
import { ResponseUnmatchedStravaGearDto } from './dto/response-strava-unmatched-gear.dto';
import { ResponsePendingStravaDto } from './dto/response-pending-strava.dto';
import { ResponseCheckInPendingDto } from '../ride/dto/response-ride.dto';
import {
  analysisOf,
  isPrivateActivity,
  routeOfAnalysis,
  toCheckInPendingDto,
  toPendingDto,
  waitingBikeOf,
} from './pending-activity';
import { unlinkStravaAthlete } from './unlink-strava-athlete';
import { ResponseStravaAuthorizeUrlDto } from './dto/response-strava-authorize-url.dto';
import { GearLinkDto } from './dto/link-strava-gear.dto';
import { ResponseStravaSyncDto } from './dto/response-strava-sync.dto';

// Strava's API limits are per app, shared by every user, so a user may sync this often at most.
const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
// The window starts at the last sync; this caps how far back a first or late sync walks.
const SYNC_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000;
// The longest Strava Data may be cached (policy §6.2).
const STRAVA_CACHE_MS = 7 * 24 * 60 * 60 * 1000;

interface SplitMetricEntry {
  distance: number;
  elapsed_time: number;
  elevation_difference: number;
  moving_time: number;
  split: number;
  average_speed: number;
  average_grade_adjusted_speed: number;
  average_heartrate: number;
  pace_zone: number;
}

export interface StravaActivityData {
  activity_id: number;
  athleteid: number;
  gearid: string | null;
  analyzedData: {
    rawJson: any;
    started_at: string;
    name: string;
    summary_polyline: string | null;
    suspension_minutes: number;
    health_index_brake_pad: number;
    // Absent on analyses parked as pending before descent time was kept.
    descent_min?: number;
    drivetrain_km: number;
    distance_km: number;
    duration_min: number;
    elevation_up_m: number;
    elevation_down_m: number;
    speed_avg: number;
    max_speed_kmh: number;
  };
}

type SplitsMetric = Record<string, SplitMetricEntry>;

function getKslopeDH(slopePercent: number): number {
  if (slopePercent < 3) return 1;
  if (slopePercent < 8) return 1.2;
  if (slopePercent < 12) return 1.5;
  return 2;
}

function getKslopeUP(slopePercent: number): number {
  if (slopePercent >= 0 && slopePercent < 3) return 1;
  if (slopePercent < 6) return 1.2;
  if (slopePercent < 10) return 1.5;
  if (slopePercent >= 10) return 2;
  return 0;
}

@Injectable()
export class StravaEventsService {
  constructor(
    @InjectPinoLogger(StravaEventsService.name) private readonly logger: PinoLogger,
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly serviceTracking: ServiceTrackingService,
    private readonly rides: RideService,
    private readonly billing: BillingService,
  ) {}

  /**
   * Asks strava-service for an authorize URL for the logged-in user. The user id
   * is only ever passed over the internal call — the URL itself carries a random
   * state, so nothing the browser can edit identifies the account.
   */
  async buildAuthorizeUrl(userId: number, returnTo: StravaReturnTo): Promise<ResponseStravaAuthorizeUrlDto> {
    try {
      const response = await axios.post<ResponseStravaAuthorizeUrlDto>(
        `${process.env.STRAVA_SERVICE_URL}/strava/oauth-state`,
        { userId, returnTo },
        {
          headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET },
          timeout: 5000,
        },
      );
      return { url: response.data.url };
    } catch (error) {
      throw new Error(`Failed to start Strava authorization: ${(error as Error).message}`);
    }
  }

  /**
   * Unlinks the user's Strava account. strava-service owns the tokens, the raw
   * activities and the revoke call, so it does that half; the user row here is what the frontend
   * reads to know whether an account is linked, so it is cleared afterwards.
   * Gear ids go too, so reconnecting means pairing the bikes again.
   */
  async disconnect(userId: number): Promise<void> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { strava_athlete_id: true },
    });

    if (!user?.strava_athlete_id) {
      throw new NotFoundException('No Strava account is linked to this user');
    }

    try {
      await unlinkStravaAthlete(Number(user.strava_athlete_id));
    } catch (error) {
      throw new Error(`Failed to disconnect Strava: ${(error as Error).message}`, { cause: error });
    }

    await this.clearStravaLink(userId);

    this.logger.info({ custom: true, userId, athleteId: user.strava_athlete_id }, 'Strava account unlinked');
  }

  // The user withdrew access on Strava; strava-service has already dropped its tokens and raw activities.
  async stravaDeauthorized(data: { athleteId: number }): Promise<void> {
    const user = await this.prisma.users.findFirst({
      where: { strava_athlete_id: String(data.athleteId) },
      select: { id: true },
    });
    if (!user) return;

    await this.clearStravaLink(user.id);
    this.logger.info({ custom: true, userId: user.id, athleteId: data.athleteId }, 'Strava access revoked on Strava');
  }

  // Strava's copies go with the link, the route too; km, time and wear stay as the app's own record (#378).
  private async clearStravaLink(userId: number): Promise<void> {
    // One transaction, so a failure midway leaves the link either whole or gone.
    await this.prisma.$transaction(async (tx) => {
      await tx.strava_pending_activities.deleteMany({ where: { user_id: userId } });
      // Ride notifications carry the km and time Strava sent.
      await tx.notifications.deleteMany({
        where: { user_id: userId, type: { in: ['strava_activity_saved', 'strava_activity_unassigned'] } },
      });
      // The activity id stays, so a reconnect can tell the rides apart and fetch their routes again.
      await tx.rides.updateMany({ where: { user_id: userId }, data: { summary_polyline: null, is_private: false } });
      await tx.bikes.updateMany({ where: { user_id: userId }, data: { strava_gear_id: null, strava_name: null } });
      await tx.users.update({
        where: { id: userId },
        data: {
          strava_athlete_id: null,
          strava_firstname: null,
          strava_lastname: null,
          strava_username: null,
          strava_avatar_url: null,
          strava_last_sync_at: null,
        },
      });
    });
    // Written after the cleanup, or it would be swept away with the ride notifications.
    await this.notificationService.create({ userId, type: 'strava_disconnected' });
  }

  async listUnmatchedStravaGear(userId: number): Promise<ResponseUnmatchedStravaGearDto> {
    // Resolve athleteId from the logged-in user, never trust it from the FE (IDOR).
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { strava_athlete_id: true },
    });

    // is_deleted is nullable, so rows written before the flag existed hold null:
    // "not: true" keeps those while still excluding the deleted ones.
    const bikes = await this.prisma.bikes.findMany({
      where: { user_id: userId, is_deleted: { not: true } },
    });
    if (!user?.strava_athlete_id) throw new Error('User has no linked Strava account');
    console.log('RESPONSEEEEEEEEEEEEEEE', `${process.env.STRAVA_SERVICE_URL}/strava/gear/${user.strava_athlete_id}`);

    try {
      const response = await axios.get<StravaGearResponse>(
        `${process.env.STRAVA_SERVICE_URL}/strava/gear/${user.strava_athlete_id}`,
        {
          headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET },
          timeout: 5000,
        },
      );
      // This is the only call that knows what Strava calls each gear, so it is where a
      // bike paired before the name was stored gets it filled in.
      await this.backfillGearNames(bikes, response.data.bikes);

      const unmatchedGear: ResponseUnmatchedStravaGearDto = {
        user_id: userId,
        athlete_id: response.data.athlete_id,
        strava_bikes: response.data.bikes,
        bikecheck_bikes: bikes.map((bike) => ({
          id: bike.id,
          strava_gear_id: bike.strava_gear_id,
          bikename: bike.bikename,
          bike_brand: bike.bike_brand,
          bike_model: bike.bike_model,
          year: bike.year,
        })),
      };

      return unmatchedGear;
    } catch (error) {
      // Axios puts the status line in message and the service's own answer in
      // response.data — without the latter a 401 from the guard and a Strava
      // token failure look identical.
      if (axios.isAxiosError(error)) {
        this.logger.error(
          {
            custom: true,
            userId,
            athleteId: user.strava_athlete_id,
            status: error.response?.status,
            body: error.response?.data,
            code: error.code,
          },
          'Failed to fetch gear from strava-service',
        );
      } else {
        this.logger.error({ custom: true, userId, err: error }, 'Failed to fetch gear from strava-service');
      }
      throw new Error(`Failed to fetch gear from strava-service: ${(error as Error).message}`);
    }
  }

  /**
   * Stores the Strava gear name on bikes paired before the name was kept, so the bike
   * detail can read the gear by name rather than by id.
   */
  private async backfillGearNames(
    bikes: { id: number; strava_gear_id: string | null; strava_name: string | null }[],
    gear: StravaBike[],
  ): Promise<void> {
    const nameById = new Map(gear.map((item) => [item.id, item.name]));

    const stale = bikes.filter((bike) => {
      if (!bike.strava_gear_id) return false;
      const name = nameById.get(bike.strava_gear_id);
      return name !== undefined && name !== bike.strava_name;
    });
    if (stale.length === 0) return;

    // Cosmetic, so a failure here must never cost the caller its gear list.
    try {
      await this.prisma.$transaction(
        stale.map((bike) =>
          this.prisma.bikes.update({
            where: { id: bike.id },
            data: { strava_name: nameById.get(bike.strava_gear_id as string) },
          }),
        ),
      );
    } catch (error) {
      this.logger.error({ custom: true, err: error }, 'Failed to backfill Strava gear names');
    }
  }

  /**
   * Links Strava bikes (gear ids) to the user's BikeCheck bikes in one transaction.
   */
  async linkStravaGear(userId: number, links: GearLinkDto[]): Promise<void> {
    // Interactive transaction so that throwing inside the callback rolls back
    // every update (all-or-nothing).
    await this.prisma.$transaction(async (tx) => {
      let updatedCount = 0;
      for (const link of links) {
        // Scope by user_id so a user can never link a bike they don't own (IDOR).
        const result = await tx.bikes.updateMany({
          where: { id: link.bikecheckBikeId, user_id: userId },
          // The name is only meaningful while the gear is attached, so unpairing clears it.
          data: {
            strava_gear_id: link.stravaBikeId ?? null,
            strava_name: link.stravaBikeId === null ? null : (link.stravaBikeName ?? null),
          },
        });
        updatedCount += result.count;
      }

      // Every link must have updated exactly one bike; otherwise some bike id
      // didn't exist or didn't belong to the user -> roll back the whole batch.
      if (updatedCount !== links.length) {
        this.logger.error({ custom: true, userId, links }, 'Failed to link Strava gear: not all bikes were updated');
        throw new NotFoundException('One or more bikes were not found for this user');
      }
    });
    await this.resolvePendingActivity_with_GearId(userId);
  }

  /**
   * Create analyze data from Strava activity.
   */
  async analyzeStravaData(stravaData: any): Promise<StravaActivityData> {
    const splitObj = stravaData.splits_metric as SplitsMetric;
    const user = await this.prisma.users.findFirst({
      where: { strava_athlete_id: String(stravaData.athlete.id) },
      select: { weight_kg: true },
    });
    const riderWeight = user?.weight_kg;
    const parameters = {
      kweight: Number(((riderWeight ?? 75) / 75).toFixed(2)),
      ksuspensionDown: 1,
      ksuspension: 0.2,
    };

    // Declare variables to store results
    let health_index_brake_pad = 0;
    let descent_seconds = 0;
    let suspension_minutes = 0;
    let drivetrain_meters = 0;
    let total_elevation_loss = 0;

    // Anylyze splits data
    for (const key in splitObj) {
      const split = splitObj[key];
      const slopeSigned = split.distance ? (split.elevation_difference / split.distance) * 100 : 0;

      /*
        ------ Brake Wear index ------
        for moving downhill
       */
      if (slopeSigned < 0) {
        total_elevation_loss += Math.abs(split.elevation_difference);
        const slopePercentDown = Number(Math.abs(slopeSigned).toFixed(2));
        const splitIndexWear = split.elevation_difference * getKslopeDH(slopePercentDown) * parameters.kweight;
        health_index_brake_pad += Math.abs(splitIndexWear);
        descent_seconds += split.moving_time;
      }

      /*
      ------ Suspension Time ------
      */
      if (slopeSigned < 0) {
        // Downhill
        suspension_minutes += split.moving_time * parameters.ksuspensionDown;
      } else {
        // Flat or uphill
        suspension_minutes += Math.round(split.moving_time * parameters.ksuspension);
      }

      /*
      ------ Drivetrain Meters ------ 
      flat or uphill
       */
      if (slopeSigned >= 0) {
        // Uphill
        const slopePercentUP = Number(Math.abs(slopeSigned).toFixed(2));
        const drivetrainMeters = split.distance * getKslopeUP(slopePercentUP);
        drivetrain_meters += drivetrainMeters;
      }
    }
    const analyzedStravaData: StravaActivityData = {
      activity_id: stravaData.id,
      athleteid: stravaData.athlete.id,
      gearid: stravaData.gear?.id ?? null,
      analyzedData: {
        rawJson: stravaData,
        started_at: stravaData.start_date,
        name: stravaData.name,
        summary_polyline: stravaData.map?.summary_polyline ?? null,
        suspension_minutes: Math.floor(suspension_minutes / 60),
        health_index_brake_pad: Math.floor(health_index_brake_pad),
        descent_min: Math.round(descent_seconds / 60),
        drivetrain_km: Math.floor(drivetrain_meters / 1000),
        distance_km: Math.floor(stravaData.distance / 1000),
        duration_min: Math.floor(stravaData.moving_time / 60),
        elevation_up_m: Math.floor(stravaData.total_elevation_gain),
        elevation_down_m: Math.floor(total_elevation_loss),
        speed_avg: Number((stravaData.average_speed * 3.6).toFixed(2)),
        max_speed_kmh: Number((stravaData.max_speed * 3.6).toFixed(2)),
      },
    };
    return analyzedStravaData;
  }
  /**
   * Orchestrator: resolves user + bike from Strava data,
   * then either parks the activity as pending or saves it directly.
   */
  async saveAnalyzedData(data: StravaActivityData): Promise<{ message: string } | void> {
    // Lookup user and bike by Strava IDs
    const user = await this.prisma.users.findFirst({
      where: { strava_athlete_id: String(data.athleteid) },
      select: { id: true, language: true },
    });
    if (!user) throw new Error('User not found for Strava athlete ID: ' + data.athleteid);

    // An update webhook for a dismissed ride must not bring it back, as a ride or as an ask.
    if (await this.isDismissed(data.activity_id)) return { message: 'Dismissed activity, skipped' };

    // A ride already saved stays on its bike: the owner may have moved it off Strava's gear.
    const saved = await this.prisma.rides.findUnique({
      where: { activity_strava_id: BigInt(data.activity_id) },
      select: { bike_id: true },
    });
    const bike = saved
      ? { id: saved.bike_id }
      : data.gearid
        ? await this.prisma.bikes.findFirst({
            // An Archived Bike collects nothing. Archiving clears the gear id anyway, so
            // this only guards a row archived by some other route (ADR 0024).
            where: { strava_gear_id: data.gearid, user_id: user.id, is_deleted: { not: true } },
            select: { id: true },
          })
        : null;

    // A new ride on a Locked Bike's gear waits, gear kept, until the bike unlocks.
    const waitsForUnlock = !saved && bike !== null && (await this.billing.lockedBikeIds(user.id)).includes(bike.id);
    const bikeId = bike && !waitsForUnlock ? Number(bike.id) : null;
    console.log('Resolved bikeId:', bikeId, 'for gearId:', data.gearid); // --- IGNORE ---
    // Bike not linked in BikeCheck — save activity to pending table
    if (bikeId === null) {
      await this.parkPending(user.id, data);
      // Nothing to pick: the bike is known, only locked.
      if (waitsForUnlock) return { message: 'Locked bike, activity waits for its unlock' };

      // Whether Strava sent no gear at all or gear that matches no bike here, the
      // user is left with the same job: say which bike it was. One notification
      // covers both — riders are not expected to keep gear tidy on Strava's side.
      // No dedup key: every ride is its own event and gets its own ask.
      await this.notificationService.create({
        userId: user.id,
        type: 'strava_activity_unassigned',
        payload: {
          activityId: String(data.activity_id),
          km: Math.round(data.analyzedData.distance_km),
          elevationM: Math.round(data.analyzedData.elevation_up_m),
          ...(data.gearid ? { gearId: data.gearid } : {}),
        },
        // Strava sends both "create" and "update" for the same ride, and can redeliver
        // either. The badge counts these, so the ask has to be one row per ride.
        dedupKey: `unassigned:${data.activity_id}`,
      });
      return { message: 'Not linked bike, activity saved to pending' };
    } else if (bikeId && user) {
      const result = await this.saveRide(bikeId, user.id, data.activity_id, data.analyzedData);
      // The ride has just moved every accumulator on the bike, so the readings that grew
      // with it are announced now. A re-sync runs this too: it moves nothing across a
      // band, so it announces nothing.
      await this.serviceTracking.evaluateBike(bikeId, user.id);
      // Only a ride the user has not been told about yet. An update webhook or a
      // re-sync runs the same upsert, and announcing those would report news
      // that already happened.
      if (result.isNew) {
        const bikeRow = await this.prisma.bikes.findUnique({
          where: { id: bikeId },
          select: { bike_brand: true, bike_model: true, year: true },
        });
        await this.notificationService.create({
          userId: user.id,
          type: 'strava_activity_saved',
          payload: {
            bikeId,
            // What the route opens the ride by: rides are keyed on the Strava activity,
            // and the row id is not known to the client until the list has loaded.
            activityId: String(data.activity_id),
            km: Math.round(data.analyzedData.distance_km),
            elevationM: Math.round(data.analyzedData.elevation_up_m),
            bikeName: bikeRow ? [bikeRow.bike_brand, bikeRow.bike_model, bikeRow.year].filter(Boolean).join(' ') : '',
          },
        });
      }
      return { message: result.message };
    }
  }

  // Strava can send both "create" and "update" for one activity, or redeliver a webhook, so this upserts.
  private async parkPending(userId: number, data: StravaActivityData): Promise<void> {
    await this.prisma.strava_pending_activities.upsert({
      where: { activity_id: data.activity_id },
      create: {
        activity_id: data.activity_id,
        user_id: userId,
        gear_id: data.gearid,
        analyzed_data: data.analyzedData,
        analyzed_at: new Date(),
      },
      update: {
        gear_id: data.gearid,
        analyzed_data: data.analyzedData,
        analyzed_at: new Date(),
      },
    });
  }

  // Dismissed = resolved in Pending without ever becoming a ride.
  private async isDismissed(activityId: number): Promise<boolean> {
    const pending = await this.prisma.strava_pending_activities.findUnique({
      where: { activity_id: activityId },
      select: { resolved_at: true },
    });
    if (!pending?.resolved_at) return false;
    const ride = await this.prisma.rides.findUnique({
      where: { activity_strava_id: BigInt(activityId) },
      select: { id: true },
    });
    return ride === null;
  }

  /**
   * The user's unresolved pending activities, newest first, each with its wear on every bike.
   */
  async listPendingActivities(userId: number): Promise<ResponseCheckInPendingDto[]> {
    const pending = await this.prisma.strava_pending_activities.findMany({
      // Every unresolved ride, with or without a gear id: a gear that matches no
      // bike here leaves the user the same job as no gear at all, and the sheet
      // answers both the same way.
      where: { user_id: userId, resolved_at: null },
      orderBy: { created_at: 'desc' },
    });
    // The list polls, so an empty one skips the garage read.
    if (pending.length === 0) return [];
    const available = await this.withAnalyses(pending);
    const [preview, lockedGear] = await Promise.all([
      this.serviceTracking.getWearPreview(userId),
      this.billing.lockedGear(userId),
    ]);
    return available.map((row) => toCheckInPendingDto(row, preview, waitingBikeOf(row, lockedGear)));
  }

  /**
   * One pending activity, addressed the way a notification addresses it.
   */
  async getPendingActivity(userId: number, activityId: bigint): Promise<ResponsePendingStravaDto> {
    const pending = await this.findAnalyzedPending(userId, activityId);
    return toPendingDto(pending);
  }

  // Unresolved and with its payload, fetched again from Strava if the cache was purged.
  private async findAnalyzedPending(userId: number, activityId: bigint): Promise<strava_pending_activities> {
    const pending = await this.prisma.strava_pending_activities.findFirst({
      where: { user_id: userId, activity_id: activityId, resolved_at: null },
    });
    const analyzed = pending ? await this.withAnalysis(pending) : null;
    if (!analyzed) throw new NotFoundException('Pending activity not found');
    return analyzed;
  }

  // Rows Strava no longer gives (deleted, made private, access gone) drop out.
  private async withAnalyses(rows: strava_pending_activities[]): Promise<strava_pending_activities[]> {
    const analyzed: strava_pending_activities[] = [];
    for (const row of rows) {
      const one = await this.withAnalysis(row);
      if (one) analyzed.push(one);
    }
    return analyzed;
  }

  // Past the 7-day cache the payload is gone (policy §6.2); Strava is asked again and the copy kept 7 more days.
  private async withAnalysis(row: strava_pending_activities): Promise<strava_pending_activities | null> {
    if (row.analyzed_data !== null) return row;
    try {
      const user = await this.prisma.users.findUnique({ where: { id: row.user_id }, select: { strava_athlete_id: true } });
      if (!user?.strava_athlete_id) return null;
      const activity = await this.getFromStravaService(`/strava/activity/${user.strava_athlete_id}/${row.activity_id}`);
      const { analyzedData } = await this.analyzeStravaData(activity);
      return await this.prisma.strava_pending_activities.update({
        where: { id: row.id },
        data: { analyzed_data: analyzedData, analyzed_at: new Date() },
      });
    } catch (error) {
      this.logger.warn({ err: error, activityId: String(row.activity_id) }, 'Pending ride not fetched again from Strava');
      if (axios.isAxiosError(error) && error.response?.status === 404) await this.dropGonePending(row);
      return null;
    }
  }

  // Deleted or private on Strava: resolved like a dismissed ride, so it is no longer asked for on every poll.
  private async dropGonePending(row: strava_pending_activities): Promise<void> {
    await this.prisma.strava_pending_activities.update({ where: { id: row.id }, data: { resolved_at: new Date() } });
    await this.notificationService.resolveActivityAsk(row.user_id, String(row.activity_id));
  }

  /** Drops every pending payload cached longer than 7 days (policy §6.2); the rows stay for dedupe. */
  async purgeStaleAnalyses(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.strava_pending_activities.updateMany({
      where: { analyzed_at: { lt: new Date(now.getTime() - STRAVA_CACHE_MS) } },
      data: { analyzed_data: Prisma.DbNull, analyzed_at: null },
    });
    this.logger.info({ custom: true, count }, 'Stale pending Strava payloads purged');
    return count;
  }

  /**
   * Takes a ride the user did not ride on their own bike out of Pending for good. No ride is
   * created; the resolved row stays so a later webhook or sync does not bring it back.
   */
  async dismissPendingActivity(userId: number, activityId: bigint): Promise<void> {
    const pending = await this.prisma.strava_pending_activities.findFirst({
      where: { user_id: userId, activity_id: activityId, resolved_at: null },
    });
    if (!pending) throw new NotFoundException('Pending activity not found');

    await this.prisma.strava_pending_activities.update({
      where: { id: pending.id },
      data: { resolved_at: new Date() },
    });
    await this.notificationService.resolveActivityAsk(userId, String(pending.activity_id));
  }

  /**
   * Queues unseen Strava rides since the last sync (max 60 days), once per cooldown.
   * They arrive through the webhook pipeline, so this returns only how many.
   */
  async syncFromStrava(userId: number): Promise<ResponseStravaSyncDto> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { strava_athlete_id: true, strava_last_sync_at: true },
    });
    if (!user?.strava_athlete_id) throw new NotFoundException('No Strava account is linked to this user');

    const now = new Date();
    if (user.strava_last_sync_at && now.getTime() - user.strava_last_sync_at.getTime() < SYNC_COOLDOWN_MS) {
      throw new HttpException('Strava sync is cooling down', HttpStatus.TOO_MANY_REQUESTS);
    }

    const athleteId = Number(user.strava_athlete_id);
    const windowStart = Math.max(now.getTime() - SYNC_LOOKBACK_MS, user.strava_last_sync_at?.getTime() ?? 0);
    let missing: number[];
    try {
      const listed = await this.postToStravaService<{ activityIds: number[] }>('/strava/sync/list', {
        athleteId,
        after: Math.floor(windowStart / 1000),
      });
      missing = await this.findUnseenActivityIds(listed.activityIds);
      if (missing.length > 0) {
        await this.postToStravaService('/strava/sync/enqueue', { athleteId, activityIds: missing });
      }
    } catch (error) {
      throw new Error(`Failed to sync Strava: ${(error as Error).message}`);
    }

    // Only a sync that reached Strava starts the cooldown, so a failed one can be retried.
    await this.prisma.users.update({ where: { id: userId }, data: { strava_last_sync_at: now } });
    return { queued: missing.length, synced_at: now };
  }

  // Resolved pending rows count as seen, so a dismissed ride is never queued again.
  private async findUnseenActivityIds(activityIds: number[]): Promise<number[]> {
    if (activityIds.length === 0) return [];
    const ids = activityIds.map((id) => BigInt(id));
    const [rides, pending] = await Promise.all([
      this.prisma.rides.findMany({
        where: { activity_strava_id: { in: ids } },
        select: { activity_strava_id: true },
      }),
      this.prisma.strava_pending_activities.findMany({
        where: { activity_id: { in: ids } },
        select: { activity_id: true },
      }),
    ]);
    const seen = new Set([
      ...rides.map((ride) => String(ride.activity_strava_id)),
      ...pending.map((row) => String(row.activity_id)),
    ]);
    return activityIds.filter((id) => !seen.has(String(id)));
  }

  private async postToStravaService<T>(path: string, body: object): Promise<T> {
    const response = await axios.post<T>(`${process.env.STRAVA_SERVICE_URL}${path}`, body, {
      headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET },
      timeout: 15000,
    });
    return response.data;
  }

  private async getFromStravaService<T>(path: string): Promise<T> {
    const response = await axios.get<T>(`${process.env.STRAVA_SERVICE_URL}${path}`, {
      headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET },
      timeout: 15000,
    });
    return response.data;
  }

  /**
   * Resolves pending activities that have no Strava gearId.
   * - If activityId is provided: assigns a single activity to the given bike.
   * - If activityId is omitted: assigns ALL pending activities without gearId to the given bike.
   * Returns the ride the one activity became; null after a backfill of all.
   */
  async resolvePendingActivities_noGear(params: PendingActivities & { activityId: bigint }): Promise<number>;
  async resolvePendingActivities_noGear(params: PendingActivities): Promise<number | null>;
  async resolvePendingActivities_noGear(params: PendingActivities): Promise<number | null> {
    await this.billing.refuseLockedBike(params.bikeId, params.userId);
    let rideId: number | null = null;
    if (params.activityId) {
      // Resolve only one selected activity
      // No gear_id filter: the user assigns the ride by hand either way, and a
      // ride parked against unknown gear is exactly one of the cases this is
      // for.
      const pending = await this.findAnalyzedPending(params.userId, params.activityId);

      rideId = await this.saveFromPending(params.bikeId, pending);
      await this.prisma.strava_pending_activities.update({
        where: { id: pending.id },
        data: { resolved_at: new Date() },
      });
      // Only this activity's question has been answered.
      await this.notificationService.resolveActivityAsk(params.userId, String(pending.activity_id));
    } else {
      // Resolve all activities with no gearID
      const pending = await this.prisma.strava_pending_activities.findMany({
        where: { user_id: params.userId, gear_id: null, resolved_at: null },
      });
      for (const activity of await this.withAnalyses(pending)) {
        await this.saveFromPending(params.bikeId, activity);
        await this.prisma.strava_pending_activities.update({
          where: { id: activity.id },
          data: { resolved_at: new Date() },
        });
        // Every activity carries its own notification, so each has to be closed
        // on its own rather than by one shared key.
        await this.notificationService.resolveActivityAsk(params.userId, String(activity.activity_id));
      }
    }

    // Once, after the whole backfill rather than after each ride in it: the owner is told
    // where the bike stands now, not about every threshold it passed on the way.
    await this.serviceTracking.evaluateBike(params.bikeId, params.userId);
    return rideId;
  }
  /**
   * Called when user links a Strava gear to a BikeCheck bike in settings, and when bikes unlock.
   * Matches all unresolved pending activities by gearId and saves them, in ride order; returns how many.
   */
  async resolvePendingActivity_with_GearId(userId: number): Promise<number> {
    const unresolved = await this.prisma.strava_pending_activities.findMany({
      where: { user_id: userId, resolved_at: null },
    });

    // Nothing to resolve -> skip the extra query and loops.
    if (unresolved.length === 0) return 0;
    const pending = byRideOrder(await this.withAnalyses(unresolved));

    // A Locked Bike's rides keep waiting.
    const locked = await this.billing.lockedBikeIds(userId);
    const bikes = await this.prisma.bikes.findMany({
      where: { user_id: userId, is_deleted: { not: true }, id: { notIn: locked } },
      select: { strava_gear_id: true, id: true },
    });

    // Try to solve all pending activities with matching gearID
    const touched: number[] = [];
    for (const bike of bikes) {
      if (!bike.strava_gear_id) continue;

      for (const activity of pending) {
        if (activity.gear_id === bike.strava_gear_id) {
          await this.saveFromPending(bike.id, activity);
          await this.prisma.strava_pending_activities.update({
            where: { id: activity.id },
            data: { resolved_at: new Date() },
          });
          // Linking the gear answers the ask for every ride that was waiting on
          // it, one notification per ride.
          await this.notificationService.resolveActivityAsk(userId, String(activity.activity_id));
          touched.push(bike.id);
        }
      }
    }

    // Linking gear can backfill a season onto several bikes at once. Each is evaluated
    // once, at the end, so each says where it stands rather than how it got there.
    await this.serviceTracking.evaluateBikes(touched, userId);
    return touched.length;
  }

  private async saveFromPending(bikeId: number, pending: strava_pending_activities): Promise<number> {
    const { rideId } = await this.saveRide(bikeId, pending.user_id, Number(pending.activity_id), analysisOf(pending));
    return rideId;
  }

  /**
   * Persists a single ride and updates component wear counters.
   * Used by both saveAnalyzedData (live) and resolvePendingActivities (backfill).
   */
  private async saveRide(
    bikeId: number,
    userId: number,
    activityId: number,
    analyzedData: StravaActivityData['analyzedData'],
  ): Promise<{ message: string; isNew: boolean; rideId: number }> {
    // Fetch existing ride to compute diff and avoid double-counting on re-sync
    const existingRide = await this.prisma.rides.findUnique({
      where: { activity_strava_id: BigInt(activityId) },
      select: {
        distance_m: true,
        duration_min: true,
        drivetrain_meters: true,
        suspension_min: true,
        health_index_brake_pad: true,
        elevation_up_m: true,
      },
    });

    const ride = await this.prisma.rides.upsert({
      where: { activity_strava_id: BigInt(activityId) },
      create: {
        bike_id: bikeId,
        user_id: userId,
        started_at: new Date(analyzedData.started_at),
        is_private: isPrivateActivity(analyzedData.rawJson),
        summary_polyline: routeOfAnalysis(analyzedData),
        health_index_brake_pad: analyzedData.health_index_brake_pad,
        descent_min: analyzedData.descent_min ?? null,
        activity_strava_id: BigInt(activityId),
        distance_m: analyzedData.distance_km * 1000,
        duration_min: analyzedData.duration_min,
        elevation_up_m: analyzedData.elevation_up_m,
        elevation_down_m: analyzedData.elevation_down_m,
        speed_avg: analyzedData.speed_avg,
        max_speed_kmh: analyzedData.max_speed_kmh,
        suspension_min: analyzedData.suspension_minutes,
        drivetrain_meters: analyzedData.drivetrain_km * 1000,
      },
      update: {
        started_at: new Date(analyzedData.started_at),
        is_private: isPrivateActivity(analyzedData.rawJson),
        summary_polyline: routeOfAnalysis(analyzedData),
        health_index_brake_pad: analyzedData.health_index_brake_pad,
        descent_min: analyzedData.descent_min ?? null,
        distance_m: analyzedData.distance_km * 1000,
        duration_min: analyzedData.duration_min,
        elevation_up_m: analyzedData.elevation_up_m,
        elevation_down_m: analyzedData.elevation_down_m,
        speed_avg: analyzedData.speed_avg,
        max_speed_kmh: analyzedData.max_speed_kmh,
        suspension_min: analyzedData.suspension_minutes,
        drivetrain_meters: analyzedData.drivetrain_km * 1000,
      },
    });

    const diff = existingRide
      ? {
          total_km: analyzedData.distance_km - Math.floor((existingRide.distance_m ?? 0) / 1000),
          duration_min: analyzedData.duration_min - (existingRide.duration_min ?? 0),
          drivetrain_km: analyzedData.drivetrain_km - Math.floor((existingRide.drivetrain_meters ?? 0) / 1000),
          suspension_min: analyzedData.suspension_minutes - (existingRide.suspension_min ?? 0),
          health_index_brake_pad: analyzedData.health_index_brake_pad - (existingRide.health_index_brake_pad ?? 0),
          elevation_up_m: analyzedData.elevation_up_m - (existingRide.elevation_up_m ?? 0),
        }
      : {
          total_km: analyzedData.distance_km,
          duration_min: analyzedData.duration_min,
          drivetrain_km: analyzedData.drivetrain_km,
          suspension_min: analyzedData.suspension_minutes,
          health_index_brake_pad: analyzedData.health_index_brake_pad,
          elevation_up_m: analyzedData.elevation_up_m,
        };

    // Only the parts a move would take the ride back from (ride.service.ts), so moving it leaves no wear behind.
    const wornIds = await this.wornPartIds(bikeId, ride);
    const wornWhere = { id: { in: wornIds } };

    await this.prisma.components_mounted.updateMany({
      where: { ...wornWhere, component_types: { component_type: { in: SUSPENSION_PARTS } } },
      data: { suspension_min: { increment: diff.suspension_min } },
    });

    await this.prisma.components_mounted.updateMany({
      where: { ...wornWhere, component_types: { component_type: BRAKE_PAD_PART } },
      data: { health_index: { increment: diff.health_index_brake_pad } },
    });

    await this.prisma.components_mounted.updateMany({
      where: wornWhere,
      data: { total_km: { increment: diff.total_km }, total_time_min: { increment: diff.duration_min } },
    });

    await this.prisma.components_mounted.updateMany({
      where: { ...wornWhere, component_types: { component_type: { in: DRIVETRAIN_PARTS } } },
      data: { drivetrain_km: { increment: diff.drivetrain_km } },
    });

    // The bike's own climbing, which nothing else accumulates - the readings above belong
    // to the components mounted on it. Only ever moved by the difference, so re-syncing a
    // ride does not count its metres twice. Never backfilled: a bike ridden before this
    // existed reads lower than it has actually climbed.
    await this.prisma.bikes.update({
      where: { id: bikeId },
      data: { total_elevation_m: { increment: Math.round(diff.elevation_up_m) } },
    });

    // Callers announce a first-time ride and stay quiet about a re-sync, so the
    // upsert has to say which of the two it just did.
    return { message: 'Ride saved', isNew: existingRide === null, rideId: ride.id };
  }

  private async wornPartIds(bikeId: number, ride: Pick<WearRide, 'started_at'>): Promise<number[]> {
    const parts = await this.prisma.components_mounted.findMany({
      where: mountedPartsWhere(bikeId),
      select: { id: true, mounted_at: true },
    });
    return parts.filter((part) => carried(part, ride)).map((part) => part.id);
  }

  async deleteStravaActivity(stravaData: { owner_id: number; object_id: number }): Promise<void> {
    const user = await this.prisma.users.findFirst({
      where: { strava_athlete_id: String(stravaData.owner_id) },
      select: { id: true },
    });
    if (!user) throw new Error('User not found for Strava athlete ID: ' + stravaData.owner_id);
    await this.rides.removeStravaRide(user.id, BigInt(stravaData.object_id));
    this.logger.info({ custom: true, user: user.id }, 'Strava activity deleted');
  }
  // The profile fields are a snapshot: Strava sends them with the token, so they
  // are written here and refreshed only if the user links the account again.
  // Optional so a job queued before they existed still processes.
  async accountLinked(data: {
    athlete_id: number;
    user_id: string;
    firstname?: string | null;
    lastname?: string | null;
    username?: string | null;
    avatar_url?: string | null;
  }): Promise<void> {
    await this.prisma.users.update({
      where: { id: Number(data.user_id) },
      data: {
        strava_athlete_id: String(data.athlete_id),
        strava_firstname: data.firstname ?? null,
        strava_lastname: data.lastname ?? null,
        strava_username: data.username ?? null,
        // Strava's own picture. users.avatar_url is the app avatar, never touched.
        strava_avatar_url: data.avatar_url ?? null,
      },
    });
    this.logger.info({ custom: true, userId: data.user_id, athleteId: data.athlete_id }, 'Strava account linked');
  }
}

// Oldest ride first, so wear piles up the way it was ridden.
function byRideOrder(rows: strava_pending_activities[]): strava_pending_activities[] {
  const startOf = (row: strava_pending_activities): number => new Date(analysisOf(row).started_at).getTime();
  return [...rows].sort((one, other) => startOf(one) - startOf(other));
}
