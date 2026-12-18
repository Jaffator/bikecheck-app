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

// Conversations over HTTP: the router titles a new one, the owner lists, reads, renames and
// deletes it, and another owner's conversation is 404 everywhere.
describe('AI chat conversations (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let ownerToken: string | undefined;
  let strangerToken: string | undefined;

  const stamp = Date.now();

  const as = (token: string | undefined, test: request.Test): request.Test =>
    test.set('Authorization', `Bearer ${token}`);
  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  // One question; the conversation the stream named first.
  const ask = async (body: { question: string; conversation_id?: number }): Promise<number> => {
    const response = await as(ownerToken, http().post('/api/ai-chat')).send(body).expect(201);
    const first = JSON.parse(response.text.split('\n')[0]) as { type: string; conversation_id: number };
    expect(first.type).toBe('conversation');
    return first.conversation_id;
  };

  const register = async (name: string, address: string): Promise<string | undefined> => {
    const credentials = { email: `${name}@bikecheck.test`, password: 'abcd1234' };
    const from = (path: string): request.Test => http().post(path).set('X-Forwarded-For', address);
    await from('/api/auth/register')
      .send({ name, ...credentials })
      .expect(201);
    await prisma.users.update({ where: { email: credentials.email }, data: { email_verified_at: new Date() } });
    const login = await from('/api/auth/login').send(credentials).expect(200);
    return setCookie.parse(login.header['set-cookie']).find((item) => item.name === 'access_token')?.value;
  };

  beforeAll(async () => {
    // The router names the garage and a title; the garage answers at once.
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ModelFactory)
      .useValue({
        model: (agent: AgentName): FakeChatModel =>
          agent === 'orchestrator'
            ? new FakeChatModel(() => callsTool('garage', 'route-1', { intent: 'kola', title: 'Moje kola' }))
            : new FakeChatModel(() => fillsAnswer('garage_result', { answer: 'One bike.' })),
      })
      .compile();
    prisma = moduleFixture.get<PrismaService>(PrismaService);
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', true);
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();

    ownerToken = await register(`chat-owner-${stamp}`, '10.3.0.1');
    strangerToken = await register(`chat-stranger-${stamp}`, '10.3.0.2');
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists, reads, renames and deletes a conversation', async () => {
    const first = await ask({ question: 'Jaká mám kola?' });
    expect(await ask({ question: 'A to druhé?', conversation_id: first })).toBe(first);
    const second = await ask({ question: 'Brzdy?' });

    // Titled by the router on the first question; the newest question first.
    const listed = await as(ownerToken, http().get('/api/ai-chat/conversations')).expect(200);
    expect(listed.body.map((row: { id: number }) => row.id)).toEqual([second, first]);
    expect(listed.body[1].title).toBe('Moje kola');

    const read = await as(ownerToken, http().get(`/api/ai-chat/conversations/${first}/messages`)).expect(200);
    expect(read.body.map((message: { content: string }) => message.content)).toEqual([
      'Jaká mám kola?',
      'One bike.',
      'A to druhé?',
      'One bike.',
    ]);

    const renamed = await as(ownerToken, http().patch(`/api/ai-chat/conversations/${first}`))
      .send({ title: 'Garáž' })
      .expect(200);
    expect(renamed.body.title).toBe('Garáž');
    // A later question does not let the router name it again.
    await ask({ question: 'A třetí?', conversation_id: first });
    const after = await as(ownerToken, http().get('/api/ai-chat/conversations')).expect(200);
    expect(after.body.find((row: { id: number }) => row.id === first).title).toBe('Garáž');

    const deleted = await as(ownerToken, http().delete(`/api/ai-chat/conversations/${first}`)).expect(200);
    expect(deleted.body.count).toBe(6);
    const left = await as(ownerToken, http().get('/api/ai-chat/conversations')).expect(200);
    expect(left.body.map((row: { id: number }) => row.id)).toEqual([second]);
  });

  it("answers 404 for another owner's conversation, and touches nothing", async () => {
    const owned = await ask({ question: 'Jaká mám kola?' });
    const stranger = (test: request.Test): request.Test => as(strangerToken, test);

    await stranger(http().get(`/api/ai-chat/conversations/${owned}/messages`)).expect(404);
    await stranger(http().patch(`/api/ai-chat/conversations/${owned}`))
      .send({ title: 'Cizí' })
      .expect(404);
    await stranger(http().delete(`/api/ai-chat/conversations/${owned}`)).expect(404);
    await stranger(http().post('/api/ai-chat')).send({ question: 'Moje?', conversation_id: owned }).expect(404);
    expect((await stranger(http().get('/api/ai-chat/conversations')).expect(200)).body).toEqual([]);

    expect(await prisma.chat_messages.count({ where: { conversation_id: owned } })).toBe(2);
  });

  it('deletes every conversation of the owner', async () => {
    await ask({ question: 'Jaká mám kola?' });

    await as(ownerToken, http().delete('/api/ai-chat/conversations')).expect(200);

    expect((await as(ownerToken, http().get('/api/ai-chat/conversations')).expect(200)).body).toEqual([]);
  });
});
