import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import setCookie from 'set-cookie-parser';
import type { LanguageModelV3GenerateResult } from '@ai-sdk/provider';
import { MockLanguageModelV3 } from 'ai/test';
import { Prisma } from '@prisma/client';
import { AppModule } from '../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { AiChatService } from '../ai-chat/ai-chat.service';
import { aiMonthStart } from './ai-month';

const DAY_MS = 24 * 60 * 60 * 1000;
const FREE_QUESTIONS = 100;

function answer(): LanguageModelV3GenerateResult {
  return {
    content: [{ type: 'text', text: 'Chain is fine.' }],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage: {
      inputTokens: { total: 10, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 5, text: undefined, reasoning: undefined },
    },
    warnings: [],
  };
}

describe('AI monthly limit (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let riderId: number;
  let token: string | undefined;
  let model: MockLanguageModelV3;

  const name = `ai-limit-${Date.now()}`;

  const as = (test: request.Test): request.Test => test.set('Authorization', `Bearer ${token}`);
  const ask = (): request.Test => as(request(app.getHttpServer()).post('/api/ai-chat')).send({ question: 'Chain?' });
  const used = async (): Promise<number> =>
    (await as(request(app.getHttpServer()).get('/api/billing/me')).expect(200)).body.ai_questions_used;

  // Answered turns as the chat saves them, the first asked at `from`, two milliseconds apart.
  const seedTurns = async (count: number, from: Date): Promise<void> => {
    const turns: Prisma.chat_messagesCreateManyInput[] = Array.from({ length: count }, (_, index) => {
      const asked = from.getTime() + index * 2;
      return [
        { user_id: riderId, role: 'user', content: `q${index}`, created_at: new Date(asked) },
        { user_id: riderId, role: 'assistant', content: `a${index}`, created_at: new Date(asked + 1) },
      ];
    }).flat();
    await prisma.chat_messages.createMany({ data: turns });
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
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
    await prisma.chat_messages.deleteMany({ where: { user_id: riderId } });
    await prisma.pro_entitlements.deleteMany({ where: { user_id: riderId } });
    model = new MockLanguageModelV3({ doGenerate: async () => answer() });
    Reflect.set(app.get(AiChatService), 'model', model);
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts each answered question of the month', async () => {
    await seedTurns(3, aiMonthStart(new Date()));
    expect(await used()).toBe(3);

    await expectAnswered();
    expect(await used()).toBe(4);
  });

  it('refuses the 101st without Pro, before the model is called', async () => {
    await seedTurns(FREE_QUESTIONS - 1, aiMonthStart(new Date()));
    await expectAnswered();

    await expectRefused();
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(await used()).toBe(FREE_QUESTIONS);
  });

  it('has no monthly limit with Pro', async () => {
    await setPro(new Date(Date.now() + 10 * DAY_MS));
    await seedTurns(FREE_QUESTIONS, aiMonthStart(new Date()));

    await expectAnswered();
    expect(await used()).toBe(FREE_QUESTIONS + 1);
  });

  it('counts questions asked with Pro once it ended', async () => {
    await seedTurns(FREE_QUESTIONS, aiMonthStart(new Date()));
    await setPro(new Date(Date.now() - 1000));

    await expectRefused();
  });

  it('starts over at midnight of the 1st in Prague', async () => {
    const monthStart = aiMonthStart(new Date());
    await seedTurns(FREE_QUESTIONS, new Date(monthStart.getTime() - FREE_QUESTIONS * 2));
    expect(await used()).toBe(0);
    await expectAnswered();

    await prisma.chat_messages.deleteMany({ where: { user_id: riderId } });
    await seedTurns(FREE_QUESTIONS, new Date(monthStart.getTime() - FREE_QUESTIONS * 2 + 2));
    expect(await used()).toBe(1);
  });
});
