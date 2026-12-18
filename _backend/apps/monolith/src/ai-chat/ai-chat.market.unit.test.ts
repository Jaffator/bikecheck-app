import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { MemorySaver } from '@langchain/langgraph';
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
import type { AgentName } from '../ai-core/ai.config';
import { FakeChatModel, callsTool, saysText, type FakeCall } from '../ai-core/fake-chat-model.mock';
import type { ChatStreamEvent } from './ai-chat.types';
import { endEvents, timelineLines } from './chat-events.mock';

// The market route through `ask` and `resume`: a whole bike or a named part goes straight to the
// "search bazaars?" pause and the Shopper, without the compatibility agent.

const OWNER_ID = 7;
const BIKE = 'Orbea Rallon M10';
const OWN_BIKE_RESULT = {
  answer: 'Podívám se po Orbea Rallon M10 z roku 2022, velikost L, 29".',
  item: { part: BIKE, key_specs: ['model year: 2022', 'frame size: L', 'wheel size: 29"'] },
};

const LISTING = 'https://sport.bazos.cz/inzerat/190002/orbea-rallon-m10.php';
const SHOPPER_ANSWER = 'Rallon M10 je k mání za 89 000 Kč.';

// Only bazoš finds the bike; every other worker returns nothing.
function searchWorkerModel(): FakeChatModel {
  return new FakeChatModel((call: FakeCall) => {
    const onBazos = call.messages[0].text.includes('sport.bazos.cz only');
    const id = `${String(call.messages.length)}-${call.messages[0].text.slice(0, 40)}`;
    const toolMessages = call.messages.filter((message) => message.type === 'tool').length;

    if (toolMessages === 0) return callsTool('search', `s-${id}`, { query: 'Orbea Rallon M10' });
    if (toolMessages === 1 && onBazos) return callsTool('extract', `e-${id}`, { urls: [LISTING] });

    const listings = onBazos
      ? [
          {
            part: 'Orbea Rallon M10 L',
            price: 89000,
            currency: 'CZK',
            condition: 'used',
            location: 'Brno',
            link: LISTING,
          },
        ]
      : [];
    return callsTool('search_worker_result', `r-${id}`, { listings });
  });
}

