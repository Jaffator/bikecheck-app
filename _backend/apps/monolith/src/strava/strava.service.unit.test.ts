import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { getLoggerToken } from 'nestjs-pino';
import axios from 'axios';
import { StravaEventsService } from './strava.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { RideService } from '../ride/ride.service';
import { BillingService } from '../billing/billing.service';
import { unlockedBilling } from '../billing/unlocked-billing.mock';

jest.mock('axios');

const OWNER_ID = 7;
const BIKE_ID = 15;
const GEAR_ID = 'b123456';
const ATHLETE_ID = 424242;
// An Archived Bike must not be offered a ride, so both paths carry this condition.
const NOT_ARCHIVED = { is_deleted: { not: true } };

describe('StravaEventsService', () => {
  let service: StravaEventsService;

  const mockPrisma = {
    users: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    notifications: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
    bikes: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    strava_pending_activities: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    rides: { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    components_mounted: { findMany: jest.fn(), updateMany: jest.fn() },
  };

  const mockNotifications = { create: jest.fn(), resolveActivityAsk: jest.fn() };
  const mockServiceTracking = { evaluateBike: jest.fn(), evaluateBikes: jest.fn(), getWearPreview: jest.fn() };
  const mockRides = { removeStravaRide: jest.fn() };
  const mockBilling = unlockedBilling();
  const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

  // What strava-service hands the monolith once a ride has been analysed.
  const activity = (gearid: string | null = GEAR_ID): Parameters<StravaEventsService['saveAnalyzedData']>[0] =>
    ({
      activity_id: 98765,
      athleteid: ATHLETE_ID,
      gearid,
      analyzedData: { distance_km: 42.3, name: 'Morning ride' },
    }) as unknown as Parameters<StravaEventsService['saveAnalyzedData']>[0];

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StravaEventsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: NotificationService, useValue: mockNotifications },
        { provide: ServiceTrackingService, useValue: mockServiceTracking },
        { provide: RideService, useValue: mockRides },
        { provide: BillingService, useValue: mockBilling },
        { provide: getLoggerToken(StravaEventsService.name), useValue: mockLogger },
      ],
    }).compile();

    service = module.get<StravaEventsService>(StravaEventsService);

    mockPrisma.users.findFirst.mockResolvedValue({ id: OWNER_ID });
    mockPrisma.$transaction.mockImplementation((run: (tx: typeof mockPrisma) => Promise<unknown>) => run(mockPrisma));
    mockPrisma.users.findUnique.mockResolvedValue({ strava_athlete_id: String(ATHLETE_ID) });
    mockPrisma.bikes.findMany.mockResolvedValue([]);
    mockPrisma.strava_pending_activities.findUnique.mockResolvedValue(null);
    mockPrisma.strava_pending_activities.upsert.mockResolvedValue({});
    // No ride saved yet unless a case says so, so the gear decides the bike.
    mockPrisma.rides.findUnique.mockResolvedValue(null);
    mockPrisma.components_mounted.findMany.mockResolvedValue([]);
    mockBilling.lockedBikeIds.mockResolvedValue([]);
    mockBilling.lockedGear.mockResolvedValue(new Map());
  });

  describe('rides on a Locked Bike', () => {
    const LOCKED_ID = 16;
    const pendingRow = (id: number, gearId: string | null, startedAt: string): Record<string, unknown> => ({
      id,
      activity_id: BigInt(id),
      user_id: OWNER_ID,
      gear_id: gearId,
      analyzed_data: { distance_km: 10, started_at: startedAt },
      created_at: new Date(startedAt),
    });

    it('parks a new ride on its gear as Unassigned, gear kept, with no ask', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: LOCKED_ID });
      mockBilling.lockedBikeIds.mockResolvedValue([LOCKED_ID]);
      const saveRide = jest.spyOn(service, 'saveRide');

      await service.saveAnalyzedData(activity());

      expect(saveRide).not.toHaveBeenCalled();
      expect(mockPrisma.strava_pending_activities.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: expect.objectContaining({ gear_id: GEAR_ID, user_id: OWNER_ID }) }),
      );
      expect(mockNotifications.create).not.toHaveBeenCalled();
    });

    // An update webhook for a ride saved before the lock moves nothing off its bike.
    it('keeps updating a ride saved before the lock', async () => {
      mockPrisma.rides.findUnique.mockResolvedValue({ bike_id: LOCKED_ID });
      mockBilling.lockedBikeIds.mockResolvedValue([LOCKED_ID]);
      const saveRide = jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: false });

      await service.saveAnalyzedData(activity());

      expect(saveRide).toHaveBeenCalledWith(LOCKED_ID, OWNER_ID, 98765, expect.anything());
    });

    it('marks the waiting rides in the Unassigned list', async () => {
      mockServiceTracking.getWearPreview.mockResolvedValue(jest.fn().mockReturnValue([]));
      mockBilling.lockedGear.mockResolvedValue(new Map([[GEAR_ID, LOCKED_ID]]));
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        pendingRow(1, GEAR_ID, '2026-09-20T08:00:00.000Z'),
        pendingRow(2, null, '2026-09-21T08:00:00.000Z'),
      ]);

      const listed = await service.listPendingActivities(OWNER_ID);

      expect(listed.map((ride) => ride.waiting_for_bike_id)).toEqual([LOCKED_ID, null]);
    });

    it('assigns nothing to a bike still locked when gear is paired', async () => {
      mockBilling.lockedBikeIds.mockResolvedValue([LOCKED_ID]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        pendingRow(1, GEAR_ID, '2026-09-20T08:00:00.000Z'),
      ]);

      await service.resolvePendingActivity_with_GearId(OWNER_ID);

      expect(mockPrisma.bikes.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: { notIn: [LOCKED_ID] } }) }),
      );
    });

    it('assigns the waiting rides oldest first once unlocked, and counts them', async () => {
      const saveRide = jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: true, rideId: 1 });
      mockPrisma.bikes.findMany.mockResolvedValue([{ id: LOCKED_ID, strava_gear_id: GEAR_ID }]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        pendingRow(2, GEAR_ID, '2026-09-22T08:00:00.000Z'),
        pendingRow(1, GEAR_ID, '2026-09-20T08:00:00.000Z'),
      ]);
      mockPrisma.strava_pending_activities.update.mockResolvedValue({});

      const assigned = await service.resolvePendingActivity_with_GearId(OWNER_ID);

      expect(assigned).toBe(2);
      expect(saveRide.mock.calls.map((call) => call[2])).toEqual([1, 2]);
      expect(mockServiceTracking.evaluateBikes).toHaveBeenCalledWith([LOCKED_ID, LOCKED_ID], OWNER_ID);
    });

    it('refuses to assign an Unassigned Ride to a Locked Bike', async () => {
      mockBilling.refuseLockedBike.mockRejectedValue(new Error('BIKE_LOCKED'));

      await expect(
        service.resolvePendingActivities_noGear({ bikeId: LOCKED_ID, userId: OWNER_ID, gearId: null }),
      ).rejects.toThrow('BIKE_LOCKED');
      mockBilling.refuseLockedBike.mockReset();
    });
  });

  describe('gear resolution', () => {
    // Archiving clears the gear id, so this only guards a row archived by another route -
    // but the ride must land nowhere rather than on a bike nobody is watching (ADR 0024).
    it('skips an archived bike when resolving the gear a ride arrived on', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue(null);

      await service.saveAnalyzedData(activity());

      expect(mockPrisma.bikes.findFirst).toHaveBeenCalledWith({
        where: { strava_gear_id: GEAR_ID, user_id: OWNER_ID, ...NOT_ARCHIVED },
        select: { id: true },
      });
    });

    it('saves the ride against a bike still in use', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      const saveRide = jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: false });

      await service.saveAnalyzedData(activity());

      expect(saveRide).toHaveBeenCalledWith(BIKE_ID, OWNER_ID, 98765, expect.anything());
    });

    // The owner may have moved the ride off Strava's gear; an update webhook must not undo that.
    it('keeps an existing ride on the bike it is on, whatever gear Strava sends', async () => {
      mockPrisma.strava_pending_activities.findUnique.mockResolvedValue(null);
      mockPrisma.rides.findUnique.mockResolvedValue({ bike_id: 22 });
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      const saveRide = jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: false });

      await service.saveAnalyzedData(activity());

      expect(saveRide).toHaveBeenCalledWith(22, OWNER_ID, 98765, expect.anything());
      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(22, OWNER_ID);
    });
  });

  // The ride has just moved every accumulator on the bike; what those readings now say is
  // Service Tracking's answer, not this service's. All that is asserted here is that it is
  // asked - the arithmetic has its own tests.
  describe('the Service Tracking evaluation', () => {
    it('evaluates the bike a ride was saved against', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: true });

      await service.saveAnalyzedData(activity());

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });

    // A re-synced ride is still an evaluation: it may have moved a reading down, which
    // re-arms the next crossing even though nothing is announced.
    it('evaluates a re-synced ride as well as a new one', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: false });

      await service.saveAnalyzedData(activity());

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });

    // A ride nobody could place moves no accumulator, so there is nothing to evaluate.
    it('evaluates nothing for a ride parked as pending', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue(null);

      await service.saveAnalyzedData(activity());

      expect(mockServiceTracking.evaluateBike).not.toHaveBeenCalled();
    });

    // A backfill is evaluated once, at the end, rather than after each ride in it.
    it('evaluates once after backfilling every pending ride', async () => {
      jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: true });
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        { id: 1, activity_id: 1n, analyzed_data: {} },
        { id: 2, activity_id: 2n, analyzed_data: {} },
      ]);
      mockPrisma.strava_pending_activities.update.mockResolvedValue({});

      await service.resolvePendingActivities_noGear({ bikeId: BIKE_ID, userId: OWNER_ID, gearId: null });

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledTimes(1);
      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });
  });

  describe('descent time', () => {
    // One Strava split: metres covered, metres gained (negative downhill) and seconds moving.
    const split = (distance: number, elevation: number, movingTime: number): Record<string, number> => ({
      distance,
      elevation_difference: elevation,
      moving_time: movingTime,
    });

    // The same downhill splits the pad index counts, so index and time come from one source.
    it('sums the moving time of downhill splits, in minutes', async () => {
      mockPrisma.users.findFirst.mockResolvedValue({ weight_kg: 75 });

      const analyzed = await service.analyzeStravaData({
        id: 1,
        athlete: { id: ATHLETE_ID },
        splits_metric: {
          '1': split(1000, -50, 300),
          '2': split(1000, -20, 240),
          '3': split(1000, 30, 600),
          '4': split(1000, 0, 100),
          // No distance, so no slope: not counted as descent.
          '5': split(0, -5, 60),
        },
      });

      expect(analyzed.analyzedData.descent_min).toBe(9);
    });

    // What saveRide writes for a ride with this analysis, new and re-synced alike.
    async function savedDescent(analyzedData: Record<string, unknown>): Promise<unknown[]> {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      mockPrisma.rides.findUnique.mockResolvedValue(null);
      mockPrisma.rides.upsert.mockResolvedValue({ id: 1 });

      await service.saveAnalyzedData({
        ...activity(),
        analyzedData: { distance_km: 42, started_at: '2026-09-20T08:00:00.000Z', ...analyzedData },
      } as unknown as Parameters<StravaEventsService['saveAnalyzedData']>[0]);

      const [{ create, update }] = mockPrisma.rides.upsert.mock.calls[0] as [
        { create: Record<string, unknown>; update: Record<string, unknown> },
      ];
      return [create.descent_min, update.descent_min];
    }

    it('writes descent time on import and on re-sync', async () => {
      expect(await savedDescent({ descent_min: 9 })).toEqual([9, 9]);
    });

    // A ride parked as pending before descent time existed carries none, and none is guessed.
    it('writes null for an analysis with no descent time', async () => {
      expect(await savedDescent({})).toEqual([null, null]);
    });
  });

  describe('private rides', () => {
    // What saveRide writes as is_private, new and re-synced alike.
    async function savedPrivate(rawJson: Record<string, unknown>): Promise<unknown[]> {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      mockPrisma.rides.findUnique.mockResolvedValue(null);
      mockPrisma.rides.upsert.mockResolvedValue({ id: 1 });

      await service.saveAnalyzedData({
        ...activity(),
        analyzedData: { distance_km: 42, started_at: '2026-09-20T08:00:00.000Z', rawJson },
      } as unknown as Parameters<StravaEventsService['saveAnalyzedData']>[0]);

      const [{ create, update }] = mockPrisma.rides.upsert.mock.calls[0] as [
        { create: Record<string, unknown>; update: Record<string, unknown> },
      ];
      return [create.is_private, update.is_private];
    }

    it('marks a ride Strava shows only to its athlete, and still saves it', async () => {
      expect(await savedPrivate({ visibility: 'only_me' })).toEqual([true, true]);
    });

    it('leaves a public ride unmarked', async () => {
      expect(await savedPrivate({ visibility: 'everyone' })).toEqual([false, false]);
    });
  });

  describe('the ride route', () => {
    it('keeps the route on import and on re-sync', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      mockPrisma.rides.findUnique.mockResolvedValue(null);
      mockPrisma.rides.upsert.mockResolvedValue({ id: 1 });

      await service.saveAnalyzedData({
        ...activity(),
        analyzedData: { distance_km: 42, started_at: '2026-09-20T08:00:00.000Z', summary_polyline: 'ki}fH' },
      } as unknown as Parameters<StravaEventsService['saveAnalyzedData']>[0]);

      const [{ create, update }] = mockPrisma.rides.upsert.mock.calls[0] as [
        { create: Record<string, unknown>; update: Record<string, unknown> },
      ];
      expect([create.summary_polyline, update.summary_polyline]).toEqual(['ki}fH', 'ki}fH']);
    });

    // An analysis parked before the route was lifted out still has it in the raw payload.
    it('keeps the route of an older analysis from its raw payload', async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      mockPrisma.rides.findUnique.mockResolvedValue(null);
      mockPrisma.rides.upsert.mockResolvedValue({ id: 1 });

      await service.saveAnalyzedData({
        ...activity(),
        analyzedData: {
          distance_km: 42,
          started_at: '2026-09-20T08:00:00.000Z',
          rawJson: { map: { summary_polyline: 'ki}fH' } },
        },
      } as unknown as Parameters<StravaEventsService['saveAnalyzedData']>[0]);

      const [{ create }] = mockPrisma.rides.upsert.mock.calls[0] as [{ create: Record<string, unknown> }];
      expect(create.summary_polyline).toBe('ki}fH');
    });
  });

  describe('the unmatched gear listing', () => {
    it('offers no archived bike to pair a gear with', async () => {
      (axios.get as jest.Mock).mockResolvedValue({ data: { athlete_id: ATHLETE_ID, bikes: [] } });

      await service.listUnmatchedStravaGear(OWNER_ID);

      expect(mockPrisma.bikes.findMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID, ...NOT_ARCHIVED },
      });
    });
  });

  describe('assigning a pending ride', () => {
    // The check-in drawer saves its check-in on the ride the pending one became.
    it('returns the id of the ride it created', async () => {
      mockPrisma.strava_pending_activities.findFirst.mockResolvedValue({
        id: 3,
        activity_id: 98765n,
        analyzed_data: { distance_km: 42, started_at: '2026-09-20T08:00:00.000Z' },
      });
      mockPrisma.rides.upsert.mockResolvedValue({ id: 55, started_at: new Date('2026-09-20T08:00:00.000Z') });

      const rideId = await service.resolvePendingActivities_noGear({
        activityId: 98765n,
        bikeId: BIKE_ID,
        userId: OWNER_ID,
        gearId: null,
      });

      expect(rideId).toBe(55);
    });
  });

  describe('listing pending rides', () => {
    // The drawer previews the picked bike's wear before the ride is saved, as the check-in walk does.
    it('carries the wear of each ride on every bike', async () => {
      const byBike = [{ bike_id: BIKE_ID, wore_off: [] }];
      const preview = jest.fn().mockReturnValue(byBike);
      mockServiceTracking.getWearPreview.mockResolvedValue(preview);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        {
          id: 3,
          activity_id: 98765n,
          gear_id: null,
          analyzed_data: { distance_km: 42, drivetrain_km: 30, started_at: '2026-09-20T08:00:00.000Z' },
          created_at: new Date('2026-09-20T08:40:00.000Z'),
        },
      ]);

      const [listed] = await service.listPendingActivities(OWNER_ID);

      expect(mockServiceTracking.getWearPreview).toHaveBeenCalledWith(OWNER_ID);
      expect(preview).toHaveBeenCalledWith(expect.objectContaining({ distance_m: 42000, drivetrain_meters: 30000 }));
      expect(listed.wore_off_by_bike).toBe(byBike);
    });

    // The list polls, so an empty one costs no garage read.
    it('skips the wear preview when nothing is pending', async () => {
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([]);

      await expect(service.listPendingActivities(OWNER_ID)).resolves.toEqual([]);
      expect(mockServiceTracking.getWearPreview).not.toHaveBeenCalled();
    });
  });

  describe('the 7-day cache of a pending ride (policy §6.2)', () => {
    const purged = { id: 3, activity_id: 98765n, user_id: OWNER_ID, gear_id: null, analyzed_data: null };
    // What strava-service returns for the ride, slimmed like a webhook payload.
    const fromStrava = {
      id: 98765,
      athlete: { id: ATHLETE_ID },
      gear: null,
      name: 'Morning ride',
      start_date: '2026-09-20T08:00:00.000Z',
      distance: 42000,
      moving_time: 5400,
      total_elevation_gain: 600,
      average_speed: 7,
      max_speed: 15,
      map: { summary_polyline: 'ki}fH' },
      splits_metric: [],
    };

    beforeEach(() => {
      mockServiceTracking.getWearPreview.mockResolvedValue(jest.fn().mockReturnValue([]));
      mockPrisma.strava_pending_activities.update.mockImplementation(({ data }) => ({ ...purged, ...data }));
    });

    it('purges payloads cached longer than 7 days and keeps the rows', async () => {
      mockPrisma.strava_pending_activities.updateMany.mockResolvedValue({ count: 2 });
      const now = new Date('2026-11-11T03:00:00.000Z');

      await expect(service.purgeStaleAnalyses(now)).resolves.toBe(2);
      expect(mockPrisma.strava_pending_activities.updateMany).toHaveBeenCalledWith({
        where: { analyzed_at: { lt: new Date('2026-11-04T03:00:00.000Z') } },
        data: { analyzed_data: Prisma.DbNull, analyzed_at: null },
      });
    });

    it('fetches a purged ride again from Strava and caches it for 7 more days', async () => {
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([purged]);
      (axios.get as jest.Mock).mockResolvedValue({ data: fromStrava });

      const [listed] = await service.listPendingActivities(OWNER_ID);

      expect(axios.get).toHaveBeenCalledWith(
        expect.stringContaining(`/strava/activity/${ATHLETE_ID}/98765`),
        expect.anything(),
      );
      const { data } = mockPrisma.strava_pending_activities.update.mock.calls[0][0];
      expect(data.analyzed_at).toBeInstanceOf(Date);
      expect(listed).toMatchObject({ name: 'Morning ride', distance_km: 42 });
    });

    // Deleted, made private or access gone: nothing to show and nothing to assign.
    it('leaves out a purged ride Strava no longer gives', async () => {
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([purged]);
      (axios.get as jest.Mock).mockRejectedValue(new Error('404'));

      await expect(service.listPendingActivities(OWNER_ID)).resolves.toEqual([]);
    });

    it('fetches a purged ride again before assigning it', async () => {
      mockPrisma.strava_pending_activities.findFirst.mockResolvedValue(purged);
      (axios.get as jest.Mock).mockResolvedValue({ data: fromStrava });
      mockPrisma.rides.upsert.mockResolvedValue({ id: 55, started_at: new Date(fromStrava.start_date) });

      await service.resolvePendingActivities_noGear({ activityId: 98765n, bikeId: BIKE_ID, userId: OWNER_ID, gearId: null });

      expect(mockPrisma.rides.upsert.mock.calls[0][0].create).toMatchObject({ distance_m: 42000 });
    });

    // Strava answered 404: the ride is gone for good, so it is not asked for again on every poll.
    it('resolves a purged ride Strava says is gone, and retries one that merely failed', async () => {
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([purged]);
      (axios.isAxiosError as unknown as jest.Mock).mockReturnValue(true);
      (axios.get as jest.Mock).mockRejectedValue({ response: { status: 404 } });

      await service.listPendingActivities(OWNER_ID);

      expect(mockPrisma.strava_pending_activities.update).toHaveBeenCalledWith({
        where: { id: 3 },
        data: { resolved_at: expect.any(Date) },
      });
      expect(mockNotifications.resolveActivityAsk).toHaveBeenCalledWith(OWNER_ID, '98765');

      mockPrisma.strava_pending_activities.update.mockClear();
      (axios.get as jest.Mock).mockRejectedValue({ response: { status: 500 } });

      await service.listPendingActivities(OWNER_ID);

      expect(mockPrisma.strava_pending_activities.update).not.toHaveBeenCalled();
      (axios.isAxiosError as unknown as jest.Mock).mockReset();
    });

    it('refuses to assign a purged ride Strava no longer gives', async () => {
      mockPrisma.strava_pending_activities.findFirst.mockResolvedValue(purged);
      (axios.get as jest.Mock).mockRejectedValue(new Error('404'));

      await expect(
        service.resolvePendingActivities_noGear({ activityId: 98765n, bikeId: BIKE_ID, userId: OWNER_ID, gearId: null }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.rides.upsert).not.toHaveBeenCalled();
    });
  });

  describe('unlinking Strava in the app', () => {
    it('has strava-service revoke the grant, then clears the same as a revoke on Strava', async () => {
      (axios.post as jest.Mock).mockResolvedValue({});

      await service.disconnect(OWNER_ID);

      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/strava/disconnect'),
        { athleteId: ATHLETE_ID },
        expect.anything(),
      );
      expect(mockPrisma.rides.updateMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID },
        data: { summary_polyline: null, is_private: false },
      });
      expect(mockPrisma.bikes.updateMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID },
        data: { strava_gear_id: null, strava_name: null },
      });
      expect(mockPrisma.notifications.deleteMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID, type: { in: ['strava_activity_saved', 'strava_activity_unassigned'] } },
      });
      expect(mockPrisma.strava_pending_activities.deleteMany).toHaveBeenCalledWith({ where: { user_id: OWNER_ID } });
      expect(mockNotifications.create).toHaveBeenCalledWith({ userId: OWNER_ID, type: 'strava_disconnected' });
    });

    // Clearing first would leave tokens in strava-service with no user pointing at them.
    it('keeps the link when strava-service could not unlink', async () => {
      (axios.post as jest.Mock).mockRejectedValue(new Error('timeout'));

      await expect(service.disconnect(OWNER_ID)).rejects.toThrow('Failed to disconnect Strava');
      expect(mockPrisma.users.update).not.toHaveBeenCalled();
      expect(mockNotifications.create).not.toHaveBeenCalled();
    });

    it('refuses a user with no Strava linked', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ strava_athlete_id: null });

      await expect(service.disconnect(OWNER_ID)).rejects.toThrow(NotFoundException);
      expect(axios.post).not.toHaveBeenCalled();
    });
  });

  describe('access revoked on Strava', () => {
    it('unlinks the user and drops the parked rides', async () => {
      await service.stravaDeauthorized({ athleteId: ATHLETE_ID });

      expect(mockPrisma.users.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { strava_athlete_id: String(ATHLETE_ID) } }),
      );
      expect(mockPrisma.strava_pending_activities.deleteMany).toHaveBeenCalledWith({ where: { user_id: OWNER_ID } });
      expect(mockPrisma.users.update).toHaveBeenCalledWith({
        where: { id: OWNER_ID },
        data: expect.objectContaining({ strava_athlete_id: null, strava_avatar_url: null }),
      });
    });

    it('drops the routes, gear links and ride notifications, then tells the user', async () => {
      await service.stravaDeauthorized({ athleteId: ATHLETE_ID });

      expect(mockPrisma.rides.updateMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID },
        data: { summary_polyline: null, is_private: false },
      });
      expect(mockPrisma.bikes.updateMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID },
        data: { strava_gear_id: null, strava_name: null },
      });
      expect(mockPrisma.notifications.deleteMany).toHaveBeenCalledWith({
        where: { user_id: OWNER_ID, type: { in: ['strava_activity_saved', 'strava_activity_unassigned'] } },
      });
      expect(mockNotifications.create).toHaveBeenCalledWith({ userId: OWNER_ID, type: 'strava_disconnected' });
    });

    it('ignores an athlete nobody linked', async () => {
      mockPrisma.users.findFirst.mockResolvedValue(null);

      await service.stravaDeauthorized({ athleteId: ATHLETE_ID });

      expect(mockPrisma.users.update).not.toHaveBeenCalled();
    });
  });

  describe('dismissing a pending ride', () => {
    it('resolves the ride without saving it and clears its ask', async () => {
      mockPrisma.strava_pending_activities.findFirst.mockResolvedValue({ id: 3, activity_id: 98765n });
      const saveRide = jest.spyOn(service, 'saveRide');

      await service.dismissPendingActivity(OWNER_ID, 98765n);

      expect(mockPrisma.strava_pending_activities.update).toHaveBeenCalledWith({
        where: { id: 3 },
        data: { resolved_at: expect.any(Date) },
      });
      expect(saveRide).not.toHaveBeenCalled();
      expect(mockNotifications.resolveActivityAsk).toHaveBeenCalledWith(OWNER_ID, '98765');
    });

    it('refuses a ride that is not pending for this user', async () => {
      mockPrisma.strava_pending_activities.findFirst.mockResolvedValue(null);

      await expect(service.dismissPendingActivity(OWNER_ID, 98765n)).rejects.toThrow('Pending activity not found');
    });

    // An update webhook for a dismissed ride must neither save it nor ask about it again.
    it('skips a later webhook for a dismissed ride', async () => {
      mockPrisma.strava_pending_activities.findUnique.mockResolvedValue({ resolved_at: new Date() });
      mockPrisma.rides.findUnique.mockResolvedValue(null);

      await service.saveAnalyzedData(activity());

      expect(mockPrisma.bikes.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.strava_pending_activities.upsert).not.toHaveBeenCalled();
      expect(mockNotifications.create).not.toHaveBeenCalled();
    });

    // Resolved onto a bike is not dismissed: its updates still reach the ride.
    it('still processes a webhook for a ride resolved onto a bike', async () => {
      mockPrisma.strava_pending_activities.findUnique.mockResolvedValue({ resolved_at: new Date() });
      mockPrisma.rides.findUnique.mockResolvedValue({ id: 1, bike_id: BIKE_ID });
      mockPrisma.bikes.findFirst.mockResolvedValue({ id: BIKE_ID });
      const saveRide = jest.spyOn(service, 'saveRide').mockResolvedValue({ message: 'saved', isNew: false });

      await service.saveAnalyzedData(activity());

      expect(saveRide).toHaveBeenCalled();
    });
  });

  describe('syncing from Strava', () => {
    const NOW = new Date('2026-09-29T10:00:00.000Z');
    const NOW_S = NOW.getTime() / 1000;
    const DAY_S = 24 * 60 * 60;
    // A standalone fn, so asserting on it does not detach axios.post from axios.
    const post = jest.fn();
    const listedIds = (ids: number[]): void => {
      post.mockImplementation((url: string, body: { activityIds?: number[] }) =>
        Promise.resolve({
          data: url.endsWith('/list') ? { activityIds: ids } : { queued: body.activityIds?.length ?? 0 },
        }),
      );
    };
    const lastSyncedAgo = (seconds: number | null): void => {
      mockPrisma.users.findUnique.mockResolvedValue({
        strava_athlete_id: String(ATHLETE_ID),
        strava_last_sync_at: seconds === null ? null : new Date(NOW.getTime() - seconds * 1000),
      });
    };

    beforeEach(() => {
      jest.useFakeTimers({ now: NOW });
      (axios.post as jest.Mock).mockImplementation(post);
      listedIds([11, 12]);
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([]);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('window', () => {
      it('looks back 60 days on the first sync', async () => {
        lastSyncedAgo(null);

        await service.syncFromStrava(OWNER_ID);

        expect(post).toHaveBeenCalledWith(
          expect.stringMatching(/\/strava\/sync\/list$/),
          { athleteId: ATHLETE_ID, after: NOW_S - 60 * DAY_S },
          expect.anything(),
        );
      });

      it('starts from the last sync', async () => {
        lastSyncedAgo(2 * DAY_S);

        await service.syncFromStrava(OWNER_ID);

        expect(post).toHaveBeenCalledWith(
          expect.stringMatching(/\/strava\/sync\/list$/),
          { athleteId: ATHLETE_ID, after: NOW_S - 2 * DAY_S },
          expect.anything(),
        );
      });

      it('never looks back more than 60 days', async () => {
        lastSyncedAgo(90 * DAY_S);

        await service.syncFromStrava(OWNER_ID);

        expect(post).toHaveBeenCalledWith(
          expect.stringMatching(/\/strava\/sync\/list$/),
          { athleteId: ATHLETE_ID, after: NOW_S - 60 * DAY_S },
          expect.anything(),
        );
      });
    });

    describe('dedupe', () => {
      // Resolved pending rows count too, so a dismissed ride never comes back.
      it('queues only rides that are neither saved nor pending', async () => {
        lastSyncedAgo(null);
        listedIds([1, 2, 3, 4]);
        mockPrisma.rides.findMany.mockResolvedValue([{ activity_strava_id: 1n }]);
        mockPrisma.strava_pending_activities.findMany.mockResolvedValue([{ activity_id: 2n }]);

        const result = await service.syncFromStrava(OWNER_ID);

        expect(mockPrisma.rides.findMany).toHaveBeenCalledWith({
          where: { activity_strava_id: { in: [1n, 2n, 3n, 4n] } },
          select: { activity_strava_id: true },
        });
        expect(mockPrisma.strava_pending_activities.findMany).toHaveBeenCalledWith({
          where: { activity_id: { in: [1n, 2n, 3n, 4n] } },
          select: { activity_id: true },
        });
        expect(post).toHaveBeenCalledWith(
          expect.stringMatching(/\/strava\/sync\/enqueue$/),
          { athleteId: ATHLETE_ID, activityIds: [3, 4] },
          expect.anything(),
        );
        expect(result).toEqual({ queued: 2, synced_at: NOW });
      });

      it('queues nothing when every ride is known, and still stamps the sync', async () => {
        lastSyncedAgo(null);
        listedIds([1]);
        mockPrisma.rides.findMany.mockResolvedValue([{ activity_strava_id: 1n }]);

        const result = await service.syncFromStrava(OWNER_ID);

        expect(post).not.toHaveBeenCalledWith(
          expect.stringMatching(/\/enqueue$/),
          expect.anything(),
          expect.anything(),
        );
        expect(mockPrisma.users.update).toHaveBeenCalledWith({
          where: { id: OWNER_ID },
          data: { strava_last_sync_at: NOW },
        });
        expect(result).toEqual({ queued: 0, synced_at: NOW });
      });
    });

    describe('cooldown', () => {
      it('refuses a second sync within five minutes', async () => {
        lastSyncedAgo(4 * 60);

        await expect(service.syncFromStrava(OWNER_ID)).rejects.toMatchObject({ status: 429 });
        expect(post).not.toHaveBeenCalled();
      });

      it('syncs again once five minutes have passed', async () => {
        lastSyncedAgo(5 * 60);

        await service.syncFromStrava(OWNER_ID);

        expect(post).toHaveBeenCalled();
      });

      // A failed sync never reached Strava, so it must not lock the user out for five minutes.
      it('leaves the stamp alone when listing fails', async () => {
        lastSyncedAgo(null);
        post.mockRejectedValue(new Error('down'));

        await expect(service.syncFromStrava(OWNER_ID)).rejects.toThrow('Failed to sync Strava');
        expect(mockPrisma.users.update).not.toHaveBeenCalled();
      });

      it('leaves the stamp alone when queueing fails', async () => {
        lastSyncedAgo(null);
        post.mockImplementation((url: string) =>
          url.endsWith('/list') ? Promise.resolve({ data: { activityIds: [5] } }) : Promise.reject(new Error('down')),
        );

        await expect(service.syncFromStrava(OWNER_ID)).rejects.toThrow('Failed to sync Strava');
        expect(mockPrisma.users.update).not.toHaveBeenCalled();
      });
    });

    it('refuses a user without Strava', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ strava_athlete_id: null, strava_last_sync_at: null });

      await expect(service.syncFromStrava(OWNER_ID)).rejects.toThrow('No Strava account');
    });
  });

  describe('deleteStravaActivity', () => {
    // Wear rollback and the missing-ride case live in RideService.removeStravaRide.
    it('removes the athlete ride by its activity id', async () => {
      await service.deleteStravaActivity({ owner_id: ATHLETE_ID, object_id: 98765 });

      expect(mockPrisma.users.findFirst.mock.calls[0][0].where).toEqual({ strava_athlete_id: String(ATHLETE_ID) });
      expect(mockRides.removeStravaRide).toHaveBeenCalledWith(OWNER_ID, BigInt(98765));
    });
  });
});
