import { Test, TestingModule } from '@nestjs/testing';
import { Type, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../../prisma/prisma.service';
import { aiMonthStart } from '../ai-month';

const ROUTE = '/api/billing/dev/entitlement';

async function startApp(appModule: Type): Promise<NestExpressApplication> {
  const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [appModule] }).compile();
  const app = moduleFixture.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', true);
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
  return app;
}

describe('Billing dev switch (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let userId: number;
  let accessToken: string | undefined;
  const stamp = Date.now();

  const put = (body: object): request.Test =>
    request(app.getHttpServer()).put(ROUTE).set('Authorization', `Bearer ${accessToken}`).send(body);

  const questionsThisMonth = async (): Promise<number> =>
    await prisma.chat_messages.count({
      where: { user_id: userId, role: 'user', created_at: { gte: aiMonthStart(new Date()) } },
    });

  beforeAll(async () => {
    app = await startApp(AppModule);
    prisma = app.get(PrismaService);

    const credentials = { email: `dev-pro-${stamp}@bikecheck.test`, password: 'abcd1234' };
    const post = (path: string): request.Test =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', '10.0.1.1');
    await post('/api/auth/register')
      .send({ name: `dev-pro-${stamp}`, ...credentials })
      .expect(201);
    const user = await prisma.users.update({
      where: { email: credentials.email },
      data: { email_verified_at: new Date() },
    });
    userId = user.id;
    const login = await post('/api/auth/login').send(credentials).expect(200);
    accessToken = setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
  });

  afterAll(async () => {
    await app.close();
  });

  it('is closed without a session', async () => {
    await request(app.getHttpServer()).put(ROUTE).send({ state: 'renewing' }).expect(401);
  });

  it.each([
    ['renewing', 'pro', 'stripe', 'renewing'],
    ['cancelled', 'pro', 'stripe', 'cancelled'],
    ['payment_failed', 'pro', 'stripe', 'payment_failed'],
    ['ended', 'free', 'stripe', 'cancelled'],
    ['key', 'pro', 'key', 'key'],
    ['key_ending', 'pro', 'key', 'key'],
  ])('puts the account into %s', async (state, plan, source, stored) => {
    const response = await put({ state }).expect(200);

    expect(response.body).toMatchObject({ plan, entitlement: { source, state: stored } });
  });

  it('puts the account back to Free, its Key forgotten', async () => {
    await put({ state: 'key' }).expect(200);

    const response = await put({ state: 'free' }).expect(200);

    expect(response.body).toMatchObject({ plan: 'free', entitlement: null, can_redeem_key: true });
  });

  it("sets the month's AI questions, each answered", async () => {
    await put({ ai_questions_used: 100 }).expect(200);
    expect(await questionsThisMonth()).toBe(100);

    await put({ ai_questions_used: 99 }).expect(200);
    expect(await questionsThisMonth()).toBe(99);
    expect(await prisma.chat_messages.count({ where: { user_id: userId, role: 'assistant' } })).toBe(99);

    await put({ ai_questions_used: 0 }).expect(200);
    expect(await questionsThisMonth()).toBe(0);
  });

  it('refuses a state or a count it does not know', async () => {
    await put({ state: 'lifetime' }).expect(400);
    await put({ ai_questions_used: 50 }).expect(400);
  });

  it('does not exist with production config', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let production: NestExpressApplication | undefined;
    try {
      // Nest itself is loaded again too: a module from a second copy cannot be compiled by the first.
      await jest.isolateModulesAsync(async () => {
        const { Test: IsolatedTest } = await import('@nestjs/testing');
        const { AppModule: ProductionAppModule } = await import('../../app.module');
        const moduleFixture = await IsolatedTest.createTestingModule({ imports: [ProductionAppModule] }).compile();
        production = moduleFixture.createNestApplication<NestExpressApplication>();
        production.setGlobalPrefix('api');
        await production.init();
      });
    } finally {
      process.env.NODE_ENV = previous;
    }
    if (production === undefined) throw new Error('The production app did not start');

    try {
      await request(production.getHttpServer()).put(ROUTE).send({ state: 'renewing' }).expect(404);
    } finally {
      await production.close();
    }
  });
});
