import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import { Prisma } from '@prisma/client';
import { AppModule } from '../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingNoticesService } from './billing-notices.service';

const DAY_MS = 24 * 60 * 60 * 1000;

type Entitlement = Omit<Prisma.pro_entitlementsUncheckedCreateInput, 'user_id'>;

interface Notice {
  type: string;
  payload: unknown;
}

describe('Billing notifications (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let notices: BillingNoticesService;
  let made = 0;
  const stamp = Date.now();
  // One instant for the whole run, so every edge is measured against the same clock.
  const now = new Date();
  const at = (ms: number): Date => new Date(now.getTime() + ms);

  const key = (periodEnd: Date | null): Entitlement => ({
    source: 'key',
    state: 'key',
    started_at: at(-60 * DAY_MS),
    period_end: periodEnd,
  });
  const paid = (state: Entitlement['state'], periodEnd: Date, graceEnd: Date | null = null): Entitlement => ({
    source: 'stripe',
    state,
    started_at: at(-60 * DAY_MS),
    period_end: periodEnd,
    grace_end: graceEnd,
  });

  // A rider straight in the database, with as many bikes and the entitlement given.
  const rider = async (bikes: number, entitlement: Entitlement | null): Promise<number> => {
    made += 1;
    const user = await prisma.users.create({
      data: { name: `notice-${stamp}-${made}`, email: `notice-${stamp}-${made}@bikecheck.test`, language: 'cs' },
    });
    for (let index = 0; index < bikes; index += 1) {
      await prisma.bikes.create({ data: { user_id: user.id, bike_brand: 'Canyon', bike_model: `Bike ${index}` } });
    }
    if (entitlement !== null) await prisma.pro_entitlements.create({ data: { user_id: user.id, ...entitlement } });
    return user.id;
  };

  const noticesOf = async (userId: number): Promise<Notice[]> =>
    await prisma.notifications.findMany({
      where: { user_id: userId, type: { startsWith: 'pro_' } },
      select: { type: true, payload: true },
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    notices = app.get(BillingNoticesService);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('a Key ending', () => {
    it('warns from 7 days before, opening Settings with its date', async () => {
      const end = at(7 * DAY_MS);
      const userId = await rider(1, key(end));

      await notices.sendDaily(now);

      expect(await noticesOf(userId)).toEqual([{ type: 'pro_key_ending', payload: { endsAt: end.toISOString() } }]);
    });

    it('says nothing a moment earlier than 7 days, nor once it ended', async () => {
      const early = await rider(1, key(at(7 * DAY_MS + 1)));
      const ended = await rider(1, key(now));

      await notices.sendDaily(now);

      expect(await noticesOf(early)).toEqual([]);
      expect(await noticesOf(ended)).toEqual([]);
    });

    it('warns once, however many days the cron runs', async () => {
      const userId = await rider(1, key(at(3 * DAY_MS)));

      await notices.sendDaily(now);
      await notices.sendDaily(at(DAY_MS));
      await notices.sendDaily(at(2 * DAY_MS));

      expect(await noticesOf(userId)).toHaveLength(1);
    });

    it('never warns a paid Pro or a Key without end', async () => {
      const paidEnding = await rider(1, paid('cancelled', at(3 * DAY_MS)));
      const endless = await rider(1, key(null));

      await notices.sendDaily(now);

      expect(await noticesOf(paidEnding)).toEqual([]);
      expect(await noticesOf(endless)).toEqual([]);
    });
  });

  describe('Pro ended', () => {
    it('announces the locked bikes once Pro has ended, once', async () => {
      const userId = await rider(3, paid('cancelled', now));

      await notices.sendDaily(now);
      await notices.sendDaily(at(DAY_MS));

      expect(await noticesOf(userId)).toEqual([{ type: 'pro_bikes_locked', payload: { bikeCount: 2 } }]);
    });

    it('stays quiet about an end older than a week', async () => {
      const userId = await rider(2, paid('cancelled', at(-7 * DAY_MS)));

      await notices.sendDaily(now);

      expect(await noticesOf(userId)).toEqual([]);
    });

    it('says nothing a moment before the end', async () => {
      const userId = await rider(2, paid('cancelled', at(1)));

      await notices.sendDaily(now);

      expect(await noticesOf(userId)).toEqual([]);
    });

    it('waits for the grace after a failed payment to end', async () => {
      const inGrace = await rider(2, paid('payment_failed', at(-DAY_MS), at(1)));
      const pastGrace = await rider(2, paid('payment_failed', at(-8 * DAY_MS), now));

      await notices.sendDaily(now);

      expect(await noticesOf(inGrace)).toEqual([]);
      expect(await noticesOf(pastGrace)).toEqual([{ type: 'pro_bikes_locked', payload: { bikeCount: 1 } }]);
    });

    it('says nothing when nothing locked, or when Pro was never had', async () => {
      const oneBike = await rider(1, key(at(-DAY_MS)));
      const neverPro = await rider(3, null);

      await notices.sendDaily(now);

      expect(await noticesOf(oneBike)).toEqual([]);
      expect(await noticesOf(neverPro)).toEqual([]);
    });
  });

  describe('a payment failing, a cancel and a resume', () => {
    let userId: number;
    let token: string | undefined;
    const send = (method: 'put' | 'post', path: string): request.Test =>
      request(app.getHttpServer())[method](`/api${path}`).set('Authorization', `Bearer ${token}`);

    beforeAll(async () => {
      const credentials = { email: `notice-http-${stamp}@bikecheck.test`, password: 'abcd1234' };
      const from = (path: string): request.Test =>
        request(app.getHttpServer()).post(path).set('X-Forwarded-For', '10.2.0.1');
      await from('/api/auth/register')
        .send({ name: `notice-http-${stamp}`, ...credentials })
        .expect(201);
      const user = await prisma.users.update({
        where: { email: credentials.email },
        data: { email_verified_at: new Date() },
      });
      userId = user.id;
      const login = await from('/api/auth/login').send(credentials).expect(200);
      token = setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
    });

    it('cancelling and resuming tell the rider nothing', async () => {
      await send('put', '/billing/dev/entitlement').send({ state: 'renewing' }).expect(200);
      await send('post', '/billing/cancel').expect(200);
      await send('post', '/billing/resume').expect(200);

      expect(await noticesOf(userId)).toEqual([]);
    });

    it('a failed payment is announced where it is written, once, opening its grace end', async () => {
      await send('put', '/billing/dev/entitlement').send({ state: 'payment_failed' }).expect(200);
      // The store may report the same failure again.
      const entitlement = await prisma.pro_entitlements.findUniqueOrThrow({ where: { user_id: userId } });
      await notices.announcePaymentFailed(entitlement);

      expect(await noticesOf(userId)).toEqual([
        { type: 'pro_payment_failed', payload: { endsAt: entitlement.grace_end?.toISOString() } },
      ]);
    });
  });
});
