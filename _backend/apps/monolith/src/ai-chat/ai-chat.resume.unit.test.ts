import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { MemorySaver, interrupt } from '@langchain/langgraph';
import { BillingService } from '../billing/billing.service';
import { unlockedBilling } from '../billing/unlocked-billing.mock';
import { AiChatService } from './ai-chat.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { NotificationService } from '../notification/notification.service';
import { ChatRunRegistry } from './chat-run.registry';
import { CHECKPOINTER } from '../ai-core/checkpointer';
import { WEB_SEARCH } from '../ai-core/web-search';
import { MANUAL_SEARCH } from '../ai-core/manual-search';
import { RecordedWebSearch } from '../ai-core/recorded-web-search.mock';
import { ModelFactory } from '../ai-core/model-factory';
import { FakeChatModel, callsTool } from '../ai-core/fake-chat-model.mock';
import type { ChatStreamEvent } from './ai-chat.types';
import { endEvents } from './chat-events.mock';

// Pause and resume on their own, apart from the Shopper: the garage agent stands in for a pausing
// agent, asks the owner through interrupt() and answers with what they said.
jest.mock('./agents/garage/garage.agent', () => ({
  garageAgent: jest.fn(() => ({
    invoke: jest.fn(() => {
      const said = interrupt<string, string>('Search bazaars?');
      return Promise.resolve({
        answer: `You said ${said}.`,
        cards: [],
        status: 'completed',
        usage: { input_tokens: 10, cached_tokens: 0, output_tokens: 5 },
      });
    }),
  })),
}));

const OWNER_ID = 7;
const STRANGER_ID = 8;

describe('AiChatService interrupt and resume', () => {
  let service: AiChatService;
  let events: ChatStreamEvent[];

  const mockPrisma = {
    users: { findUnique: jest.fn().mockResolvedValue({ language: 'cs', currency: 'CZK' }) },
    bikes: { findFirst: jest.fn() },
    chat_messages: {
      create: jest.fn(({ data }: { data: { role: string; content: string } }) =>
        Promise.resolve({ id: 2, role: data.role, content: data.content, bike_id: null, created_at: new Date() }),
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
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
      // Only the owner's paused answer is found by its thread.
      findFirst: jest.fn(({ where }: { where: { user_id: number } }) =>
        Promise.resolve(
          where.user_id === OWNER_ID ? { id: 2, conversation_id: 3, chat_conversations: { title: null } } : null,
        ),
      ),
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
  const billing = unlockedBilling();
  const emit = (event: ChatStreamEvent): void => {
    events.push(event);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    events = [];

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiChatService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: BillingService, useValue: billing },
        { provide: NotificationService, useValue: { create: jest.fn() } },
        ChatRunRegistry,
        { provide: ServiceTrackingService, useValue: {} },
        { provide: getLoggerToken(AiChatService.name), useValue: { info: jest.fn(), warn: jest.fn() } },
        { provide: ModelFactory, useValue: { model: () => new FakeChatModel(() => callsTool('garage', 'route-1')) } },
        { provide: CHECKPOINTER, useValue: new MemorySaver() },
        { provide: MANUAL_SEARCH, useValue: { search: jest.fn().mockResolvedValue([]) } },
        { provide: WEB_SEARCH, useValue: new RecordedWebSearch([]) },
      ],
    }).compile();

    service = module.get<AiChatService>(AiChatService);
  });

  // The thread id the paused run was announced with.
  function pausedThread(): string {
    const pause = events.find((event) => event.type === 'interrupt');
    if (pause?.type !== 'interrupt') throw new Error('the run did not pause');
    return pause.thread_id;
  }

  it('pauses with the question and a running answer, then finishes the turn on resume and counts it once', async () => {
    await service.ask(OWNER_ID, { question: 'Najdi mi vidlici.' }, emit);

    expect(endEvents(events)).toEqual([
      { type: 'interrupt', thread_id: expect.any(String) as string, value: 'Search bazaars?' },
    ]);
    expect(mockPrisma.chat_messages.create.mock.calls.map(([arg]) => arg.data.content)).toEqual([
      'Najdi mi vidlici.',
      '',
    ]);

    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: 'You said search.' }) });
    expect(mockPrisma.chat_messages.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ content: 'You said search.', status: 'done' }) }),
    );
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
    // The orchestrator from before the pause and the garage after it.
    expect(mockPrisma.agent_runs.create).toHaveBeenCalledTimes(2);
  });

  it('does not let another user resume the run', async () => {
    await service.ask(OWNER_ID, { question: 'Najdi mi vidlici.' }, emit);
    // The owner's pause is saved; only the stranger's resume is checked.
    mockPrisma.chat_messages.update.mockClear();

    await service.resume(STRANGER_ID, pausedThread(), 'search', emit);

    expect(events.at(-1)).toEqual({ type: 'error', reason: 'failed' });
    expect(mockPrisma.chat_messages.update).not.toHaveBeenCalled();
  });

  it('ends a pause only in the conversation asked in: a pause in another stays answerable', async () => {
    const [conversationA, conversationB] = [3, 4];
    mockPrisma.chat_conversations.findFirst.mockImplementation(({ where }: { where: { id: number } }) =>
      Promise.resolve({ id: where.id, title: null }),
    );
    await service.ask(OWNER_ID, { question: 'Najdi mi vidlici.', conversation_id: conversationA }, emit);
    const pausedInA = pausedThread();
    // The database's paused answers: A's, found by any query not narrowed to another conversation.
    mockPrisma.chat_messages.updateManyAndReturn.mockImplementation(
      ({ where }: { where: { conversation_id?: number } }) =>
        Promise.resolve(where.conversation_id === conversationB ? [] : [{ thread_id: pausedInA }]),
    );

    events = [];
    await service.ask(OWNER_ID, { question: 'A brzdy?', conversation_id: conversationB }, emit);
    expect(mockPrisma.chat_messages.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user_id: OWNER_ID, conversation_id: conversationB, status: 'paused' } }),
    );

    events = [];
    await service.resume(OWNER_ID, pausedInA, 'search', emit);

    // The resumed run names its conversation first, and finishes from A's checkpoint.
    expect(events[0]).toEqual({ type: 'conversation', conversation_id: conversationA, title: null });
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: 'You said search.' }) });
    mockPrisma.chat_messages.updateManyAndReturn.mockResolvedValue([]);
  });
});
