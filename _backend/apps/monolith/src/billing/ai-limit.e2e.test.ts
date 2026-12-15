import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import { AppModule } from '../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { ModelFactory } from '../ai-core/model-factory';
import type { AgentName } from '../ai-core/ai.config';
import { FakeChatModel, callsTool, fillsAnswer } from '../ai-core/fake-chat-model.mock';
import { aiMonthStart } from './ai-month';

const DAY_MS = 24 * 60 * 60 * 1000;
const FREE_QUESTIONS = 100;

describe('AI monthly limit (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let riderId: number;
  let token: string | undefined;
  let model: FakeChatModel;

  const name = `ai-limit-${Date.now()}`;

  const as = (test: request.Test): request.Test => test.set('Authorization', `Bearer ${token}`);
  const ask = (): request.Test => as(request(app.getHttpServer()).post('/api/ai-chat')).send({ question: 'Chain?' });
  const used = async (): Promise<number> =>
    (await as(request(app.getHttpServer()).get('/api/billing/me')).expect(200)).body.ai_questions_used;

  // The count as answered turns leave it, stored for the month starting at `month`.
  const seedCount = async (count: number, month: Date): Promise<void> => {
    await prisma.users.update({
      where: { id: riderId },
      data: { ai_questions_month: month, ai_questions_used: count },
    });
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

  const expectRefused = async (): Promise<void> => {
    const response = await ask().expect(403);
    expect(response.body.message).toBe('AI_MONTHLY_LIMIT');
  };

  const expectAnswered = async (): Promise<void> => {
    const response = await ask().expect(201);
    expect(response.text).toContain('"type":"done"');
  };

  beforeAll(async () => {
    // The orchestrator routes to the garage, the garage answers from its fake, renewed per test.
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelFactory)
      .useValue({
        model: (agent: AgentName): FakeChatModel =>
          agent === 'orchestrator' ? new FakeChatModel(() => callsTool('garage', 'route-1')) : model,
      })
      .compile();
    prisma = moduleFixture.get<PrismaService>(PrismaService);
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    const credentials = { email: `${name}@bikecheck.test`, password: 'abcd1234' };
    const from = (path: string): request.Test =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', '10.2.0.1');
    await from('/api/auth/register')
      .send({ name, ...credentials })
      .expect(201);
    const user = await prisma.users.update({
      where: { email: credentials.email },
      data: { email_verified_at: new Date() },
    });
    riderId = user.id;
    const login = await from('/api/auth/login').send(credentials).expect(200);
    token = setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
  });

  beforeEach(async () => {
    await prisma.chat_conversations.deleteMany({ where: { user_id: riderId } });
    await seedCount(0, new Date(0));
    await prisma.pro_entitlements.deleteMany({ where: { user_id: riderId } });
    model = new FakeChatModel(() => fillsAnswer('garage_result', { answer: 'Chain is fine.' }));
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts each answered question of the month', async () => {
    await seedCount(3, aiMonthStart(new Date()));
    expect(await used()).toBe(3);

    await expectAnswered();
    expect(await used()).toBe(4);
  });

  it('refuses the 101st without Pro, before the model is called', async () => {
    await seedCount(FREE_QUESTIONS - 1, aiMonthStart(new Date()));
    await expectAnswered();

    await expectRefused();
    expect(model.calls).toHaveLength(1);
    expect(await used()).toBe(FREE_QUESTIONS);
  });

  it('has no monthly limit with Pro', async () => {
    await setPro(new Date(Date.now() + 10 * DAY_MS));
    await seedCount(FREE_QUESTIONS, aiMonthStart(new Date()));

    await expectAnswered();
    expect(await used()).toBe(FREE_QUESTIONS + 1);
  });

  it('counts questions asked with Pro once it ended', async () => {
    await seedCount(FREE_QUESTIONS, aiMonthStart(new Date()));
    await setPro(new Date(Date.now() - 1000));

    await expectRefused();
  });

  it('starts over at midnight of the 1st in Prague', async () => {
    const monthStart = aiMonthStart(new Date());
    await seedCount(FREE_QUESTIONS, aiMonthStart(new Date(monthStart.getTime() - DAY_MS)));
    expect(await used()).toBe(0);

    await expectAnswered();
    expect(await used()).toBe(1);
  });

  it('keeps the count when the chat is deleted', async () => {
    await seedCount(FREE_QUESTIONS - 1, aiMonthStart(new Date()));
    await expectAnswered();

    await as(request(app.getHttpServer()).delete('/api/ai-chat/conversations')).expect(200);
    expect(await used()).toBe(FREE_QUESTIONS);
    await expectRefused();
  });
});
