import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from '../app.module';
import { Prisma, bike_keys } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ResponseBillingMeDto, ResponseEntitlementDto } from './dto/response-billing-me.dto';
import { addCalendarMonths } from './pro-entitlement';
import { StorageService } from '../storage/storage.service';
import { GooglePlayStoreAdapter } from './store/google-play-store.adapter';
import { StripeStoreAdapter } from './store/stripe-store.adapter';
import request from 'supertest';
import setCookie from 'set-cookie-parser';

interface Rider {
  id: number;
  accessToken: string | undefined;
}

// As it arrives over HTTP: a date is a string there.
type Dated<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K] };
type Entitlement = Dated<ResponseEntitlementDto>;
type BillingMe = Omit<ResponseBillingMeDto, 'entitlement'> & { entitlement: Entitlement | null };

const FREE: BillingMe = {
  plan: 'free',
  entitlement: null,
  bike_limit: 1,
  bike_count: 0,
  has_archived_bikes: false,
  locked_bike_ids: [],
  ai_questions_used: 0,
  ai_questions_limit: 100,
  can_redeem_key: true,
};

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Billing (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  // Who the requests below speak for, unless told otherwise.
  let rider: Rider;
  let signedUp = 0;
  // R2 is the one thing not reached; it also shows whether a refused photo was stored.
  const storage = { uploadImageR2CloudFare: jest.fn().mockResolvedValue('https://storage.test/bike.webp') };
  // The stores stand outside; what they are told is all that is checked.
  const stripe = { cancel: jest.fn().mockResolvedValue(undefined), resume: jest.fn().mockResolvedValue(undefined) };
  const googlePlay = { cancel: jest.fn().mockResolvedValue(undefined), resume: jest.fn().mockResolvedValue(undefined) };

  const stamp = Date.now();

  // Each from an address of its own: register and login are throttled by it, and a key by account.
  const signUp = async (): Promise<Rider> => {
    signedUp += 1;
    const address = `10.0.0.${signedUp}`;
    const name = `limit-${stamp}-${signedUp}`;
    const credentials = { email: `${name}@bikecheck.test`, password: 'abcd1234' };
    const post = (path: string): request.Test =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', address);

    await post('/api/auth/register')
      .send({ name, ...credentials })
      .expect(201);
    // Login is closed until the address is verified (ADR 0031); auth.e2e covers the link itself.
    const user = await prisma.users.update({
      where: { email: credentials.email },
      data: { email_verified_at: new Date() },
    });
    const login = await post('/api/auth/login').send(credentials).expect(200);
    const accessToken = setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
    return { id: user.id, accessToken };
  };

  const createBike = (model: string): request.Test =>
    request(app.getHttpServer())
      .post('/api/bike/create')
      .set('Authorization', `Bearer ${rider.accessToken}`)
      .field(
        'data',
        JSON.stringify({
          bike: {
            bike_brand: 'Canyon',
            bike_model: model,
            ebike: false,
            has_front_suspension: true,
            has_rear_suspension: true,
          },
          components: [],
        }),
      );

  const addBike = async (model: string): Promise<number> => {
    const response = await createBike(model).expect(201);
    return response.body.id;
  };

  const expectRefused = async (attempt: request.Test): Promise<void> => {
    const response = await attempt.expect(403);
    expect(response.body.message).toBe('BIKE_LIMIT_REACHED');
  };

  const archive = async (id: number): Promise<void> => {
    await request(app.getHttpServer())
      .delete(`/api/bike/delsoft/${id}`)
      .set('Authorization', `Bearer ${rider.accessToken}`)
      .expect(200);
  };

  const setLimit = async (limit: number): Promise<void> => {
    await prisma.users.update({ where: { id: rider.id }, data: { bike_limit: limit } });
  };

  const readLimit = async (): Promise<BillingMe> => {
    const response = await request(app.getHttpServer())
      .get('/api/billing/me')
      .set('Authorization', `Bearer ${rider.accessToken}`)
      .expect(200);
    return response.body;
  };

  // Paid Pro as a store would leave it, its period around now.
  const setPaid = async (fields: Partial<Prisma.pro_entitlementsUncheckedCreateInput>): Promise<void> => {
    const data = {
      source: 'stripe' as const,
      state: 'renewing' as const,
      started_at: new Date(Date.now() - 20 * DAY_MS),
      period_end: new Date(Date.now() + 10 * DAY_MS),
      ...fields,
    };
    await prisma.pro_entitlements.upsert({
      where: { user_id: rider.id },
      create: { user_id: rider.id, ...data },
      update: data,
    });
  };

  const garage = async (): Promise<number[]> => {
    const response = await request(app.getHttpServer())
      .get('/api/bike')
      .set('Authorization', `Bearer ${rider.accessToken}`)
      .expect(200);
    const bikes: { id: number }[] = response.body;
    return bikes.map(({ id }) => id).sort((a, b) => a - b);
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .overrideProvider(StripeStoreAdapter)
      .useValue(stripe)
      .overrideProvider(GooglePlayStoreAdapter)
      .useValue(googlePlay)
      .compile();

    prisma = moduleFixture.get<PrismaService>(PrismaService);
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    rider = await signUp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Runs first, before any test sets a limit, so what it reads is the default.
  it('gives a new account one place and no bike in it', async () => {
    expect(await readLimit()).toEqual(FREE);
  });

  it('keeps the limit behind the session', async () => {
    await request(app.getHttpServer()).get('/api/billing/me').expect(401);
  });

  describe('creating a bike', () => {
    beforeEach(async () => {
      await prisma.bikes.deleteMany({ where: { user_id: rider.id } });
      await setLimit(1);
      storage.uploadImageR2CloudFare.mockClear();
    });

    it('adds the first and refuses the second', async () => {
      const id = await addBike('Spectral');

      await expectRefused(createBike('Grail'));

      expect(await garage()).toEqual([id]);
      expect(await readLimit()).toEqual({ ...FREE, bike_count: 1 });
    });

    it('refuses before the photo is stored', async () => {
      await addBike('Spectral');

      await expectRefused(createBike('Grail').attach('image', Buffer.from('image-bytes'), 'bike.jpg'));

      expect(storage.uploadImageR2CloudFare).not.toHaveBeenCalled();
    });

    it('adds up to a limit raised by hand', async () => {
      await setLimit(2);
      await addBike('Spectral');
      await addBike('Grail');

      await expectRefused(createBike('Aeroad'));
    });

    it('counts an archived bike', async () => {
      await archive(await addBike('Spectral'));

      await expectRefused(createBike('Grail'));

      expect(await readLimit()).toEqual({ ...FREE, bike_count: 1, has_archived_bikes: true });
    });

    it('takes the place a deleted bike freed', async () => {
      const id = await addBike('Spectral');
      await archive(id);
      await request(app.getHttpServer())
        .delete(`/api/bike/delhard/${id}`)
        .set('Authorization', `Bearer ${rider.accessToken}`)
        .expect(200);

      const next = await addBike('Grail');

      expect(await garage()).toEqual([next]);
    });

    it('never stops an archived bike coming back over the limit', async () => {
      await setLimit(2);
      const kept = await addBike('Spectral');
      const archived = await addBike('Grail');
      await archive(archived);
      await setLimit(1);

      await request(app.getHttpServer())
        .post(`/api/bike/unarchive/${archived}`)
        .set('Authorization', `Bearer ${rider.accessToken}`)
        .expect(201);

      expect(await garage()).toEqual([kept, archived]);
    });

    it('is all an account over the limit loses: its bikes still read', async () => {
      await setLimit(2);
      const first = await addBike('Spectral');
      const second = await addBike('Grail');
      await setLimit(1);

      expect(await garage()).toEqual([first, second]);
      await request(app.getHttpServer())
        .get(`/api/bike/${second}`)
        .set('Authorization', `Bearer ${rider.accessToken}`)
        .expect(200);
      await expectRefused(createBike('Aeroad'));
    });

    it('adds one bike when two arrive at once for the last place', async () => {
      const responses = await Promise.all([createBike('Spectral'), createBike('Grail')]);

      expect(responses.map(({ status }) => status).sort()).toEqual([201, 403]);
      expect(await garage()).toHaveLength(1);
    });
  });

  describe('redeeming a key', () => {
    let keys = 0;

    const addKey = async (maxAccounts = 20, proMonths?: number | null): Promise<bike_keys> => {
      keys += 1;
      return await prisma.bike_keys.create({
        data: { code: `Early-${stamp}-${keys}`, max_accounts: maxAccounts, pro_months: proMonths },
      });
    };

    const redeem = (code: string, as: Rider = rider): request.Test =>
      request(app.getHttpServer())
        .post('/api/billing/redeem-key')
        .set('Authorization', `Bearer ${as.accessToken}`)
        .send({ code });

    const expectConflict = async (attempt: request.Test, message: string): Promise<void> => {
      const response = await attempt.expect(409);
      expect(response.body.message).toBe(message);
    };

    const expectNotValid = async (attempt: request.Test): Promise<void> => {
      const response = await attempt.expect(404);
      expect(response.body.message).toBe('KEY_NOT_VALID');
    };

    const keyPro: BillingMe = {
      ...FREE,
      plan: 'pro',
      can_redeem_key: false,
      entitlement: {
        source: 'key',
        state: 'key',
        started_at: expect.any(String),
        period_end: expect.any(String),
        grace_end: null,
        withdraw_until: null,
      },
    };

    beforeEach(async () => {
      rider = await signUp();
    });

    it('gives Pro for three months from this moment, with any number of bikes', async () => {
      const { code } = await addKey();
      await addBike('Spectral');
      await expectRefused(createBike('Grail'));
      const before = new Date();

      const response = await redeem(code).expect(200);

      const state: BillingMe = response.body;
      expect(state).toEqual({ ...keyPro, bike_count: 1 });
      const started = new Date(state.entitlement?.started_at ?? 0);
      expect(started.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(started.getTime()).toBeLessThanOrEqual(Date.now());
      expect(state.entitlement?.period_end).toBe(addCalendarMonths(started, 3).toISOString());
      await addBike('Grail');
      await addBike('Aeroad');
      expect(await readLimit()).toEqual({ ...state, bike_count: 3 });
    });

    it('runs for the months of its own key', async () => {
      const { code } = await addKey(20, 1);

      const { body: state } = await redeem(code).expect(200);

      const started = new Date(state.entitlement.started_at);
      expect(state.entitlement.period_end).toBe(addCalendarMonths(started, 1).toISOString());
    });

    it('has no end from a key without months', async () => {
      const { code } = await addKey(20, null);

      const response = await redeem(code).expect(200);

      expect(response.body).toEqual({ ...keyPro, entitlement: { ...keyPro.entitlement, period_end: null } });
    });

    it('brings the limit back once its Pro ended, keeping the entitlement', async () => {
      const { code } = await addKey();
      await redeem(code).expect(200);
      await addBike('Spectral');
      await prisma.pro_entitlements.update({ where: { user_id: rider.id }, data: { period_end: new Date() } });

      await expectRefused(createBike('Grail'));

      const state = await readLimit();
      expect(state).toEqual({ ...keyPro, plan: 'free', bike_count: 1 });
    });

    it('lets a Pro account add a bike with its archived ones over the limit', async () => {
      await setLimit(2);
      await archive(await addBike('Spectral'));
      await archive(await addBike('Grail'));
      await expectRefused(createBike('Aeroad'));
      const { code } = await addKey();
      await redeem(code).expect(200);

      const id = await addBike('Aeroad');

      expect(await garage()).toEqual([id]);
      expect(await readLimit()).toEqual({ ...keyPro, bike_limit: 2, bike_count: 3, has_archived_bikes: true });
    });

    it('does not mind letter case and surrounding spaces', async () => {
      const { code } = await addKey();

      const response = await redeem(`  ${code.toUpperCase()} `).expect(200);

      expect(response.body).toEqual(keyPro);
    });

    it('refuses a key that does not exist', async () => {
      await expectNotValid(redeem(`nothing-${stamp}`));

      expect(await readLimit()).toEqual(FREE);
    });

    it('refuses an empty key', async () => {
      await redeem('   ').expect(400);
    });

    it('is closed without a session', async () => {
      const { code } = await addKey();

      await request(app.getHttpServer()).post('/api/billing/redeem-key').send({ code }).expect(401);
    });

    it('refuses a key all its accounts have used', async () => {
      const { code } = await addKey(1);
      await redeem(code, await signUp()).expect(200);

      await expectConflict(redeem(code), 'KEY_USED_UP');

      expect(await readLimit()).toEqual(FREE);
    });

    it('is switched off by a maximum of zero', async () => {
      const { code } = await addKey(0);

      await expectConflict(redeem(code), 'KEY_USED_UP');
    });

    it('takes one key per account, ever', async () => {
      const used = await addKey(2);
      const other = await addKey();
      const { body: state } = await redeem(used.code).expect(200);

      await expectConflict(redeem(used.code), 'KEY_ALREADY_USED');
      await expectConflict(redeem(other.code), 'KEY_ALREADY_USED');
      const ended = new Date();
      await prisma.pro_entitlements.update({ where: { user_id: rider.id }, data: { period_end: ended } });
      await expectConflict(redeem(other.code), 'KEY_ALREADY_USED');

      const after = await readLimit();
      expect(after).toEqual({
        ...state,
        plan: 'free',
        entitlement: { ...state.entitlement, period_end: ended.toISOString() },
      });
      expect(await prisma.users.count({ where: { bike_key_id: used.id } })).toBe(1);
      expect(await prisma.users.count({ where: { bike_key_id: other.id } })).toBe(0);
    });

    it('refuses a key while paid Pro renews', async () => {
      await setPaid({});
      const { code } = await addKey();

      expect((await readLimit()).can_redeem_key).toBe(false);
      await expectConflict(redeem(code), 'ALREADY_PRO');

      expect((await readLimit()).entitlement?.source).toBe('stripe');
    });

    it.each([
      ['cancelled', { state: 'cancelled' as const }],
      ['unpaid', { state: 'payment_failed' as const, grace_end: new Date(Date.now() + 3 * DAY_MS) }],
      ['ended', { period_end: new Date(Date.now() - DAY_MS) }],
    ])('replaces %s paid Pro', async (_name, fields) => {
      await setPaid(fields);
      const { code } = await addKey();
      expect((await readLimit()).can_redeem_key).toBe(true);

      const response = await redeem(code).expect(200);

      expect(response.body).toEqual(keyPro);
    });

    it('leaves a limit raised by hand alone', async () => {
      const { code } = await addKey();
      await setLimit(5);

      const response = await redeem(code).expect(200);

      expect(response.body).toEqual({ ...keyPro, bike_limit: 5 });
    });

    it('gets its use back from a deleted account', async () => {
      const { code } = await addKey(1);
      const gone = await signUp();
      await redeem(code, gone).expect(200);
      await expectConflict(redeem(code), 'KEY_USED_UP');

      await request(app.getHttpServer())
        .delete('/api/users/me')
        .set('Authorization', `Bearer ${gone.accessToken}`)
        .expect(200);

      await redeem(code).expect(200);
    });

    it('never takes Pro back when it is changed, switched off or deleted', async () => {
      const { id, code } = await addKey();
      const other = await addKey();
      const { body: state } = await redeem(code).expect(200);

      await prisma.bike_keys.update({ where: { id }, data: { code: `${code}-new` } });
      expect(await readLimit()).toEqual(state);

      await prisma.bike_keys.update({ where: { id }, data: { max_accounts: 0 } });
      expect(await readLimit()).toEqual(state);

      await prisma.bike_keys.delete({ where: { id } });
      expect(await readLimit()).toEqual(state);

      // The link to the Key is gone, its Pro is not: another one is still refused.
      await expectConflict(redeem(other.code), 'KEY_ALREADY_USED');
      expect(await prisma.users.count({ where: { bike_key_id: other.id } })).toBe(0);
      await addBike('Spectral');
      await addBike('Grail');
    });

    it('gives its last use to one of two accounts asking at once', async () => {
      const { id, code } = await addKey(1);
      const second = await signUp();

      const responses = await Promise.all([redeem(code), redeem(code, second)]);

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await prisma.users.count({ where: { bike_key_id: id } })).toBe(1);
    });

    it('counts once when one account asks twice at once', async () => {
      const { id, code } = await addKey(1);

      const responses = await Promise.all([redeem(code), redeem(code)]);

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await prisma.users.count({ where: { bike_key_id: id } })).toBe(1);
    });

    it('is tried at most five times a minute per account', async () => {
      const { code } = await addKey();
      for (let attempt = 0; attempt < 5; attempt += 1) await expectNotValid(redeem(`nothing-${stamp}`));

      await redeem(code).expect(429);

      await redeem(code, await signUp()).expect(200);
    });
  });

  describe('cancelling and resuming paid Pro', () => {
    const post = (path: 'cancel' | 'resume'): request.Test =>
      request(app.getHttpServer()).post(`/api/billing/${path}`).set('Authorization', `Bearer ${rider.accessToken}`);

    const expectRefused = async (attempt: request.Test, message: string): Promise<void> => {
      const response = await attempt.expect(409);
      expect(response.body.message).toBe(message);
    };

    const stateNow = async (): Promise<string | undefined> =>
      (await prisma.pro_entitlements.findUnique({ where: { user_id: rider.id } }))?.state;

    beforeEach(async () => {
      rider = await signUp();
      jest.clearAllMocks();
    });

    it('cancels renewing Pro, which runs on to its period end', async () => {
      await setPaid({});

      const response = await post('cancel').expect(200);

      const me: BillingMe = response.body;
      expect(me.plan).toBe('pro');
      expect(me.entitlement?.state).toBe('cancelled');
      expect(me).toEqual(await readLimit());
      expect(stripe.cancel).toHaveBeenCalledWith(expect.objectContaining({ user_id: rider.id, state: 'renewing' }));
      expect(googlePlay.cancel).not.toHaveBeenCalled();
    });

    it('resumes cancelled Pro while it runs', async () => {
      await setPaid({ state: 'cancelled' });

      const response = await post('resume').expect(200);

      expect(response.body.entitlement.state).toBe('renewing');
      expect(stripe.resume).toHaveBeenCalledTimes(1);
    });

    it('tells the store the Pro came from', async () => {
      await setPaid({ source: 'google_play' });

      await post('cancel').expect(200);
      await post('resume').expect(200);

      expect(googlePlay.cancel).toHaveBeenCalledTimes(1);
      expect(googlePlay.resume).toHaveBeenCalledTimes(1);
      expect(stripe.cancel).not.toHaveBeenCalled();
    });

    it('keeps the state when the store refuses', async () => {
      await setPaid({});
      stripe.cancel.mockRejectedValueOnce(new Error('store down'));

      await post('cancel').expect(500);

      expect(await stateNow()).toBe('renewing');
    });

    it.each([
      ['already cancelled', { state: 'cancelled' as const }],
      ['unpaid', { state: 'payment_failed' as const, grace_end: new Date(Date.now() + 3 * DAY_MS) }],
      ['ended', { period_end: new Date(Date.now() - DAY_MS) }],
      ['from a Key', { source: 'key' as const, state: 'key' as const }],
    ])('refuses to cancel Pro %s', async (_name, fields) => {
      await setPaid(fields);
      const before = await stateNow();

      await expectRefused(post('cancel'), 'NOT_RENEWING');

      expect(await stateNow()).toBe(before);
      expect(stripe.cancel).not.toHaveBeenCalled();
    });

    it.each([
      ['renewing', {}],
      ['unpaid', { state: 'payment_failed' as const, grace_end: new Date(Date.now() + 3 * DAY_MS) }],
      ['cancelled and ended', { state: 'cancelled' as const, period_end: new Date(Date.now() - DAY_MS) }],
    ])('refuses to resume Pro %s', async (_name, fields) => {
      await setPaid(fields);

      await expectRefused(post('resume'), 'NOT_CANCELLED');

      expect(stripe.resume).not.toHaveBeenCalled();
    });

    it('refuses a Free account', async () => {
      await expectRefused(post('cancel'), 'NOT_RENEWING');
      await expectRefused(post('resume'), 'NOT_CANCELLED');
    });

    it('is closed without a session', async () => {
      await request(app.getHttpServer()).post('/api/billing/cancel').expect(401);
      await request(app.getHttpServer()).post('/api/billing/resume').expect(401);
    });
  });
});
