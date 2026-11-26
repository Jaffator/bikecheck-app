import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import { AppModule } from '../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Locked Bikes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let riderId: number;
  let token: string | undefined;
  let first: number;
  let second: number;
  let third: number;

  const storage = { uploadImageR2CloudFare: jest.fn().mockResolvedValue('https://storage.test/bike.webp') };
  const name = `locked-${Date.now()}`;

  const as = (test: request.Test): request.Test => test.set('Authorization', `Bearer ${token}`);
  const get = (path: string): request.Test => as(request(app.getHttpServer()).get(`/api${path}`));
  const post = (path: string): request.Test => as(request(app.getHttpServer()).post(`/api${path}`));

  const signUp = async (): Promise<void> => {
    const credentials = { email: `${name}@bikecheck.test`, password: 'abcd1234' };
    const from = (path: string): request.Test =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', '10.1.0.1');
    await from('/api/auth/register')
      .send({ name, ...credentials })
      .expect(201);
    const user = await prisma.users.update({
      where: { email: credentials.email },
      data: { email_verified_at: new Date() },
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

  const addService = async (bikeId: number): Promise<void> => {
    await post('/bike-events/create')
      .send({ bike_id: bikeId, total_cost: 100, service_date: '2026-07-01T00:00:00.000Z', actions_done: [] })
      .expect(201);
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
  const endPro = (): Promise<void> => setPro(new Date(Date.now() - DAY_MS));

  const lockedIds = async (): Promise<number[]> => (await get('/billing/me').expect(200)).body.locked_bike_ids;

  const expectLocked = async (attempt: request.Test): Promise<void> => {
    const response = await attempt.expect(403);
    expect(response.body.message).toBe('BIKE_LOCKED');
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();

    prisma = moduleFixture.get<PrismaService>(PrismaService);
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    await signUp();
  });

  beforeEach(async () => {
    await prisma.bikes.deleteMany({ where: { user_id: riderId } });
    await setPro(new Date(Date.now() + 10 * DAY_MS));
    first = await addBike('Spectral');
    second = await addBike('Grail');
    third = await addBike('Aeroad');
    await Promise.all([addService(first), addService(second), addService(third)]);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('which bikes lock', () => {
    it('locks nothing while Pro runs', async () => {
      expect(await lockedIds()).toEqual([]);
    });

    it('keeps the first added bike once Pro ended', async () => {
      await endPro();

      expect(await lockedIds()).toEqual([second, third]);
    });

    it('locks nothing for an account that never had Pro', async () => {
      await prisma.pro_entitlements.delete({ where: { user_id: riderId } });

      expect(await lockedIds()).toEqual([]);
    });

    it('keeps the place of an archived first bike', async () => {
      await as(request(app.getHttpServer()).delete(`/api/bike/delsoft/${first}`)).expect(200);
      await endPro();

      expect(await lockedIds()).toEqual([second, third]);
    });

    it('gives the place to the oldest remaining once the first is deleted', async () => {
      await prisma.bikes.delete({ where: { id: first } });
      await endPro();

      expect(await lockedIds()).toEqual([third]);
    });
  });

  describe('writes on a Locked Bike', () => {
    beforeEach(endPro);

    it('refuses an edit, a service, a part and a setup', async () => {
      await expectLocked(
        as(request(app.getHttpServer()).patch(`/api/bike/${second}`)).field(
          'data',
          JSON.stringify({ bike_model: 'X' }),
        ),
      );
      await expectLocked(
        post('/bike-events/create').send({
          bike_id: second,
          total_cost: 1,
          service_date: '2026-08-01T00:00:00.000Z',
          actions_done: [],
        }),
      );
      await expectLocked(post('/components/mounted-components').send({ bike_id: second, component_type_id: 1 }));
      await expectLocked(post(`/setup/bike/${second}`).send({ name: 'Trail' }));
    });

    it('still writes on the bike that kept its place', async () => {
      await post(`/setup/bike/${first}`).send({ name: 'Trail' }).expect(201);
    });

    it('archives and deletes it', async () => {
      await as(request(app.getHttpServer()).delete(`/api/bike/delsoft/${second}`)).expect(200);
      await as(request(app.getHttpServer()).delete(`/api/bike/delhard/${second}`)).expect(200);
    });

    it('still reads its detail and setups', async () => {
      await get(`/bike/${second}`).expect(200);
      await get(`/setup/bike/${second}`).expect(200);
    });
  });

  describe('what counts', () => {
    beforeEach(endPro);

    it('keeps it in the garage', async () => {
      const response = await get('/bike').expect(200);
      expect(response.body.map((bike: { id: number }) => bike.id).sort()).toEqual([first, second, third].sort());
    });

    it('leaves it out of the service history and its totals', async () => {
      const history = await get('/bike-events/history?limit=10&offset=0').expect(200);
      const totals = await get('/bike-events/history/totals').expect(200);

      expect(history.body.items.map((item: { bike_id: number }) => item.bike_id)).toEqual([first]);
      expect(totals.body.service_count).toBe(1);
    });

    it('leaves it out of the stats', async () => {
      const spend = await get('/stats/spend?period=all').expect(200);

      expect(spend.body.bikes.map((bike: { bike_id: number }) => bike.bike_id)).toEqual([first]);
      expect(spend.body.total).toBe(100);
    });
  });
});
