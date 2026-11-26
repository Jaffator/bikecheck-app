import { Test, TestingModule } from '@nestjs/testing';
import { BillingService } from '../billing/billing.service';
import { unlockedBilling } from '../billing/unlocked-billing.mock';
import { BikeEventService } from './bike-event.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { Create_BikeEventDto } from './dto/create-bike-event.dto';
import { Update_BikeEventDto } from './dto/update-bike-event.dto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// The service freezes wear baselines against ride data, so every test here fixes
// both dates: when the work happened and how much was ridden after it.
const SERVICE_DATE = new Date('2026-07-01T00:00:00.000Z');
// Rides on the day of the work count as ridden by it, so the wear window opens at its end.
const WINDOW_START = new Date('2026-07-01T23:59:59.999Z');
const OWNER_ID = 7;
const BIKE_ID = 15;

describe('BikeEventService', () => {
  let service: BikeEventService;

  const mockTx = {
    events_bikes: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    event_actions_done: { create: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
    action_done_component_map: { create: jest.fn(), createMany: jest.fn(), update: jest.fn() },
    components_mounted: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    bike_event_attachments: { createMany: jest.fn(), deleteMany: jest.fn() },
    component_types: { findUnique: jest.fn() },
    tracked_action_state: { findMany: jest.fn(), createMany: jest.fn() },
    rides: { aggregate: jest.fn() },
    bikes: { findFirst: jest.fn(), findFirstOrThrow: jest.fn() },
  };

  const mockServiceTracking = { evaluateBike: jest.fn(), evaluateBikes: jest.fn() };

  const mockStorage = {
    uploadImageR2CloudFare: jest.fn(),
    uploadPdfR2CloudFare: jest.fn(),
  };

  const mockPrisma = {
    bikes: { findFirst: jest.fn() },
    events_bikes: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    event_actions_done: { count: jest.fn() },
    component_groups: { findUnique: jest.fn() },
    events_action: { findMany: jest.fn() },
    components_mounted: { findMany: jest.fn() },
    rides: { aggregate: jest.fn() },
    $transaction: jest.fn(),
  };

  type RideSum = { distance_m?: number; duration_min?: number; drivetrain_meters?: number; suspension_min?: number };

  const aggregateResult = (sum: RideSum): { _sum: Record<string, number | null> } => ({
    _sum: {
      distance_m: sum.distance_m ?? null,
      duration_min: sum.duration_min ?? null,
      drivetrain_meters: sum.drivetrain_meters ?? null,
      suspension_min: sum.suspension_min ?? null,
    },
  });

  // The service asks rides two questions - what was ridden after the window opened, and
  // what the bike had ridden up to it - so the mock answers by which one it was asked.
  const rides = (after: RideSum, upTo: RideSum = {}): void => {
    const answer = (args: {
      where: { started_at?: { gt?: Date; lte?: Date } };
    }): { _sum: Record<string, number | null> } =>
      args.where.started_at?.gt !== undefined ? aggregateResult(after) : aggregateResult(upTo);
    mockTx.rides.aggregate.mockImplementation(answer);
  };

  // Rides ridden after the service date, in the shape prisma's aggregate returns.
  const ridesAfter = aggregateResult;

  const dto = (overrides: Partial<Create_BikeEventDto> = {}): Create_BikeEventDto =>
    ({
      bike_id: BIKE_ID,
      total_cost: 100,
      note: 'Service',
      service_date: SERVICE_DATE.toISOString(),
      actions_done: [],
      ...overrides,
    }) as Create_BikeEventDto;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BikeEventService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: BillingService,
          useValue: unlockedBilling(),
        },
        { provide: StorageService, useValue: mockStorage },
        { provide: ServiceTrackingService, useValue: mockServiceTracking },
      ],
    }).compile();

    service = module.get<BikeEventService>(BikeEventService);

    // Caller owns the bike unless a test says otherwise.
    mockPrisma.bikes.findFirst.mockResolvedValue({
      id: BIKE_ID,
      user_id: OWNER_ID,
      total_km: 5000,
      total_time_min: 12000,
      has_front_suspension: true,
      has_rear_suspension: true,
    });
    mockTx.bikes.findFirst.mockResolvedValue({ id: BIKE_ID, user_id: OWNER_ID, total_km: 5000, total_time_min: 12000 });
    mockTx.bikes.findFirstOrThrow.mockResolvedValue({
      id: BIKE_ID,
      total_km: 5000,
      total_time_min: 12000,
      has_front_suspension: true,
      has_rear_suspension: true,
    });
    mockTx.events_bikes.create.mockResolvedValue({ id: 99 });
    // Every component a test names is on the caller's bike unless the test says otherwise.
    mockTx.components_mounted.count.mockImplementation((args: { where: { id: { in: number[] } } }) =>
      Promise.resolve(args.where.id.in.length),
    );
    mockTx.event_actions_done.create.mockResolvedValue({ id: 500 });
    // A replaced part carries no settings of its own unless a test gives it some.
    mockTx.tracked_action_state.findMany.mockResolvedValue([]);
    rides({});
    mockPrisma.rides.aggregate.mockResolvedValue(ridesAfter({}));
    mockPrisma.events_bikes.findFirst.mockResolvedValue({ id: 99, bike_id: BIKE_ID });
    mockPrisma.events_bikes.findUnique.mockResolvedValue({
      id: 99,
      bike_id: BIKE_ID,
      note: 'Service',
      total_cost: 100,
      service_date: SERVICE_DATE,
      created_at: SERVICE_DATE,
      updated_at: null,
      event_actions_done: [],
      bike_event_attachments: [],
      bikes: { user_id: OWNER_ID },
    });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx));
  });

  it('rewinds a baseline by the rides ridden after the service date', async () => {
    // ARRANGE: component sits at 1000 km today, 200 km of which came after the work.
    mockTx.components_mounted.findMany.mockResolvedValue([
      { id: 45, total_km: 1000, total_time_min: 3000, drivetrain_km: 900, suspension_min: 2000 },
    ]);
    rides({ distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000, suspension_min: 400 });

    // ACT
    await service.create(
      dto({
        actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [45] }],
      } as Partial<Create_BikeEventDto>),
      OWNER_ID,
    );

    // ASSERT: only the rides taken after the work count, deleted ones excluded.
    expect(mockTx.rides.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { bike_id: BIKE_ID, is_deleted: { not: true }, started_at: { gt: WINDOW_START } },
      }),
    );

    // The baseline is the bike as it stood on the service date, not today.
    expect(mockTx.action_done_component_map.createMany).toHaveBeenCalledWith({
      data: [
        {
          event_action_done_id: 500,
          component_mounted_id: 45,
          km_at_time: 800,
          time_min_at_time: 2400,
          drivetrain_km_at_time: 750,
          suspension_min_at_time: 1600,
        },
      ],
    });
  });

  it('begins the replacement component at the service date, carrying the wear ridden since', async () => {
    // ARRANGE: fork fitted a month ago, 200 km ridden on it since.
    mockTx.components_mounted.findMany.mockResolvedValue([]);
    mockTx.components_mounted.create.mockResolvedValue({ id: 46 });
    mockTx.component_types.findUnique.mockResolvedValue({ component_type: 'Fork' });
    rides({ distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000, suspension_min: 400 });

    // ACT
    await service.create(
      dto({
        actions_replaced: [
          {
            old_component_mounted_id: 45,
            component_type_id: 21,
            new_component_desc: 'Fox 36 Factory',
            action_id: 2,
          },
        ],
      }),
      OWNER_ID,
    );

    // ASSERT: the old part stops being worn on the day it came off ...
    expect(mockTx.components_mounted.update).toHaveBeenCalledWith({
      where: { id: 45 },
      data: { is_active: false, removed_at: SERVICE_DATE },
    });

    // ... and the new one starts carrying what it genuinely rode since being fitted.
    expect(mockTx.components_mounted.create).toHaveBeenCalledWith({
      data: {
        bike_id: BIKE_ID,
        component_type_id: 21,
        component_desc: 'Fox 36 Factory',
        is_active: true,
        mounted_at: SERVICE_DATE,
        total_km: 200,
        total_time_min: 600,
        drivetrain_km: 150,
        suspension_min: 400,
      },
    });

    // Its baseline is zero: on the day it was fitted it had been ridden nowhere.
    expect(mockTx.action_done_component_map.create).toHaveBeenCalledWith({
      data: {
        event_action_done_id: 500,
        component_mounted_id: 46,
        km_at_time: 0,
        time_min_at_time: 0,
        drivetrain_km_at_time: 0,
        suspension_min_at_time: 0,
      },
    });
  });

  it("freezes today's accumulators when the work happened today", async () => {
    // ARRANGE: nothing was ridden after a service entered as it happened.
    mockTx.components_mounted.findMany.mockResolvedValue([
      { id: 45, total_km: 1000, total_time_min: 3000, drivetrain_km: 900, suspension_min: 2000 },
    ]);
    rides({});

    // ACT
    await service.create(
      dto({
        service_date: undefined,
        actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [45] }],
      }),
      OWNER_ID,
    );

    // ASSERT: the ordinary path is untouched by the rewind.
    expect(mockTx.action_done_component_map.createMany).toHaveBeenCalledWith({
      data: [
        {
          event_action_done_id: 500,
          component_mounted_id: 45,
          km_at_time: 1000,
          time_min_at_time: 3000,
          drivetrain_km_at_time: 900,
          suspension_min_at_time: 2000,
        },
      ],
    });
  });

  it('clamps a baseline at zero for a component mounted after the service date', async () => {
    // ARRANGE: the bike rode 200 km since the work, but this part only saw 50 of them.
    mockTx.components_mounted.findMany.mockResolvedValue([
      { id: 47, total_km: 50, total_time_min: 100, drivetrain_km: 40, suspension_min: 30 },
    ]);
    rides({ distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000, suspension_min: 400 });

    // ACT
    await service.create(
      dto({ actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [47] }] }),
      OWNER_ID,
    );

    // ASSERT: no negative wear.
    expect(mockTx.action_done_component_map.createMany).toHaveBeenCalledWith({
      data: [
        {
          event_action_done_id: 500,
          component_mounted_id: 47,
          km_at_time: 0,
          time_min_at_time: 0,
          drivetrain_km_at_time: 0,
          suspension_min_at_time: 0,
        },
      ],
    });
  });

  it('records the bike odometer as it stood on the service date', async () => {
    // ARRANGE: 5000 km of stated mileage, 300 km ridden up to the work, 200 km after it.
    mockTx.components_mounted.findMany.mockResolvedValue([]);
    rides({ distance_m: 200_000, duration_min: 600 }, { distance_m: 300_000, duration_min: 900 });

    // ACT
    await service.create(
      dto({ actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [] }] }),
      OWNER_ID,
    );

    // ASSERT: 5000 km of stated mileage plus the 300 km ridden up to that date.
    expect(mockTx.event_actions_done.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ bike_km_at_time: 5300, bike_minutes_at_time: 12900 }),
      }),
    );
  });

  describe('ownership', () => {
    const STRANGER_ID = 99;

    beforeEach(() => {
      // The bike is not the caller's, so no row comes back for either lookup.
      mockPrisma.bikes.findFirst.mockResolvedValue(null);
      mockPrisma.events_bikes.findFirst.mockResolvedValue(null);
    });

    it("refuses to create a service on someone else's bike", async () => {
      await expect(service.create(dto(), STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to list the services of someone else's bike", async () => {
      await expect(service.findAllBikeEvents(BIKE_ID, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to read someone else's service", async () => {
      await expect(service.findById(99, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to soft delete someone else's service", async () => {
      await expect(service.softDelete(99, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to hard delete someone else's service", async () => {
      await expect(service.hardDelete(99, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to edit someone else's service", async () => {
      await expect(service.update(99, { note: 'Not mine' }, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to list the actions available on someone else's bike", async () => {
      await expect(service.actionsGroupComponents(1, BIKE_ID, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });

    it("refuses to freeze a component that is not on the service's bike", async () => {
      // ARRANGE: the caller owns the bike, but names a part that is not on it.
      mockPrisma.bikes.findFirst.mockResolvedValue({
        id: BIKE_ID,
        user_id: OWNER_ID,
        total_km: 5000,
        total_time_min: 12000,
        has_front_suspension: true,
        has_rear_suspension: true,
      });
      mockTx.components_mounted.count.mockResolvedValue(0);

      // ACT + ASSERT
      await expect(
        service.create(
          dto({
            actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [45] }],
          } as Partial<Create_BikeEventDto>),
          OWNER_ID,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockTx.action_done_component_map.createMany).not.toHaveBeenCalled();
    });

    it("refuses to replace a component that is not on the service's bike", async () => {
      // ARRANGE
      mockPrisma.bikes.findFirst.mockResolvedValue({
        id: BIKE_ID,
        user_id: OWNER_ID,
        total_km: 5000,
        total_time_min: 12000,
        has_front_suspension: true,
        has_rear_suspension: true,
      });
      mockTx.components_mounted.count.mockResolvedValue(0);

      // ACT + ASSERT: the part is never deactivated, which is what the check is there for.
      await expect(
        service.create(
          dto({
            actions_replaced: [
              {
                old_component_mounted_id: 45,
                component_type_id: 16,
                new_component_desc: 'Shimano XT',
                action_id: 2,
              },
            ],
          } as Partial<Create_BikeEventDto>),
          OWNER_ID,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(mockTx.components_mounted.update).not.toHaveBeenCalled();
    });

    it("refuses to list the categories on someone else's bike", async () => {
      await expect(service.categoriesOnBike(BIKE_ID, STRANGER_ID)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('categories on a bike', () => {
    const DRIVETRAIN = {
      id: 1,
      group_name: 'Drivetrain',
      i18n_key: 'componentGroup.drivetrain',
      side_choice: false,
    };
    const BRAKES = { id: 2, group_name: 'Brakes', i18n_key: 'componentGroup.brakes', side_choice: true };

    // One mounted part, in the shape the query selects it: only the category it belongs to.
    const partIn = (group: typeof DRIVETRAIN): { component_types: { component_groups: typeof DRIVETRAIN } } => ({
      component_types: { component_groups: group },
    });

    it('counts the parts in each category the bike actually has', async () => {
      // ARRANGE: two drivetrain parts and one brake, nothing suspended.
      mockPrisma.components_mounted.findMany.mockResolvedValue([
        partIn(DRIVETRAIN),
        partIn(BRAKES),
        partIn(DRIVETRAIN),
      ]);

      // ACT
      const categories = await service.categoriesOnBike(BIKE_ID, OWNER_ID);

      // ASSERT: a category the bike has no parts in never appears, so it cannot be counted.
      expect(categories).toEqual([
        {
          group_id: 1,
          group_name: 'Drivetrain',
          group_i18n_key: 'componentGroup.drivetrain',
          side_choice: false,
          component_count: 2,
        },
        {
          group_id: 2,
          group_name: 'Brakes',
          group_i18n_key: 'componentGroup.brakes',
          side_choice: true,
          component_count: 1,
        },
      ]);
    });

    it('asks only for the parts still on the bike', async () => {
      // ARRANGE
      mockPrisma.components_mounted.findMany.mockResolvedValue([]);

      // ACT
      await service.categoriesOnBike(BIKE_ID, OWNER_ID);

      // ASSERT: a part taken off, or deleted, is not something the bike can be serviced on.
      expect(mockPrisma.components_mounted.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { bike_id: BIKE_ID, is_active: true, is_deleted: { not: true } },
        }),
      );
    });
  });

  describe('actions offered on a bike', () => {
    const bikeWithSuspension = (front: boolean, rear: boolean): void => {
      mockPrisma.bikes.findFirst.mockResolvedValue({
        id: BIKE_ID,
        user_id: OWNER_ID,
        total_km: 5000,
        total_time_min: 12000,
        has_front_suspension: front,
        has_rear_suspension: rear,
      });
    };

    // The where clause the catalogue was narrowed by, which is the whole point of the ticket.
    const askedWhere = (): Record<string, unknown> =>
      (mockPrisma.events_action.findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where;

    beforeEach(() => {
      mockPrisma.component_groups.findUnique.mockResolvedValue({
        id: 3,
        group_name: 'Suspension',
        i18n_key: 'componentGroup.suspension',
        side_choice: false,
      });
      mockPrisma.events_action.findMany.mockResolvedValue([]);
    });

    it('offers only actions whose target parts are mounted on the bike', async () => {
      // ACT
      await service.actionsGroupComponents(3, BIKE_ID, OWNER_ID);

      // ASSERT: an action for a part the bike does not carry is work it cannot receive.
      expect(askedWhere()).toEqual(
        expect.objectContaining({
          event_action_targets: {
            some: {
              component_types: {
                component_group_id: 3,
                components_mounted: { some: { bike_id: BIKE_ID, is_active: true, is_deleted: { not: true } } },
              },
            },
          },
        }),
      );
    });

    it('omits front suspension actions on a bike with a rigid fork', async () => {
      // ARRANGE
      bikeWithSuspension(false, true);

      // ACT
      await service.actionsGroupComponents(3, BIKE_ID, OWNER_ID);

      // ASSERT: only the suspension the bike lacks is filtered out.
      expect(askedWhere()).toEqual(expect.objectContaining({ req_front_suspension: false }));
      expect(askedWhere().req_rear_suspension).toBeUndefined();
    });

    it('omits rear suspension actions on a hardtail', async () => {
      // ARRANGE
      bikeWithSuspension(true, false);

      // ACT
      await service.actionsGroupComponents(3, BIKE_ID, OWNER_ID);

      // ASSERT
      expect(askedWhere()).toEqual(expect.objectContaining({ req_rear_suspension: false }));
      expect(askedWhere().req_front_suspension).toBeUndefined();
    });

    it('offers every suspension action on a full suspension bike', async () => {
      // ARRANGE
      bikeWithSuspension(true, true);

      // ACT
      await service.actionsGroupComponents(3, BIKE_ID, OWNER_ID);

      // ASSERT: nothing to filter, so neither requirement is asked about.
      expect(askedWhere().req_front_suspension).toBeUndefined();
      expect(askedWhere().req_rear_suspension).toBeUndefined();
    });
  });

  describe('attachment upload', () => {
    // Only the fields the service reads - multer hands over far more than this.
    const file = (originalname: string, mimetype: string, size = 4): Express.Multer.File =>
      ({ originalname, mimetype, size, buffer: Buffer.from('file') }) as Express.Multer.File;

    it('compresses a photographed receipt on the way up', async () => {
      // ARRANGE
      mockStorage.uploadImageR2CloudFare.mockResolvedValue('https://cdn.test/service-attachments/abc.webp');

      // ACT
      const attachment = await service.uploadAttachment(file('receipt.jpg', 'image/jpeg', 2_400_000));

      // ASSERT: attachments live apart from bike photos, and the stored file is the
      // re-encoded one, so its type is no longer what the phone sent. The size is the one
      // that arrived - re-encoding happens inside the storage service, which answers with
      // a URL alone.
      expect(mockStorage.uploadImageR2CloudFare).toHaveBeenCalledWith(expect.any(Buffer), 'service-attachments');
      expect(attachment).toEqual({
        name: 'receipt.jpg',
        url: 'https://cdn.test/service-attachments/abc.webp',
        content_type: 'image/webp',
        size_bytes: 2_400_000,
      });
    });

    it('stores a PDF invoice untouched', async () => {
      // ARRANGE
      mockStorage.uploadPdfR2CloudFare.mockResolvedValue('https://cdn.test/service-attachments/abc.pdf');

      // ACT
      const attachment = await service.uploadAttachment(file('invoice.pdf', 'application/pdf', 1_258_291));

      // ASSERT: a PDF has nothing to resize, so it never reaches the image path - and its
      // size is exactly what ends up stored.
      expect(mockStorage.uploadPdfR2CloudFare).toHaveBeenCalledWith(expect.any(Buffer), 'service-attachments');
      expect(mockStorage.uploadImageR2CloudFare).not.toHaveBeenCalled();
      expect(attachment).toEqual({
        name: 'invoice.pdf',
        url: 'https://cdn.test/service-attachments/abc.pdf',
        content_type: 'application/pdf',
        size_bytes: 1_258_291,
      });
    });

    it('refuses a file that is neither an image nor a PDF', async () => {
      await expect(service.uploadAttachment(file('notes.txt', 'text/plain'))).rejects.toThrow(BadRequestException);
    });
  });

  describe('editing a saved service', () => {
    const EVENT_ID = 99;
    // Where the work was said to have happened before the correction.
    const OLD_DATE = new Date('2026-07-01T00:00:00.000Z');
    const OLD_WINDOW_START = new Date('2026-07-01T23:59:59.999Z');
    // Where the user moves it to: a month earlier.
    const NEW_DATE = new Date('2026-06-01T00:00:00.000Z');
    const NEW_WINDOW_START = new Date('2026-06-01T23:59:59.999Z');

    // The service as it stands, in the shape the edit reads it back in.
    const saved = (actions: unknown[] = []): Record<string, unknown> => ({
      id: EVENT_ID,
      bike_id: BIKE_ID,
      service_date: OLD_DATE,
      event_actions_done: actions,
    });

    const ordinaryAction = {
      id: 500,
      part_replaced: false,
      action_done_component_map: [{ component_mounted_id: 45 }],
    };

    const replacementAction = {
      id: 501,
      part_replaced: true,
      action_done_component_map: [{ component_mounted_id: 46 }],
    };

    // Rides answered per window, so the edit can tell the old date's wear from the new one's.
    const ridesByWindow = (byStart: Record<string, RideSum>): void => {
      mockTx.rides.aggregate.mockImplementation((args: { where: { started_at?: { gt?: Date; lte?: Date } } }) => {
        const window = args.where.started_at;
        const key = (window?.gt ?? window?.lte)?.toISOString() ?? '';
        return Promise.resolve(aggregateResult(window?.gt ? (byStart[key] ?? {}) : {}));
      });
    };

    beforeEach(() => {
      mockTx.events_bikes.findUnique.mockResolvedValue(saved());
      mockTx.components_mounted.findUnique.mockResolvedValue({
        id: 46,
        bike_id: BIKE_ID,
        component_type_id: 16,
        total_km: 300,
        total_time_min: 900,
        drivetrain_km: 250,
        suspension_min: 0,
        component_types: { component_type: 'Chain' },
      });
    });

    it('changes the note, the total and a price that turned out to be wrong', async () => {
      // ARRANGE
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([ordinaryAction]));

      // ACT
      await service.update(
        EVENT_ID,
        { note: 'Bike Shop XY', total_cost: 2400, actions_updated: [{ action_done_id: 500, partial_cost: 150 }] },
        OWNER_ID,
      );

      // ASSERT: scoped to the service, so an id from someone else's cannot be edited through it.
      expect(mockTx.event_actions_done.updateMany).toHaveBeenCalledWith({
        where: { id: 500, bike_event_id: EVENT_ID },
        data: { partial_cost: 150, note: undefined },
      });
      expect(mockTx.events_bikes.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: EVENT_ID },
          data: expect.objectContaining({ note: 'Bike Shop XY', total_cost: 2400 }),
        }),
      );
    });

    it('refuses to remove an action that replaced a part', async () => {
      // ARRANGE
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([replacementAction]));

      // ACT + ASSERT: the part it fitted may already carry rides or its own replacement,
      // so the removal is refused with something the UI can show - see ADR 0003.
      await expect(service.update(EVENT_ID, { actions_removed: [501] }, OWNER_ID)).rejects.toThrow(BadRequestException);
      expect(mockTx.event_actions_done.deleteMany).not.toHaveBeenCalled();
    });

    it('removes an ordinary action', async () => {
      // ARRANGE
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([ordinaryAction]));

      // ACT
      await service.update(EVENT_ID, { actions_removed: [500] }, OWNER_ID);

      // ASSERT
      expect(mockTx.event_actions_done.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [500] }, bike_event_id: EVENT_ID },
      });
    });

    it('rewinds every baseline when the service date moves earlier', async () => {
      // ARRANGE: 500 km ridden since the new date, 200 of it since the old one.
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([ordinaryAction]));
      ridesByWindow({
        [NEW_WINDOW_START.toISOString()]: { distance_m: 500_000, duration_min: 1500, drivetrain_meters: 400_000 },
        [OLD_WINDOW_START.toISOString()]: { distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000 },
      });
      mockTx.components_mounted.findUnique.mockResolvedValue({
        id: 45,
        bike_id: BIKE_ID,
        component_type_id: 16,
        total_km: 1000,
        total_time_min: 3000,
        drivetrain_km: 900,
        suspension_min: 0,
        component_types: { component_type: 'Chain' },
      });

      // ACT
      await service.update(EVENT_ID, { service_date: NEW_DATE.toISOString() }, OWNER_ID);

      // ASSERT: the baseline is what the part read on the new date, not the old one.
      expect(mockTx.action_done_component_map.update).toHaveBeenCalledWith({
        where: { event_action_done_id_component_mounted_id: { event_action_done_id: 500, component_mounted_id: 45 } },
        data: {
          km_at_time: 500,
          time_min_at_time: 1500,
          drivetrain_km_at_time: 500,
          suspension_min_at_time: 0,
        },
      });
    });

    it('carries a replaced part back to the new date, with the wear it picked up since', async () => {
      // ARRANGE: the part was fitted on the old date carrying 200 km of wear; from the new
      // date it would have been on the bike for 500.
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([replacementAction]));
      ridesByWindow({
        [NEW_WINDOW_START.toISOString()]: { distance_m: 500_000, duration_min: 1500, drivetrain_meters: 400_000 },
        [OLD_WINDOW_START.toISOString()]: { distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000 },
      });

      // ACT
      await service.update(EVENT_ID, { service_date: NEW_DATE.toISOString() }, OWNER_ID);

      // ASSERT: the part moves with the work, and gains the 300 km ridden between the two
      // dates on top of the 300 it already carried.
      expect(mockTx.components_mounted.update).toHaveBeenCalledWith({
        where: { id: 46 },
        data: expect.objectContaining({
          mounted_at: NEW_DATE,
          total_km: 600,
          total_time_min: 1800,
          drivetrain_km: 500,
        }),
      });

      // Its baselines stay at zero: on the service date the part had been ridden nowhere.
      expect(mockTx.action_done_component_map.update).not.toHaveBeenCalled();
    });

    it('takes the part that came off back to the new date with it', async () => {
      // ARRANGE
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([replacementAction]));

      // ACT
      await service.update(EVENT_ID, { service_date: NEW_DATE.toISOString() }, OWNER_ID);

      // ASSERT: the old part stopped being worn when the work happened, wherever that was.
      expect(mockTx.components_mounted.updateMany).toHaveBeenCalledWith({
        where: { bike_id: BIKE_ID, is_active: false, removed_at: OLD_DATE, component_type_id: 16 },
        data: { removed_at: NEW_DATE },
      });
    });

    it('leaves the baselines alone when the date is not touched', async () => {
      // ARRANGE
      mockTx.events_bikes.findUnique.mockResolvedValue(saved([ordinaryAction]));

      // ACT
      await service.update(EVENT_ID, { note: 'Typo fixed' }, OWNER_ID);

      // ASSERT
      expect(mockTx.action_done_component_map.update).not.toHaveBeenCalled();
      expect(mockTx.components_mounted.update).not.toHaveBeenCalled();
    });

    it('adds an action, freezing it at the service date like a new one', async () => {
      // ARRANGE: the work was a month ago and 200 km have been ridden since.
      mockTx.components_mounted.findMany.mockResolvedValue([
        { id: 45, total_km: 1000, total_time_min: 3000, drivetrain_km: 900, suspension_min: 2000 },
      ]);
      rides({ distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000, suspension_min: 400 });

      // ACT
      await service.update(
        EVENT_ID,
        {
          actions_done: [{ action_id: 1, part_replaced: false, mounted_components_involved: [45] }],
        } as Update_BikeEventDto,
        OWNER_ID,
      );

      // ASSERT: the same rewind a create would have applied.
      expect(mockTx.action_done_component_map.createMany).toHaveBeenCalledWith({
        data: [
          {
            event_action_done_id: 500,
            component_mounted_id: 45,
            km_at_time: 800,
            time_min_at_time: 2400,
            drivetrain_km_at_time: 750,
            suspension_min_at_time: 1600,
          },
        ],
      });
    });

    it('adds and removes attachments', async () => {
      // ACT
      await service.update(
        EVENT_ID,
        {
          attachments_added: [
            { name: 'invoice.pdf', url: 'https://cdn.test/a.pdf', content_type: 'application/pdf', size_bytes: 1024 },
          ],
          attachments_removed: [3],
        },
        OWNER_ID,
      );

      // ASSERT
      expect(mockTx.bike_event_attachments.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [3] }, bike_event_id: EVENT_ID },
      });
      expect(mockTx.bike_event_attachments.createMany).toHaveBeenCalledWith({
        data: [
          {
            bike_event_id: EVENT_ID,
            name: 'invoice.pdf',
            url: 'https://cdn.test/a.pdf',
            content_type: 'application/pdf',
            size_bytes: 1024,
          },
        ],
      });
    });

    describe('the Place', () => {
      // The row the edit wrote for the service itself.
      const writtenService = (): Record<string, unknown> =>
        (mockTx.events_bikes.update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

      it('leaves the Place as it is when the edit does not mention it', async () => {
        await service.update(EVENT_ID, { note: 'Typo fixed' }, OWNER_ID);

        expect(writtenService()).not.toHaveProperty('place');
        expect(writtenService()).not.toHaveProperty('shop_name');
      });

      it('clears the shop name when a Service moves from a shop to home', async () => {
        await service.update(EVENT_ID, { place: 'HOME' }, OWNER_ID);

        expect(writtenService()).toMatchObject({ place: 'HOME', shop_name: null });
      });

      it('sets both when a Service moves from home to a named shop', async () => {
        await service.update(EVENT_ID, { place: 'SHOP', shop_name: ' Bike Centrum ' }, OWNER_ID);

        expect(writtenService()).toMatchObject({ place: 'SHOP', shop_name: 'Bike Centrum' });
      });

      it('takes the Place back to not recorded, name and all', async () => {
        await service.update(EVENT_ID, { place: null }, OWNER_ID);

        expect(writtenService()).toMatchObject({ place: null, shop_name: null });
      });

      it.each([
        ['alone', {}],
        ['on a Service done at home', { place: 'HOME' as const }],
        ['on a Place taken back to not recorded', { place: null }],
      ])('refuses a shop name sent %s', async (_, place) => {
        await expect(service.update(EVENT_ID, { ...place, shop_name: 'Bike Centrum' }, OWNER_ID)).rejects.toThrow(
          BadRequestException,
        );
        expect(mockTx.events_bikes.update).not.toHaveBeenCalled();
      });

      it('rewrites no Wear Baseline when only the Place changes', async () => {
        mockTx.events_bikes.findUnique.mockResolvedValue(saved([ordinaryAction]));

        await service.update(EVENT_ID, { place: 'SHOP', shop_name: 'Bike Centrum' }, OWNER_ID);

        expect(mockTx.action_done_component_map.update).not.toHaveBeenCalled();
        expect(mockTx.components_mounted.update).not.toHaveBeenCalled();
      });
    });

    it('records an attachment with no size on it as having none', async () => {
      // ACT: an older client, or a caller that never learned the field.
      await service.update(
        EVENT_ID,
        { attachments_added: [{ name: 'invoice.pdf', url: 'https://cdn.test/a.pdf', content_type: 'application/pdf' }] },
        OWNER_ID,
      );

      // ASSERT: null rather than zero - the size is unknown, not empty.
      expect(mockTx.bike_event_attachments.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ size_bytes: null })],
      });
    });
  });

  // Where the work was done: Home, or a Shop with an optional name (ADR 0037).
  describe('the Place of a new service', () => {
    // The row create wrote for the service itself.
    const writtenService = (): Record<string, unknown> =>
      (mockTx.events_bikes.create.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

    it('saves a Service done at home with no shop name', async () => {
      await service.create(dto({ place: 'HOME' }), OWNER_ID);

      expect(writtenService()).toMatchObject({ place: 'HOME', shop_name: null });
    });

    it('saves the shop name trimmed, so the same shop reads the same', async () => {
      await service.create(dto({ place: 'SHOP', shop_name: ' Bike Centrum ' }), OWNER_ID);

      expect(writtenService()).toMatchObject({ place: 'SHOP', shop_name: 'Bike Centrum' });
    });

    it.each(['', '   '])('saves a shop with a blank name (%p) as a shop with no name', async (blank) => {
      await service.create(dto({ place: 'SHOP', shop_name: blank }), OWNER_ID);

      expect(writtenService()).toMatchObject({ place: 'SHOP', shop_name: null });
    });

    it('saves a shop with no name at all', async () => {
      await service.create(dto({ place: 'SHOP' }), OWNER_ID);

      expect(writtenService()).toMatchObject({ place: 'SHOP', shop_name: null });
    });

    it('leaves the Place not recorded when none is sent', async () => {
      await service.create(dto(), OWNER_ID);

      // Not recorded is null in the column, never Home.
      expect(writtenService().place ?? null).toBeNull();
      expect(writtenService().shop_name ?? null).toBeNull();
    });

    it.each([
      ['a Service done at home', { place: 'HOME' as const }],
      ['no Place at all', {}],
    ])('refuses a shop name on %s', async (_, place) => {
      await expect(service.create(dto({ ...place, shop_name: 'Bike Centrum' }), OWNER_ID)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockTx.events_bikes.create).not.toHaveBeenCalled();
    });
  });

  // The names the owner typed on earlier Services, offered back as they type a new one.
  describe('shop suggestions', () => {
    const STRANGER_ID = 8;

    interface ShopRow {
      id: number;
      service_date: Date | null;
      is_deleted: boolean;
      place: 'HOME' | 'SHOP' | null;
      shop_name: string | null;
      bikes: { user_id: number; is_deleted: boolean };
    }

    interface ShopWhere {
      bikes: { user_id: number; is_deleted?: { not: boolean } };
      is_deleted?: { not: boolean };
      place?: string;
      shop_name?: { not: null };
    }

    let nextId = 1;
    // One Service at a named shop on the owner's bike in use, unless a test says otherwise.
    const shop = (name: string | null, date: string | null, overrides: Partial<ShopRow> = {}): ShopRow => ({
      id: nextId++,
      service_date: date === null ? null : new Date(date),
      is_deleted: false,
      place: 'SHOP',
      shop_name: name,
      bikes: { user_id: OWNER_ID, is_deleted: false },
      ...overrides,
    });

    // A flag filter as Prisma reads `{ not: true }`: every row whose flag is anything else.
    const passes = (flag: boolean, filter?: { not: boolean }): boolean => filter === undefined || flag !== filter.not;

    // The database answers the query's own where, so a test reads what the service made of it.
    const database = (rows: ShopRow[]): void => {
      mockPrisma.events_bikes.findMany.mockImplementation(({ where }: { where: ShopWhere }) =>
        Promise.resolve(
          rows.filter(
            (row) =>
              row.bikes.user_id === where.bikes.user_id &&
              passes(row.bikes.is_deleted, where.bikes.is_deleted) &&
              passes(row.is_deleted, where.is_deleted) &&
              (where.place === undefined || row.place === where.place) &&
              (where.shop_name === undefined || row.shop_name !== null),
          ),
        ),
      );
    };

    it('offers the latest used shop first and the undated ones last', async () => {
      database([
        shop('Kolo Servis', '2026-03-01T00:00:00.000Z'),
        shop('Undated Bikes', null),
        shop('Bike Centrum', '2026-07-01T00:00:00.000Z'),
        // The same day twice: the one recorded later comes first.
        shop('Trail Garage', '2026-05-01T00:00:00.000Z'),
        shop('Velo Praha', '2026-05-01T00:00:00.000Z'),
      ]);

      expect(await service.shopNames(OWNER_ID)).toEqual([
        'Bike Centrum',
        'Velo Praha',
        'Trail Garage',
        'Kolo Servis',
        'Undated Bikes',
      ]);
    });

    it('offers a shop once whatever its capitals, spelled as it was last typed', async () => {
      database([
        shop('bike centrum', '2026-03-01T00:00:00.000Z'),
        shop('Bike Centrum', '2026-07-01T00:00:00.000Z'),
        shop('BIKE CENTRUM', '2026-05-01T00:00:00.000Z'),
      ]);

      expect(await service.shopNames(OWNER_ID)).toEqual(['Bike Centrum']);
    });

    it('leaves out home Services, unnamed shops and deleted services', async () => {
      database([
        shop('Bike Centrum', '2026-07-01T00:00:00.000Z'),
        shop(null, '2026-07-02T00:00:00.000Z'),
        shop('Garage', '2026-07-03T00:00:00.000Z', { place: 'HOME' }),
        shop('Mistake Bikes', '2026-07-04T00:00:00.000Z', { is_deleted: true }),
      ]);

      expect(await service.shopNames(OWNER_ID)).toEqual(['Bike Centrum']);
    });

    it("counts the shops used on the owner's archived bikes", async () => {
      database([shop('Old Shop', '2025-07-01T00:00:00.000Z', { bikes: { user_id: OWNER_ID, is_deleted: true } })]);

      expect(await service.shopNames(OWNER_ID)).toEqual(['Old Shop']);
    });

    it("never offers another owner's shops", async () => {
      database([shop('Their Shop', '2026-07-01T00:00:00.000Z', { bikes: { user_id: STRANGER_ID, is_deleted: false } })]);

      expect(await service.shopNames(OWNER_ID)).toEqual([]);
    });

    it('offers at most twenty names, the latest ones', async () => {
      database([
        ...Array.from({ length: 25 }, (_, day) =>
          shop(`Shop ${day + 1}`, new Date(Date.UTC(2026, 0, day + 1)).toISOString()),
        ),
        // The usual shop's repeat visits are one name, not five of the twenty.
        ...Array.from({ length: 5 }, (_, day) =>
          shop('shop 25', new Date(Date.UTC(2026, 1, day + 1)).toISOString()),
        ),
      ]);

      const names = await service.shopNames(OWNER_ID);

      expect(names).toHaveLength(20);
      expect(names[0]).toBe('shop 25');
      expect(names.at(-1)).toBe('Shop 6');
    });
  });

  describe('history', () => {
    const historyRow = {
      id: 99,
      bike_id: BIKE_ID,
      service_date: SERVICE_DATE,
      created_at: SERVICE_DATE,
      total_cost: new Prisma.Decimal(350.5),
      place: 'SHOP',
      shop_name: 'Bike Centrum',
      bikes: { bike_brand: 'Santa Cruz', bike_model: 'Hightower', year: 2022 },
      event_actions_done: [
        { events_action: { action_name: 'Chain Replacement', i18n_key: 'action.chainReplacement' } },
        { events_action: { action_name: 'Brake bleed', i18n_key: 'action.bleed' } },
      ],
    };

    it('returns cards with a total, newest work first', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findMany.mockResolvedValue([historyRow]);
      mockPrisma.events_bikes.count.mockResolvedValue(12);

      // ACT
      const result = await service.history(OWNER_ID, 3, 0);

      // ASSERT: everything a card renders, and the total it pages against.
      expect(result.total).toBe(12);
      expect(result.items).toEqual([
        {
          id: 99,
          bike_id: BIKE_ID,
          bike_name: 'Santa Cruz Hightower 2022',
          service_date: SERVICE_DATE,
          action_count: 2,
          actions: [
            { name: 'Chain Replacement', i18n_key: 'action.chainReplacement' },
            { name: 'Brake bleed', i18n_key: 'action.bleed' },
          ],
          total_cost: 350.5,
          place: 'SHOP',
          shop_name: 'Bike Centrum',
        },
      ]);

      // Sorted by when the work happened, not when it was typed in, and by id after that
      // so a day carrying several services pages the same way every time.
      expect(mockPrisma.events_bikes.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ service_date: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
          take: 3,
          skip: 0,
        }),
      );
    });

    it('reads a service recorded before the Place existed as having none', async () => {
      mockPrisma.events_bikes.findMany.mockResolvedValue([{ ...historyRow, place: null, shop_name: null }]);
      mockPrisma.events_bikes.count.mockResolvedValue(1);

      const result = await service.history(OWNER_ID, 3, 0);

      expect(result.items[0]).toMatchObject({ place: null, shop_name: null });
    });

    it('falls back to a default page when no limit is asked for', async () => {
      // ARRANGE: an absent query parameter reaches the service as NaN.
      mockPrisma.events_bikes.findMany.mockResolvedValue([]);
      mockPrisma.events_bikes.count.mockResolvedValue(0);

      // ACT
      await service.history(OWNER_ID, Number.NaN, Number.NaN);

      // ASSERT: a page, not an empty one.
      expect(mockPrisma.events_bikes.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 20, skip: 0 }));
    });

    it("refuses to page through someone else's bike", async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue(null);

      await expect(service.history(OWNER_ID, Number.NaN, Number.NaN, 4711)).rejects.toThrow(ForbiddenException);
    });

    it('narrows the list to the period asked for, with the closing day inside it', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findMany.mockResolvedValue([]);
      mockPrisma.events_bikes.count.mockResolvedValue(0);

      // ACT
      await service.history(OWNER_ID, Number.NaN, Number.NaN, undefined, '2025-03-01', '2025-03-31');

      // ASSERT: the window closes at the end of 31 March, so work dated that day counts.
      expect(mockPrisma.events_bikes.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            service_date: { gte: new Date(2025, 2, 1), lt: new Date(2025, 3, 1) },
          }),
        }),
      );
    });

    it('leaves the period open at either end when only one date is given', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findMany.mockResolvedValue([]);
      mockPrisma.events_bikes.count.mockResolvedValue(0);

      // ACT: everything from March onwards, with no closing date.
      await service.history(OWNER_ID, Number.NaN, Number.NaN, undefined, '2025-03-01', undefined);

      // ASSERT
      expect(mockPrisma.events_bikes.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ service_date: { gte: new Date(2025, 2, 1) } }),
        }),
      );
    });

    it('asks for no date window at all when the period is every service', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findMany.mockResolvedValue([]);
      mockPrisma.events_bikes.count.mockResolvedValue(0);

      // ACT
      await service.history(OWNER_ID, Number.NaN, Number.NaN);

      // ASSERT: no service_date key, so the services carrying no date are counted too.
      const [call] = mockPrisma.events_bikes.findMany.mock.calls.at(-1) as [{ where: Record<string, unknown> }];
      expect(call.where).not.toHaveProperty('service_date');
    });

    describe('month totals', () => {
      const SEPT = new Date(2026, 8, 20);
      const AUG = new Date(2026, 7, 5);

      const pageRow = (serviceDate: Date | null, id = 1): typeof historyRow =>
        ({ ...historyRow, id, service_date: serviceDate }) as unknown as typeof historyRow;
      const totalRow = (serviceDate: Date | null, cost: number | null): Record<string, unknown> => ({
        service_date: serviceDate,
        total_cost: cost === null ? null : new Prisma.Decimal(cost),
      });
      const totalsWhere = (): Record<string, unknown> =>
        (mockPrisma.events_bikes.findMany.mock.calls[1] as [{ where: Record<string, unknown> }])[0].where;

      beforeEach(() => {
        mockPrisma.events_bikes.count.mockResolvedValue(45);
      });

      it('sums every service in each month on the page, not only the rows shown', async () => {
        // ARRANGE: the page holds one September and one August row; the months hold more.
        mockPrisma.events_bikes.findMany
          .mockResolvedValueOnce([pageRow(SEPT, 2), pageRow(AUG, 1)])
          .mockResolvedValueOnce([
            totalRow(new Date(2026, 8, 20), 1000),
            totalRow(new Date(2026, 8, 1), 290.5),
            totalRow(new Date(2026, 7, 31), 9100),
            totalRow(new Date(2026, 7, 2), null),
          ]);

        // ACT
        const result = await service.history(OWNER_ID, 2, 0);

        // ASSERT: newest month first, the unpriced service counted but adding nothing.
        expect(result.month_totals).toEqual([
          { month: '2026-09', service_count: 2, total_cost: 1290.5 },
          { month: '2026-08', service_count: 2, total_cost: 9100 },
        ]);
      });

      it('counts whole months under the same filter the list uses', async () => {
        // ARRANGE
        mockPrisma.events_bikes.findMany.mockResolvedValueOnce([pageRow(SEPT, 2), pageRow(AUG, 1)]).mockResolvedValueOnce([]);

        // ACT: one bike, one period.
        await service.history(OWNER_ID, 2, 0, BIKE_ID, '2026-01-01', '2026-12-31');

        // ASSERT: the list's own where, narrowed to 1 August up to 1 October.
        const [listCall] = mockPrisma.events_bikes.findMany.mock.calls[0] as [{ where: Record<string, unknown> }];
        expect(totalsWhere()).toEqual({
          AND: [listCall.where, { OR: [{ service_date: { gte: new Date(2026, 7, 1), lt: new Date(2026, 9, 1) } }] }],
        });
        expect(listCall.where).toMatchObject({
          bike_id: BIKE_ID,
          service_date: { gte: new Date(2026, 0, 1), lt: new Date(2027, 0, 1) },
        });
      });

      it('gives the services with no date one entry of their own when they reach the page', async () => {
        // ARRANGE
        mockPrisma.events_bikes.findMany
          .mockResolvedValueOnce([pageRow(AUG, 2), pageRow(null, 1)])
          .mockResolvedValueOnce([totalRow(AUG, 100), totalRow(null, 50), totalRow(null, null)]);

        // ACT
        const result = await service.history(OWNER_ID, 2, 0);

        // ASSERT: undated last, as in the list.
        expect(result.month_totals).toEqual([
          { month: '2026-08', service_count: 1, total_cost: 100 },
          { month: null, service_count: 2, total_cost: 50 },
        ]);
        expect(totalsWhere()).toMatchObject({
          AND: [
            expect.anything(),
            { OR: [{ service_date: { gte: new Date(2026, 7, 1), lt: new Date(2026, 8, 1) } }, { service_date: null }] },
          ],
        });
      });

      it('gives a month split across two pages the same totals on both', async () => {
        // ARRANGE: September spans the end of page one and the start of page two.
        const september = [totalRow(new Date(2026, 8, 20), 100), totalRow(new Date(2026, 8, 2), 200)];
        mockPrisma.events_bikes.findMany
          .mockResolvedValueOnce([pageRow(new Date(2026, 8, 20), 2)])
          .mockResolvedValueOnce(september)
          .mockResolvedValueOnce([pageRow(new Date(2026, 8, 2), 1)])
          .mockResolvedValueOnce(september);

        // ACT
        const first = await service.history(OWNER_ID, 1, 0);
        const second = await service.history(OWNER_ID, 1, 1);

        // ASSERT: the totals query is never paged.
        expect(first.month_totals).toEqual([{ month: '2026-09', service_count: 2, total_cost: 300 }]);
        expect(second.month_totals).toEqual(first.month_totals);
        expect(mockPrisma.events_bikes.findMany.mock.calls[3][0]).not.toHaveProperty('skip');
      });

      it('asks nothing more for an empty page', async () => {
        // ARRANGE
        mockPrisma.events_bikes.findMany.mockResolvedValueOnce([]);

        // ACT
        const result = await service.history(OWNER_ID, 2, 0);

        // ASSERT
        expect(result.month_totals).toEqual([]);
        expect(mockPrisma.events_bikes.findMany).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('the History Totals', () => {
    beforeEach(() => {
      mockPrisma.events_bikes.aggregate.mockResolvedValue({
        _sum: { total_cost: new Prisma.Decimal(1245.5) },
        _count: { _all: 24 },
      });
      mockPrisma.event_actions_done.count.mockResolvedValue(7);
    });

    it('sums the spend, the services and the replacements of the filtered history', async () => {
      // ACT
      const result = await service.historyTotals(OWNER_ID);

      // ASSERT
      expect(result).toEqual({ total_cost: 1245.5, service_count: 24, replacement_count: 7 });
    });

    it('reads a history that carries no costs as nothing spent rather than as nothing at all', async () => {
      // ARRANGE: every service was recorded without a price.
      mockPrisma.events_bikes.aggregate.mockResolvedValue({
        _sum: { total_cost: null },
        _count: { _all: 3 },
      });

      // ACT
      const result = await service.historyTotals(OWNER_ID);

      // ASSERT: three services, and a spend of zero - not a missing number.
      expect(result.total_cost).toBe(0);
      expect(result.service_count).toBe(3);
    });

    it('counts the same period the list is narrowed to', async () => {
      // ACT
      await service.historyTotals(OWNER_ID, undefined, '2025-01-01', '2025-12-31');

      // ASSERT
      expect(mockPrisma.events_bikes.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            service_date: { gte: new Date(2025, 0, 1), lt: new Date(2026, 0, 1) },
          }),
        }),
      );
    });

    it("refuses to total up someone else's bike", async () => {
      mockPrisma.bikes.findFirst.mockResolvedValue(null);

      await expect(service.historyTotals(OWNER_ID, 4711)).rejects.toThrow(ForbiddenException);
    });
  });

  // An Archived Bike keeps its whole history and stops counting anywhere else (ADR 0024).
  describe('an archived bike', () => {
    beforeEach(() => {
      mockPrisma.events_bikes.findMany.mockResolvedValue([]);
      mockPrisma.events_bikes.count.mockResolvedValue(0);
      mockPrisma.events_bikes.aggregate.mockResolvedValue({
        _sum: { total_cost: new Prisma.Decimal(0) },
        _count: { _all: 0 },
      });
      mockPrisma.event_actions_done.count.mockResolvedValue(0);
    });

    it('leaves its services out of the history list', async () => {
      await service.history(OWNER_ID, 20, 0);

      const { where } = mockPrisma.events_bikes.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(where.bikes).toEqual({ user_id: OWNER_ID, is_deleted: { not: true } });
    });

    it('leaves its services out of the count under that list', async () => {
      await service.history(OWNER_ID, 20, 0);

      const listWhere = (mockPrisma.events_bikes.findMany.mock.calls[0][0] as { where: unknown }).where;
      expect(mockPrisma.events_bikes.count).toHaveBeenCalledWith({ where: listWhere });
    });

    it('leaves its spend out of the History Totals and out of the Replacement count', async () => {
      await service.historyTotals(OWNER_ID);

      const { where } = mockPrisma.events_bikes.aggregate.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(where.bikes).toEqual({ user_id: OWNER_ID, is_deleted: { not: true } });
      expect(mockPrisma.event_actions_done.count).toHaveBeenCalledWith({
        where: { part_replaced: true, events_bikes: where },
      });
    });

    it('still serves its own service history', async () => {
      await service.findAllBikeEvents(BIKE_ID, OWNER_ID);

      expect(mockPrisma.bikes.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: BIKE_ID, user_id: OWNER_ID } }),
      );
    });

    it('refuses a service on it being edited or deleted', async () => {
      // The service is unreachable to a write, so ownership answers with nothing.
      mockPrisma.events_bikes.findFirst.mockResolvedValue(null);

      await expect(service.update(99, { note: 'Forgotten' }, OWNER_ID)).rejects.toThrow(ForbiddenException);
      await expect(service.softDelete(99, OWNER_ID)).rejects.toThrow(ForbiddenException);
      expect(mockPrisma.events_bikes.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 99, bikes: { user_id: OWNER_ID, is_deleted: { not: true } } },
        }),
      );
    });

    // Reading the record is the point of keeping it, so the detail is not refused the way
    // the edit above is.
    it('does not refuse the detail of a service it kept', async () => {
      mockPrisma.events_bikes.findFirst.mockResolvedValue({ id: 99 });
      mockPrisma.events_bikes.findUnique.mockResolvedValue(null);

      await service.findById(99, OWNER_ID).catch(() => undefined);

      expect(mockPrisma.events_bikes.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 99, bikes: { user_id: OWNER_ID } } }),
      );
    });

    it('refuses a new service recorded against it', async () => {
      // The archived bike is unreachable to a write, so ownership answers with nothing.
      mockPrisma.bikes.findFirst.mockResolvedValue(null);

      await expect(service.create(dto(), OWNER_ID)).rejects.toThrow(ForbiddenException);
      expect(mockPrisma.bikes.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: BIKE_ID, user_id: OWNER_ID, is_deleted: { not: true } } }),
      );
    });
  });

  describe('the service detail', () => {
    // One recorded action, as the detail query reads it back: the catalogue action it came
    // from with its tags, and the component whose wear it froze.
    const savedAction = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
      id: 500,
      event_action_id: 3,
      note: 'Shimano XT',
      partial_cost: null,
      bike_km_at_time: 2450,
      bike_minutes_at_time: 4080,
      events_action: {
        action_name: 'Brake bleed',
        i18n_key: 'action.bleed',
        replace_action: false,
        event_action_tags: [{ id: 7, event_action_tag: 'Full Flush', i18n_key: 'actionTag.fullFlush', user_id: null }],
      },
      action_done_component_map: [
        {
          km_at_time: 800,
          time_min_at_time: 2400,
          drivetrain_km_at_time: 750,
          suspension_min_at_time: 1600,
          components_mounted: {
            id: 45,
            component_type_id: 16,
            component_desc: 'SRAM Code RSC',
            position: 'front',
            component_types: { component_type: 'Brake Caliper', i18n_key: 'component.brakeCaliper' },
          },
        },
      ],
      ...overrides,
    });

    const savedService = (actions: Record<string, unknown>[]): Record<string, unknown> => ({
      id: 99,
      bike_id: BIKE_ID,
      note: 'Bike Shop XY',
      total_cost: 2400,
      service_date: SERVICE_DATE,
      created_at: SERVICE_DATE,
      updated_at: null,
      bikes: { user_id: OWNER_ID, bike_brand: 'Santa Cruz', bike_model: 'Hightower', year: 2022 },
      event_actions_done: actions,
      bike_event_attachments: [],
    });

    it('names the bike by what it is and reports the odometer as it stood on the service date', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findUnique.mockResolvedValue(savedService([savedAction()]));

      // ACT
      const detail = await service.findById(99, OWNER_ID);

      // ASSERT: the bike at the time of the work, not as it reads today.
      expect(detail.bike_name).toBe('Santa Cruz Hightower 2022');
      expect(detail.bike_km_at_time).toBe(2450);
      expect(detail.bike_minutes_at_time).toBe(4080);
    });

    it('carries the catalogue tags of every action it lists', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findUnique.mockResolvedValue(savedService([savedAction()]));

      // ACT
      const detail = await service.findById(99, OWNER_ID);

      // ASSERT: what the job included, from the catalogue - it is never recorded per
      // occasion, see ADR 0004.
      expect(detail.actions_done[0].action_done_id).toBe(500);
      expect(detail.actions_done[0].tags).toEqual([
        { id: 7, tag: 'Full Flush', i18n_key: 'actionTag.fullFlush', custom: false },
      ]);
      expect(detail.actions_done[0].mounted_components[0].component_type_id).toBe(16);
    });

    it('reports an action with no price recorded as having none', async () => {
      // ARRANGE: work the user did themselves, entered without a figure.
      mockPrisma.events_bikes.findUnique.mockResolvedValue(savedService([savedAction()]));

      // ACT
      const detail = await service.findById(99, OWNER_ID);

      // ASSERT: no price is not the same as a price of zero.
      expect(detail.actions_done[0].partial_cost).toBeNull();
    });

    it('says where the work was done, as it was recorded', async () => {
      mockPrisma.events_bikes.findUnique.mockResolvedValue({
        ...savedService([savedAction()]),
        place: 'SHOP',
        shop_name: 'Bike Centrum',
      });

      const detail = await service.findById(99, OWNER_ID);

      expect(detail).toMatchObject({ place: 'SHOP', shop_name: 'Bike Centrum' });
    });

    it('reads a service recorded before the Place existed as having none', async () => {
      mockPrisma.events_bikes.findUnique.mockResolvedValue({
        ...savedService([savedAction()]),
        place: null,
        shop_name: null,
      });

      const detail = await service.findById(99, OWNER_ID);

      expect(detail).toMatchObject({ place: null, shop_name: null });
    });

    it('has no odometer reading on a service that carries no actions', async () => {
      // ARRANGE
      mockPrisma.events_bikes.findUnique.mockResolvedValue(savedService([]));

      // ACT
      const detail = await service.findById(99, OWNER_ID);

      // ASSERT: nothing froze the odometer, so there is nothing to report.
      expect(detail.bike_km_at_time).toBeNull();
      expect(detail.bike_minutes_at_time).toBeNull();
    });
  });

  it('subtracts nothing for a service dated today, whatever was ridden today', async () => {
    // ARRANGE: the wizard sends a day, so a service recorded this evening arrives as
    // midnight - with this morning's ride sitting after it.
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    mockTx.components_mounted.findMany.mockResolvedValue([]);
    rides({});

    // ACT
    await service.create(dto({ service_date: today.toISOString(), actions_done: [] }), OWNER_ID);

    // ASSERT: the window opens after every hour of today, so no ride can fall inside it.
    const windowCall = mockTx.rides.aggregate.mock.calls.find(
      ([args]: [{ where: { started_at?: { gt?: Date } } }]) => args.where.started_at?.gt !== undefined,
    );
    const windowStart = (windowCall as [{ where: { started_at: { gt: Date } } }])[0].where.started_at.gt;
    expect(windowStart.getTime()).toBeGreaterThan(Date.now());
  });

  it('does not seed suspension minutes onto a part that never sees them', async () => {
    // ARRANGE: a chain. Ride sync adds suspension minutes to forks and shocks only.
    mockTx.components_mounted.findMany.mockResolvedValue([]);
    mockTx.components_mounted.create.mockResolvedValue({ id: 46 });
    mockTx.component_types.findUnique.mockResolvedValue({ component_type: 'Chain' });
    rides({ distance_m: 200_000, duration_min: 600, drivetrain_meters: 150_000, suspension_min: 400 });

    // ACT
    await service.create(
      dto({
        actions_replaced: [
          {
            old_component_mounted_id: 45,
            component_type_id: 16,
            new_component_desc: 'Shimano XT Chain HG-701',
            action_id: 2,
          },
        ],
      }),
      OWNER_ID,
    );

    // ASSERT: distance and drivetrain carry over, suspension does not.
    expect(mockTx.components_mounted.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ total_km: 200, drivetrain_km: 150, suspension_min: 0 }),
      }),
    );
  });

  // What the owner set on the part that came off follows the job onto the part that went
  // on: their own Service Interval and their mute (ADR 0033). The Extension and the
  // announced band stay behind - a new chain is born neither deferred nor already
  // announced.
  describe('settings carried over by a Replacement', () => {
    // The Replacement every test here records: part 45 comes off, part 46 goes on.
    const replacement = (): Create_BikeEventDto =>
      dto({
        actions_replaced: [
          {
            old_component_mounted_id: 45,
            component_type_id: 16,
            new_component_desc: 'Shimano XT Chain HG-701',
            action_id: 2,
          },
        ],
      });

    // The state rows the old part carries, as the copy's own filter hands them over: only
    // what is worth copying, and only the columns that are copied.
    function oldPartHolds(
      rows: { event_actions_id: number; interval_override: number | null; notify: boolean }[],
    ): void {
      mockTx.tracked_action_state.findMany.mockResolvedValue(rows);
    }

    beforeEach(() => {
      mockTx.components_mounted.findMany.mockResolvedValue([]);
      mockTx.components_mounted.create.mockResolvedValue({ id: 46 });
      mockTx.component_types.findUnique.mockResolvedValue({ component_type: 'Chain' });
    });

    // The owner does not have to say "2 500 km" again every time they fit a new chain.
    it('carries the interval and the mute onto the new part', async () => {
      oldPartHolds([{ event_actions_id: 2, interval_override: 2500, notify: false }]);

      await service.create(replacement(), OWNER_ID);

      expect(mockTx.tracked_action_state.createMany).toHaveBeenCalledWith({
        data: [{ component_mounted_id: 46, event_actions_id: 2, interval_override: 2500, notify: false }],
      });
    });

    // All of the part's jobs, not only the one the Replacement was: a muted chain
    // lubrication stays muted through a chain swap.
    it('carries every job the old part held a setting for', async () => {
      oldPartHolds([
        { event_actions_id: 2, interval_override: 2500, notify: true },
        { event_actions_id: 3, interval_override: null, notify: false },
      ]);

      await service.create(replacement(), OWNER_ID);

      expect(mockTx.tracked_action_state.createMany).toHaveBeenCalledWith({
        data: [
          { component_mounted_id: 46, event_actions_id: 2, interval_override: 2500, notify: true },
          { component_mounted_id: 46, event_actions_id: 3, interval_override: null, notify: false },
        ],
      });
    });

    // The Extension, its timestamps and the announced band belong to the cycle that just
    // ended, so the copy neither reads them nor writes them.
    it('carries nothing of the Extension or the announced band', async () => {
      oldPartHolds([{ event_actions_id: 2, interval_override: 2500, notify: true }]);

      await service.create(replacement(), OWNER_ID);

      const [written] = mockTx.tracked_action_state.createMany.mock.calls[0] as [{ data: Record<string, unknown>[] }];
      expect(Object.keys(written.data[0]).sort()).toEqual([
        'component_mounted_id',
        'event_actions_id',
        'interval_override',
        'notify',
      ]);
    });

    // A row saying only "follow the plan, announce as usual" says nothing worth writing.
    it('leaves no row on the new part when the old one had nothing to say', async () => {
      oldPartHolds([]);

      await service.create(replacement(), OWNER_ID);

      expect(mockTx.tracked_action_state.createMany).not.toHaveBeenCalled();
    });

    // A new chain is born neither deferred nor already announced: the old part's Extension
    // and band are not settings, so the filter never hands them over and no row is written.
    it('leaves the new part with no row when the old one carried only an Extension', async () => {
      oldPartHolds([]);

      await service.create(replacement(), OWNER_ID);

      expect(mockTx.tracked_action_state.createMany).not.toHaveBeenCalled();
      expect(mockTx.tracked_action_state.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ select: { event_actions_id: true, interval_override: true, notify: true } }),
      );
    });

    // Which rows are worth copying is asked of the database, so a part following the plan
    // on every job is never even read into memory.
    it('asks only for the rows that carry a setting', async () => {
      await service.create(replacement(), OWNER_ID);

      expect(mockTx.tracked_action_state.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            component_mounted_id: 45,
            OR: [{ interval_override: { not: null } }, { notify: false }],
          },
        }),
      );
    });
  });

  // Recording, correcting or removing a service moves the Wear Baselines the readings are
  // measured from, so each path hands Service Tracking the bike to re-read. What the new
  // readings say, and whether they announce anything, is decided there and tested there.
  describe('the Service Tracking evaluation', () => {
    it('evaluates the bike a service was recorded on', async () => {
      await service.create(dto(), OWNER_ID);

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });

    it('evaluates the bike a service was edited on', async () => {
      await service.update(99, { note: 'Corrected' }, OWNER_ID);

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });

    // A deleted service holds no baseline, so every reading it was holding down climbs
    // again - and has to be able to announce that.
    it('evaluates the bike a service was deleted from', async () => {
      await service.softDelete(99, OWNER_ID);

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });

    it('evaluates the bike a service was hard deleted from', async () => {
      await service.hardDelete(99, OWNER_ID);

      expect(mockServiceTracking.evaluateBike).toHaveBeenCalledWith(BIKE_ID, OWNER_ID);
    });
  });
});
