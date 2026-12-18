import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { MemorySaver } from '@langchain/langgraph';
import { BillingService } from '../billing/billing.service';
import { unlockedBilling } from '../billing/unlocked-billing.mock';
import { AiChatService } from './ai-chat.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { NotificationService } from '../notification/notification.service';
import { CHECKPOINTER } from '../ai-core/checkpointer';
import { WEB_SEARCH } from '../ai-core/web-search';
import { MANUAL_SEARCH } from '../ai-core/manual-search';
import { RecordedWebSearch } from '../ai-core/recorded-web-search.mock';
import { ModelFactory } from '../ai-core/model-factory';
import { FakeChatModel, callsTool, fillsAnswer } from '../ai-core/fake-chat-model.mock';
import { ChatRunRegistry } from './chat-run.registry';
import type { ChatStreamEvent } from './ai-chat.types';
import { endEvents, timelineLines } from './chat-events.mock';

// A run that outlives its line (#424): the owner leaves /chat mid-run, comes back to the steps so
// far, and is pushed "Odpověď je hotová" only when nobody was there to read the answer.

const OWNER_ID = 7;
const ANSWER = 'You have a Santa Cruz Hightower.';

describe('AiChatService - a run that survives leaving /chat', () => {
  let service: AiChatService;
  // Resolves the garage agent's answer, so a test can act while the run is in progress.
  let release: () => void;
  let garageReached: Promise<void>;

  const mockPrisma = {
    users: { findUnique: jest.fn().mockResolvedValue({ language: 'cs', currency: 'CZK' }) },
    bikes: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    chat_messages: {
      create: jest.fn(({ data }: { data: { role: string; content: string } }) =>
        Promise.resolve({ id: data.role === 'assistant' ? 2 : 1 }),
      ),
      update: jest.fn(({ data }: { data: { content?: string; status: string } }) =>
        Promise.resolve({
          id: 2,
          role: 'assistant',
          content: data.content ?? '',
          bike_id: null,
          status: data.status,
          thread_id: null,
          created_at: new Date(),
        }),
      ),
      updateMany: jest.fn(),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _sum: { total_tokens: 0 }, _min: { created_at: null } }),
    },
    // A new conversation per question unless one is named; its title is set while it has none.
    chat_conversations: {
      create: jest.fn().mockResolvedValue({ id: 3 }),
      update: jest.fn().mockResolvedValue({ id: 3 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({ id: 3, title: null }),
    },
    agent_runs: { create: jest.fn().mockResolvedValue({ id: 100 }) },
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) => work(mockPrisma)),
  };
  const notifications = { create: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    let reached: () => void = () => undefined;
    garageReached = new Promise((resolve) => (reached = resolve));
    const answered = new Promise<void>((resolve) => (release = resolve));

    // A garage agent that reads the garage, then waits for the test to let it answer.
    const garage = new FakeChatModel(async (call) => {
      if (call.messages.length < 3) return callsTool('get_garage', 'call-1');
      reached();
      await answered;
      return fillsAnswer('garage_result', { answer: ANSWER });
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiChatService,
        ChatRunRegistry,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: BillingService, useValue: unlockedBilling() },
        { provide: NotificationService, useValue: notifications },
        { provide: ServiceTrackingService, useValue: {} },
        { provide: getLoggerToken(AiChatService.name), useValue: { info: jest.fn(), warn: jest.fn() } },
        {
          provide: ModelFactory,
          useValue: {
            model: (agent: string): FakeChatModel =>
              agent === 'orchestrator' ? new FakeChatModel(() => callsTool('garage', 'route-1')) : garage,
          },
        },
        { provide: CHECKPOINTER, useValue: new MemorySaver() },
        { provide: MANUAL_SEARCH, useValue: { search: jest.fn().mockResolvedValue([]) } },
        { provide: WEB_SEARCH, useValue: new RecordedWebSearch([]) },
      ],
    }).compile();

    service = module.get<AiChatService>(AiChatService);
  });

  it('finishes a run whose line dropped, and pushes because nobody read the answer', async () => {
    // The line is gone from the first write on: every event is refused.
    const asking = service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, () => false);
    await garageReached;
    release();
    await asking;

    expect(mockPrisma.chat_messages.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ content: ANSWER, status: 'done' }) }),
    );
    expect(notifications.create).toHaveBeenCalledWith({ userId: OWNER_ID, type: 'ai_answer_ready' });
  });

  it('reattaches a returning client to the whole timeline so far and the rest live, and does not push', async () => {
    const asking = service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, () => false);
    await garageReached;

    const back: ChatStreamEvent[] = [];
    const attached = service.attach(OWNER_ID, (event) => {
      back.push(event);
    });
    release();
    await Promise.all([asking, attached]);

    // Attached mid-run, after the garage was read: the history first, then the garage's end live.
    expect(timelineLines(back)).toEqual([
      'agent_start orchestrator',
      'agent_end orchestrator completed',
      'agent_start garage',
      'tool_start garage/get_garage',
      'tool_end garage/get_garage completed 0',
      'agent_end garage completed',
    ]);
    expect(endEvents(back)).toEqual([{ type: 'done', message: expect.objectContaining({ content: ANSWER }) }]);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('does not push when the owner held the line to the end', async () => {
    release();
    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, () => undefined);

    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('refuses a second question while a run is in progress', async () => {
    const asking = service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, () => undefined);
    await garageReached;

    expect(() => service.refuseRunInProgress(OWNER_ID)).toThrow('RUN_IN_PROGRESS');
    const second: ChatStreamEvent[] = [];
    await service.ask(OWNER_ID, { question: 'A druhé?' }, (event) => {
      second.push(event);
    });
    expect(second).toEqual([{ type: 'error', reason: 'failed' }]);

    release();
    await asking;
    expect(() => service.refuseRunInProgress(OWNER_ID)).not.toThrow();
  });

  it('names the conversation of the run in progress in the 409, and gives it to a reattaching client', async () => {
    mockPrisma.chat_conversations.findFirst.mockResolvedValueOnce({ id: 5, title: 'Moje kola' });
    const asking = service.ask(OWNER_ID, { question: 'Jaká mám kola?', conversation_id: 5 }, () => undefined);
    await garageReached;

    let refusal: unknown;
    try {
      service.refuseRunInProgress(OWNER_ID);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toEqual({
      message: 'RUN_IN_PROGRESS',
      conversation_id: 5,
      title: 'Moje kola',
    });
    // Its conversation, or all of them, cannot be deleted under the live run.
    await expect(service.deleteConversations(OWNER_ID, 5)).rejects.toThrow('RUN_IN_PROGRESS');
    await expect(service.deleteConversations(OWNER_ID)).rejects.toThrow('RUN_IN_PROGRESS');

    const back: ChatStreamEvent[] = [];
    const attached = service.attach(OWNER_ID, (event) => {
      back.push(event);
    });
    release();
    await Promise.all([asking, attached]);
    expect(back[0]).toEqual({ type: 'conversation', conversation_id: 5, title: 'Moje kola' });
  });

  it('ends at once for a client that attaches with nothing running', async () => {
    const back: ChatStreamEvent[] = [];
    await service.attach(OWNER_ID, (event) => {
      back.push(event);
    });

    expect(back).toEqual([]);
  });

  it('marks a run left running by the last server as failed, and a resumed one as paused again', async () => {
    await service.onModuleInit();

    expect(mockPrisma.chat_messages.updateMany.mock.calls).toEqual([
      [{ where: { status: 'running', content: '' }, data: { status: 'failed' } }],
      [{ where: { status: 'running' }, data: { status: 'paused' } }],
    ]);
  });
});
