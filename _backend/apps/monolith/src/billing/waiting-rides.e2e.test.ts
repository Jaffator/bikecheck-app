import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import { AppModule } from '../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { StravaEventsService, type StravaActivityData } from '../strava/strava.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const UNLOCK_WAIT_MS = 10_000;

describe('Rides waiting for a Locked Bike (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let strava: StravaEventsService;
  let riderId: number;
  let token: string | undefined;
  let first: number;
  let locked: number;

  const stamp = Date.now();
  const name = `waiting-${stamp}`;
  const athleteId = stamp % 1_000_000_000;
  const gearId = `b${stamp}`;
  const storage = { uploadImageR2CloudFare: jest.fn().mockResolvedValue('https://storage.test/bike.webp') };

  const as = (test: request.Test): request.Test => test.set('Authorization', `Bearer ${token}`);
  const get = (path: string): request.Test => as(request(app.getHttpServer()).get(`/api${path}`));
  const post = (path: string): request.Test => as(request(app.getHttpServer()).post(`/api${path}`));

  const signUp = async (): Promise<void> => {
    const credentials = { email: `${name}@bikecheck.test`, password: 'abcd1234' };
    const from = (path: string): request.Test =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', '10.1.0.2');
    await from('/api/auth/register')
      .send({ name, ...credentials })
      .expect(201);
    const user = await prisma.users.update({
      where: { email: credentials.email },
      data: { email_verified_at: new Date(), strava_athlete_id: String(athleteId) },
    });
    const login = await from('/api/auth/login').send(credentials).expect(200);
    riderId = user.id;
    token = setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
  };

  const addBike = async (model: string): Promise<number> => {
    const bike = {
      bike_brand: 'Canyon',
      bike_model: model,
      ebike: false,
      has_front_suspension: true,
      has_rear_suspension: true,
    };
    const response = await post('/bike/create')
      .field('data', JSON.stringify({ bike, components: [] }))
      .expect(201);
    return response.body.id;
  };

  const setPro = async (periodEnd: Date): Promise<void> => {
    const data = {
      source: 'stripe' as const,
      state: 'cancelled' as const,
      started_at: new Date(0),
      period_end: periodEnd,
    };
    await prisma.pro_entitlements.upsert({
      where: { user_id: riderId },
      create: { user_id: riderId, ...data },
      update: data,
    });
  };

  // What strava-service hands over once a ride is analysed; the processor passes it straight on.
  const ride = (activityId: number, startedAt: string): StravaActivityData =>
    ({
      activity_id: activityId,
      athleteid: athleteId,
      gearid: gearId,
      analyzedData: {
        rawJson: {},
        started_at: startedAt,
        name: `Ride ${activityId}`,
        summary_polyline: null,
        suspension_minutes: 60,
        health_index_brake_pad: 10,
        descent_min: 20,
        drivetrain_km: 20,
        distance_km: 30,
        duration_min: 90,
        elevation_up_m: 500,
        elevation_down_m: 500,
        speed_avg: 20,
        max_speed_kmh: 50,
      },
    }) as StravaActivityData;

  const redeemKey = async (): Promise<void> => {
    const key = await prisma.bike_keys.create({ data: { code: `Waiting-${stamp}`, max_accounts: 1, pro_months: 3 } });
    await post('/billing/redeem-key').send({ code: key.code }).expect(200);
  };

  const ridesOn = (bikeId: number): Promise<{ activity_strava_id: bigint | null }[]> =>
    prisma.rides.findMany({
      where: { bike_id: bikeId },
      orderBy: { started_at: 'asc' },
      select: { activity_strava_id: true },
    });

  const waitForRides = async (bikeId: number, count: number): Promise<void> => {
    const until = Date.now() + UNLOCK_WAIT_MS;
    while ((await ridesOn(bikeId)).length < count && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  // Written once the processor has assigned the rides, so it may land a moment after them.
  const waitForUnlockNotice = async (): Promise<{ payload: unknown }[]> => {
    const until = Date.now() + UNLOCK_WAIT_MS;
    const notices = (): Promise<{ payload: unknown }[]> =>
      prisma.notifications.findMany({
        where: { user_id: riderId, type: 'pro_bikes_unlocked' },
        select: { payload: true },
      });
    while ((await notices()).length === 0 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return await notices();
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();

    prisma = moduleFixture.get<PrismaService>(PrismaService);
    strava = moduleFixture.get<StravaEventsService>(StravaEventsService);
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    await signUp();
    await setPro(new Date(Date.now() + DAY_MS));
    first = await addBike('Spectral');
    locked = await addBike('Grail');
    await prisma.bikes.update({ where: { id: locked }, data: { strava_gear_id: gearId, total_elevation_m: 0 } });
    await setPro(new Date(Date.now() - DAY_MS));
  });

  afterAll(async () => {
    await prisma.strava_pending_activities.deleteMany({ where: { user_id: riderId } });
    await app.close();
  });

  it('keeps a ride on its gear Unassigned, then lands it with its wear on unlock', async () => {
    expect((await get('/billing/me').expect(200)).body.locked_bike_ids).toEqual([locked]);

    await strava.saveAnalyzedData(ride(stamp + 2, '2026-09-22T08:00:00.000Z'));
    await strava.saveAnalyzedData(ride(stamp + 1, '2026-09-20T08:00:00.000Z'));

    const pending = await get('/strava/pending-activities').expect(200);
    expect(pending.body.map((row: { waiting_for_bike_id: number | null }) => row.waiting_for_bike_id)).toEqual([
      locked,
      locked,
    ]);
    expect(pending.body.map((row: { gear_id: string | null }) => row.gear_id)).toEqual([gearId, gearId]);
    expect(await ridesOn(locked)).toEqual([]);
    const unasked = await prisma.notifications.count({
      where: { user_id: riderId, type: 'strava_activity_unassigned' },
    });
    expect(unasked).toBe(0);
    // The pairing stays.
    expect((await prisma.bikes.findUnique({ where: { id: locked } }))?.strava_gear_id).toBe(gearId);

    await redeemKey();
    await waitForRides(locked, 2);

    expect((await ridesOn(locked)).map((row) => row.activity_strava_id)).toEqual([
      BigInt(stamp + 1),
      BigInt(stamp + 2),
    ]);
    expect((await prisma.bikes.findUnique({ where: { id: locked } }))?.total_elevation_m).toBe(1000);
    expect((await get('/strava/pending-activities').expect(200)).body).toEqual([]);
    expect(await ridesOn(first)).toEqual([]);
    expect(await waitForUnlockNotice()).toEqual([{ payload: { rideCount: 2 } }]);
  });
});
