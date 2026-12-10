import { NotFoundException } from '@nestjs/common';
import { BillingService } from '../billing/billing.service';
import { unlockedBilling } from '../billing/unlocked-billing.mock';
import { Test, TestingModule } from '@nestjs/testing';
import { RideService } from './ride.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import type { Response_WoreOffLineDto } from '../service-tracking/dto/response-wore-off-line';

const NOW = new Date('2026-09-29T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

// A ride row as the prompt query reads it.
function ride(id: number, startedDaysAgo: number, createdDaysAgo: number, checkIn: unknown = null): object {
  return {
    id,
    activity_strava_id: null,
    bike_id: 7,
    bikes: { bike_brand: 'Orbea', bike_model: 'Rallon', year: 2024 },
    started_at: daysAgo(startedDaysAgo),
    created_at: daysAgo(createdDaysAgo),
    check_in: checkIn,
  };
}

// A pending Strava activity as the prompt query reads it.
function pending(
  activityId: number,
  startedDaysAgo: number,
  createdDaysAgo: number,
  resolvedAt: Date | null = null,
): object {
  return {
    id: activityId,
    activity_id: BigInt(activityId),
    user_id: 1,
    gear_id: null,
    analyzed_data: {
      started_at: daysAgo(startedDaysAgo).toISOString(),
      name: 'Evening Ride',
      summary_polyline: null,
      distance_km: 30.4,
      duration_min: 90.2,
      elevation_up_m: 512.3,
      drivetrain_km: 21,
      suspension_minutes: 34,
      health_index_brake_pad: 12,
      rawJson: { sport_type: 'MountainBikeRide' },
    },
    created_at: daysAgo(createdDaysAgo),
    resolved_at: resolvedAt,
  };
}

describe('RideService check-in', () => {
  let service: RideService;

  const mockServiceTracking = { getWoreOff: jest.fn(), getWearPreview: jest.fn(), evaluateBikes: jest.fn() };
  // Stands in for the garage read: answers each ride with what the test sets.
  const preview = jest.fn();
  const mockPrisma = {
    rides: { findMany: jest.fn(), findFirst: jest.fn() },
    users: { findUnique: jest.fn(), update: jest.fn() },
    ride_check_ins: { upsert: jest.fn(), deleteMany: jest.fn() },
    strava_pending_activities: { findMany: jest.fn() },
  };

  const mockBilling = unlockedBilling();

  beforeEach(async () => {
    jest.clearAllMocks();
    mockBilling.lockedGear.mockResolvedValue(new Map());
    mockServiceTracking.getWoreOff.mockResolvedValue(new Map());
    preview.mockReturnValue([]);
    mockServiceTracking.getWearPreview.mockResolvedValue(preview);
    mockPrisma.strava_pending_activities.findMany.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RideService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: BillingService,
          useValue: mockBilling,
        },
        { provide: ServiceTrackingService, useValue: mockServiceTracking },
      ],
    }).compile();

    service = module.get<RideService>(RideService);
  });

  describe('findCheckInPrompt', () => {
    // A ride with a bike is offered once: one the drawer already opened on stays out, skipped or not.
    it('offers only the rides that arrived since the drawer last opened, newest first', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(2) });
      mockPrisma.rides.findMany.mockResolvedValue([ride(4, 0.5, 0.5), ride(3, 1, 1), ride(2, 3, 3)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([4, 3]);
    });

    // The drawer has already shown these, so it stays shut on every phone.
    it('offers nothing when no ride has arrived since the drawer last opened', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(1) });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 2, 2), ride(2, 3, 3)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides).toEqual([]);
    });

    it('leaves out a ride started more than 14 days ago, even one that just arrived', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(2) });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 1, 1), ride(1, 15, 1)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([3]);
      const since = mockPrisma.rides.findMany.mock.calls[0][0].where.started_at.gte as Date;
      expect(since).toEqual(daysAgo(14));
    });

    it('leaves out a ride that already has a check-in', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(2) });
      mockPrisma.rides.findMany.mockResolvedValue([
        ride(3, 1, 1),
        ride(2, 3, 3, { status: 'OK', symptoms: [], note: null }),
      ]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([3]);
    });

    // The check-in is optional, so skipping a ride with a bike is an answer too.
    it('does not bring a skipped ride back, even when the new one was checked in elsewhere', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(2) });
      mockPrisma.rides.findMany.mockResolvedValue([
        ride(3, 1, 1, { status: 'ISSUE', symptoms: ['CREAK'], note: null }),
        ride(2, 3, 3),
      ]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt).toEqual({ rides: [], pending: [] });
    });

    it('offers every recent ride to a user the drawer has never opened for', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 1, 20), ride(2, 3, 20)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([3, 2]);
    });

    it('carries the check-in on the ride it serves', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 1, 1)]);

      const {
        rides: [offered],
      } = await service.findCheckInPrompt(1, NOW);

      expect(offered.check_in).toBeNull();
    });

    // The drawer says how long ago the ride arrived, not when it was ridden.
    it('carries when the ride arrived', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 2, 1)]);

      const {
        rides: [offered],
      } = await service.findCheckInPrompt(1, NOW);

      expect(offered.created_at).toBe('2026-09-28T12:00:00.000Z');
    });
  });

  describe('findCheckInPrompt with pending rides', () => {
    // A ride with no bike is news too, so it wakes the drawer on its own.
    it('opens on a pending ride that arrived since the drawer last opened, even with no new ride', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(1) });
      mockPrisma.rides.findMany.mockResolvedValue([ride(2, 3, 3)]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 0.5, 0.5)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides).toEqual([]);
      expect(prompt.pending.map((one) => one.activity_id)).toEqual(['900']);
    });

    // A skipped ride never locks the app again; the Unassigned tab still holds it.
    it('does not bring a skipped Unassigned Ride back with the next arrival', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(2) });
      mockPrisma.rides.findMany.mockResolvedValue([
        ride(3, 1, 1),
        ride(2, 3, 3, { status: 'OK', symptoms: [], note: null }),
        ride(1, 4, 4),
      ]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 5, 5)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([3]);
      expect(prompt.pending).toEqual([]);
    });

    it('offers neither list when nothing has arrived since the drawer last opened', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(1) });
      mockPrisma.rides.findMany.mockResolvedValue([ride(2, 3, 3)]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 3, 3)]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt).toEqual({ rides: [], pending: [] });
    });

    // The desktop card names what Strava recorded the ride as.
    it('carries the sport type of a pending ride', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 1, 1)]);

      const {
        pending: [offered],
      } = await service.findCheckInPrompt(1, NOW);

      expect(offered.sport_type).toBe('MountainBikeRide');
    });

    // Its payload is past the 7-day cache; the Unassigned tab fetches it again, the drawer does not.
    it('leaves out a pending ride whose payload was purged', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        { ...pending(900, 1, 8), analyzed_data: null },
      ]);

      await expect(service.findCheckInPrompt(1, NOW)).resolves.toEqual({ rides: [], pending: [] });
    });

    // Its bike is known, only locked: nothing to pick until the unlock lands it there.
    it("leaves out a ride waiting for a Locked Bike's unlock", async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        { ...pending(900, 1, 1), gear_id: 'b1' },
        pending(901, 1, 1),
      ]);
      mockBilling.lockedGear.mockResolvedValue(new Map([['b1', 16]]));

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.pending.map((one) => one.activity_id)).toEqual(['901']);
    });

    // A 60-day backfill lands now, but only rides started in the window are asked about.
    it('leaves out a pending ride started more than 14 days ago, and a resolved one', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([
        pending(901, 1, 1),
        pending(902, 15, 1),
        pending(903, 2, 2, daysAgo(1)),
      ]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.pending.map((one) => one.activity_id)).toEqual(['901']);
    });

    // Assigning a pending ride, here or in the drawer, is not a new arrival on any device.
    it('dates a ride assigned from a pending ride by when the pending ride arrived', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(1) });
      mockPrisma.rides.findMany.mockResolvedValue([{ ...ride(5, 3, 0.1), activity_strava_id: 900n }]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 3, 3, daysAgo(0.1))]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt).toEqual({ rides: [], pending: [] });
    });

    it('leaves out a ride assigned from an old Unassigned Ride when another ride opens the drawer', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: daysAgo(1) });
      mockPrisma.rides.findMany.mockResolvedValue([
        ride(6, 0.5, 0.5),
        { ...ride(5, 3, 0.1), activity_strava_id: 900n },
      ]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 3, 3, daysAgo(0.1))]);

      const prompt = await service.findCheckInPrompt(1, NOW);

      expect(prompt.rides.map((one) => one.id)).toEqual([6]);
    });
  });

  describe('findCheckInPrompt wear by bike', () => {
    // One line of what a ride wears off, told apart by its part.
    function line(componentMountedId: number): Response_WoreOffLineDto {
      return {
        component_mounted_id: componentMountedId,
        event_action_id: 101,
        component_type: 'Chain',
        component_type_i18n_key: null,
        position: null,
        action_name: 'Replace',
        action_i18n_key: null,
        replace_action: true,
        measure: 'drivetrain_km',
        amount: 21,
        before: 50,
        after: 51,
      };
    }

    // A pending ride has no row in rides, so its wear is read where Strava parked it.
    it('previews a pending ride from its stored analysis', async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([]);
      mockPrisma.strava_pending_activities.findMany.mockResolvedValue([pending(900, 1, 1)]);
      preview.mockReturnValue([{ bike_id: 7, wore_off: [line(55)] }]);

      const {
        pending: [offered],
      } = await service.findCheckInPrompt(1, NOW);

      expect(preview).toHaveBeenCalledWith({
        started_at: daysAgo(1),
        distance_m: 30400,
        drivetrain_meters: 21000,
        duration_min: 90.2,
        suspension_min: 34,
        health_index_brake_pad: 12,
      });
      expect(offered.wore_off_by_bike).toEqual([{ bike_id: 7, wore_off: [line(55)] }]);
    });

    // The ride is already in its own bike's reading, so adding it there again would count it twice.
    it("keeps the ride's own wore_off on the bike it is saved on and previews every other bike", async () => {
      mockPrisma.users.findUnique.mockResolvedValue({ check_in_prompted_at: null });
      mockPrisma.rides.findMany.mockResolvedValue([ride(3, 1, 1)]);
      mockServiceTracking.getWoreOff.mockResolvedValue(new Map([[3, [line(55)]]]));
      preview.mockReturnValue([
        { bike_id: 7, wore_off: [line(56)] },
        { bike_id: 8, wore_off: [line(70)] },
      ]);

      const {
        rides: [offered],
      } = await service.findCheckInPrompt(1, NOW);

      expect(offered.wore_off).toEqual([line(55)]);
      expect(offered.wore_off_by_bike).toEqual([
        { bike_id: 7, wore_off: [line(55)] },
        { bike_id: 8, wore_off: [line(70)] },
      ]);
    });
  });

  describe('saveCheckIn', () => {
    it('writes the check-in onto one of the user own rides and returns it', async () => {
      mockPrisma.rides.findFirst.mockResolvedValue({ id: 5 });
      mockPrisma.ride_check_ins.upsert.mockResolvedValue({
        status: 'ISSUE',
        symptoms: ['SHIFTING_SKIPS'],
        note: 'Skips on the 3rd cog',
      });

      const saved = await service.saveCheckIn(1, 5, {
        status: 'ISSUE',
        symptoms: ['SHIFTING_SKIPS'],
        note: 'Skips on the 3rd cog',
      });

      expect(mockPrisma.rides.findFirst.mock.calls[0][0].where).toMatchObject({ id: 5, user_id: 1 });
      expect(mockPrisma.ride_check_ins.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ride_id: 5 },
          create: { ride_id: 5, status: 'ISSUE', symptoms: ['SHIFTING_SKIPS'], note: 'Skips on the 3rd cog' },
          update: { status: 'ISSUE', symptoms: ['SHIFTING_SKIPS'], note: 'Skips on the 3rd cog' },
        }),
      );
      expect(saved).toEqual({ status: 'ISSUE', symptoms: ['SHIFTING_SKIPS'], note: 'Skips on the 3rd cog' });
    });

    // Symptoms say what did not sit right, so a ride that rode fine keeps none.
    it('drops symptoms when the ride rode fine, and a blank note', async () => {
      mockPrisma.rides.findFirst.mockResolvedValue({ id: 5 });
      mockPrisma.ride_check_ins.upsert.mockResolvedValue({ status: 'OK', symptoms: [], note: null });

      await service.saveCheckIn(1, 5, { status: 'OK', symptoms: ['CREAK'], note: '   ' });

      const args = mockPrisma.ride_check_ins.upsert.mock.calls[0][0];
      expect(args.update).toEqual({ status: 'OK', symptoms: [], note: null });
    });

    it('refuses a ride that is not the user own', async () => {
      mockPrisma.rides.findFirst.mockResolvedValue(null);

      await expect(service.saveCheckIn(1, 5, { status: 'OK' })).rejects.toThrow(NotFoundException);
      expect(mockPrisma.ride_check_ins.upsert).not.toHaveBeenCalled();
    });
  });

  describe('deleteCheckIn', () => {
    it('removes the check-in from one of the user own rides', async () => {
      mockPrisma.rides.findFirst.mockResolvedValue({ id: 5 });

      await service.deleteCheckIn(1, 5);

      expect(mockPrisma.ride_check_ins.deleteMany).toHaveBeenCalledWith({ where: { ride_id: 5 } });
    });

    it('refuses a ride that is not the user own', async () => {
      mockPrisma.rides.findFirst.mockResolvedValue(null);

      await expect(service.deleteCheckIn(1, 5)).rejects.toThrow(NotFoundException);
      expect(mockPrisma.ride_check_ins.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('markCheckInPromptSeen', () => {
    it('stamps the moment the drawer opened on the user', async () => {
      await service.markCheckInPromptSeen(1, NOW);

      expect(mockPrisma.users.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { check_in_prompted_at: NOW },
      });
    });
  });
});