describe('AiChatService - market route', () => {
  let service: AiChatService;
  let events: ChatStreamEvent[];
  let models: Partial<Record<AgentName, FakeChatModel>>;
  let nextRunId: number;

  const mockPrisma = {
    users: { findUnique: jest.fn().mockResolvedValue({ language: 'cs', currency: 'CZK' }) },
    bikes: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 1,
          bike_brand: 'Orbea',
          bike_model: 'Rallon M10',
          year: 2022,
          bike_size: 'L',
          wheel_size: '29',
          strava_gear_id: null,
          components_mounted: [],
        },
      ]),
    },
    chat_messages: {
      create: jest.fn(({ data }: { data: { role: string; content: string } }) =>
        Promise.resolve({ id: 2, role: data.role, content: data.content, bike_id: null, created_at: new Date() }),
      ),
      update: jest.fn(({ data }: { data: { content: string; status: string; listings?: unknown } }) =>
        Promise.resolve({
          id: 2,
          role: 'assistant',
          content: data.content,
          bike_id: null,
          status: data.status,
          thread_id: null,
          listings: data.listings ?? null,
          created_at: new Date(),
        }),
      ),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({ id: 2, conversation_id: 3, chat_conversations: { title: null } }),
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
    agent_runs: { create: jest.fn(() => Promise.resolve({ id: nextRunId++ })) },
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>) => work(mockPrisma)),
  };
  const billing = unlockedBilling();
  const emit = (event: ChatStreamEvent): void => {
    events.push(event);
  };

  function agentsWritten(): string[] {
    return mockPrisma.agent_runs.create.mock.calls.map(([arg]: [{ data: { agent: string } }]) => arg.data.agent);
  }

  function pausedThread(): string {
    const pause = events.find((event) => event.type === 'interrupt');
    if (pause?.type !== 'interrupt') throw new Error('the run did not pause');
    return pause.thread_id;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    events = [];
    nextRunId = 100;
    models = {
      orchestrator: new FakeChatModel(() => callsTool('market', 'route-1')),
      market: new FakeChatModel([callsTool('get_garage', 'g-1'), callsTool('market_result', 'm-1', OWN_BIKE_RESULT)]),
      shopper: new FakeChatModel([saysText(SHOPPER_ANSWER)]),
      search_worker: searchWorkerModel(),
    };
    billing.isPro.mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiChatService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: BillingService, useValue: billing },
        { provide: NotificationService, useValue: { create: jest.fn() } },
        ChatRunRegistry,
        { provide: ServiceTrackingService, useValue: {} },
        { provide: getLoggerToken(AiChatService.name), useValue: { info: jest.fn(), warn: jest.fn() } },
        {
          provide: ModelFactory,
          useValue: {
            model: (agent: AgentName): FakeChatModel => {
              const model = models[agent];
              if (model === undefined) throw new Error(`no fake model for ${agent}`);
              return model;
            },
          },
        },
        { provide: CHECKPOINTER, useValue: new MemorySaver() },
        { provide: MANUAL_SEARCH, useValue: { search: jest.fn().mockResolvedValue([]) } },
        {
          provide: WEB_SEARCH,
          useValue: new RecordedWebSearch(
            [{ match: ['orbea'], results: [{ title: 'Orbea Rallon M10', url: LISTING, content: '89 000 Kč' }] }],
            [{ url: LISTING, content: 'Orbea Rallon M10 2022, vel. L, 29". Cena: 89 000 Kč. Brno.' }],
          ),
        },
      ],
    }).compile();

    service = module.get<AiChatService>(AiChatService);
  });

  it('reads the own bike from the garage, pauses on it, and finds its listings on "search"', async () => {
    await service.ask(OWNER_ID, { question: 'Kolik stojí moje Orbea Rallon v bazarech?' }, emit);

    expect(timelineLines(events)).toEqual([
      'agent_start orchestrator',
      'agent_end orchestrator completed',
      'agent_start market',
      'tool_start market/get_garage',
      'tool_end market/get_garage completed 1',
      'agent_end market completed',
      `pause search_bazaars ${BIKE}`,
    ]);
    expect(endEvents(events)).toEqual([
      {
        type: 'interrupt',
        thread_id: expect.any(String) as string,
        value: {
          kind: 'search_bazaars',
          part: BIKE,
          message: expect.objectContaining({ content: OWN_BIKE_RESULT.answer }) as unknown,
        },
      },
    ]);
    // The market agent reads the garage and the web, nothing else of the owner's.
    const offered = (models.market?.calls[0].tools ?? []).map(
      (tool) => (tool as { name?: string }).name ?? (tool as { function?: { name: string } }).function?.name,
    );
    expect(offered).toEqual(['get_garage', 'web_search', 'market_result']);
    expect(models.market?.calls[1].messages.some((message) => message.text.includes('"bike_size":"L"'))).toBe(true);

    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    const done = events.at(-1);
    if (done?.type !== 'done') throw new Error('the run did not finish');
    expect(done.message.content).toBe(`${OWN_BIKE_RESULT.answer}\n\n${SHOPPER_ANSWER}`);
    expect(done.message.listings?.map((listing) => listing.link)).toEqual([LISTING]);
    // The workers judge the bike by its specs; the resumed timeline opens with the answered pause.
    const asked = models.search_worker?.calls.map((call) => call.messages[1].text) ?? [];
    expect(asked.every((text) => text.includes(BIKE) && text.includes('frame size: L'))).toBe(true);
    const resumed = timelineLines(events.slice(events.findIndex((event) => event.type === 'interrupt') + 1));
    expect(resumed.slice(0, 3)).toEqual([`pause search_bazaars ${BIKE}`, 'pause_answer search', 'agent_start shopper']);
    // One agent row for the route, the Shopper under the orchestrator; one question counted.
    expect(agentsWritten().slice(0, 3)).toEqual(['orchestrator', 'market', 'shopper']);
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
  });

  it('keeps the pause on the bike when the thread is read back', async () => {
    await service.ask(OWNER_ID, { question: 'Kolik stojí moje Orbea Rallon v bazarech?' }, emit);
    const threadId = pausedThread();
    mockPrisma.chat_messages.findMany.mockResolvedValueOnce([
      {
        id: 2,
        role: 'assistant',
        content: OWN_BIKE_RESULT.answer,
        bike_id: null,
        status: 'paused',
        thread_id: threadId,
        listings: null,
        created_at: new Date(),
      },
    ]);

    const thread = await service.getConversation(OWNER_ID, 3);

    expect(thread[0].pause).toEqual({ thread_id: threadId, kind: 'search_bazaars', part: BIKE });
  });

  it('pauses on a named bike from the question alone', async () => {
    const named = { answer: 'Podívám se po Canyon Strive.', item: { part: 'Canyon Strive', key_specs: [] } };
    models.market = new FakeChatModel([callsTool('market_result', 'm-1', named)]);

    await service.ask(OWNER_ID, { question: 'Najdi mi v bazarech Canyon Strive' }, emit);

    expect(endEvents(events)).toEqual([
      expect.objectContaining({
        type: 'interrupt',
        value: expect.objectContaining({ kind: 'search_bazaars', part: 'Canyon Strive' }) as unknown,
      }),
    ]);
  });

  it('asks back without a pause when the question is too vague to search', async () => {
    const vague = { answer: 'Jaké kolo mám hledat? Napiš značku a model.', item: null };
    models.market = new FakeChatModel([callsTool('market_result', 'm-1', vague)]);

    await service.ask(OWNER_ID, { question: 'Najdi mi nějaké kolo' }, emit);

    expect(endEvents(events)).toEqual([{ type: 'done', message: expect.objectContaining({ content: vague.answer }) }]);
    expect(models.search_worker?.calls).toHaveLength(0);
    expect(agentsWritten()).toEqual(['orchestrator', 'market']);
  });

  it('gives a Free account the Pro offer, and searches nothing', async () => {
    billing.isPro.mockResolvedValue(false);

    await service.ask(OWNER_ID, { question: 'Kolik stojí moje Orbea Rallon v bazarech?' }, emit);
    expect(endEvents(events)[0]).toEqual(
      expect.objectContaining({
        type: 'interrupt',
        value: expect.objectContaining({ kind: 'pro_offer', part: BIKE }) as unknown,
      }),
    );

    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    expect(models.search_worker?.calls).toHaveLength(0);
    expect(models.shopper?.calls).toHaveLength(0);
  });

  it('offers the orchestrator the market route beside compatibility, which keeps fit questions', async () => {
    models.orchestrator = new FakeChatModel(() => callsTool('compatibility', 'route-1'));
    models.compatibility = new FakeChatModel([
      callsTool('compatibility_result', 'c-1', {
        answer: 'Sedí Pike 29.',
        standards_checked: [],
        parts: [],
        wants_part: true,
      }),
    ]);

    await service.ask(OWNER_ID, { question: 'Jaká vidlice mi sedí na Rallon?' }, emit);

    const routes = (models.orchestrator.calls[0].tools ?? []).map(
      (tool) => (tool as { name?: string }).name ?? (tool as { function?: { name: string } }).function?.name,
    );
    expect(routes).toEqual(expect.arrayContaining(['compatibility', 'market']));
    expect(models.market?.calls).toHaveLength(0);
    expect(agentsWritten()).toEqual(['orchestrator', 'compatibility']);
  });
});
