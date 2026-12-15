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

// The Shopper through `ask` and `resume`: the pause after parts that fit, the Pro gate, and the
// Search Workers in parallel on recorded search responses.

const OWNER_ID = 7;
const QUESTION = 'Jaká vidlice mi sedí na Hightower?';
const PART = 'RockShox Pike Ultimate 29 150 mm 44 mm';

const FORK_RESULT = {
  answer: 'Na Hightower sedí RockShox Pike 29 150 mm s offsetem 44 mm.',
  standards_checked: ['wheel size: 29"', 'axle: Boost 15x110'],
  parts: [{ part: PART, key_specs: ['wheel size: 29"', 'travel: 150 mm'], confidence: 'fits' }],
  wants_part: true,
};

const BAZOS_LISTING = 'https://sport.bazos.cz/inzerat/190001/rockshox-pike-29.php';
const CYKLOBAZAR_LISTING = 'https://www.cyklobazar.cz/inzerat/55501/rockshox-pike-29';

// What Tavily answers per site; `include_domains` picks the hits of a worker's source.
const RECORDED_SEARCHES = [
  {
    match: ['pike'],
    results: [
      { title: 'RockShox Pike 29 150', url: BAZOS_LISTING, content: 'Prodám Pike 29, 150 mm, 9 500 Kč' },
      { title: 'Pike Ultimate 29', url: CYKLOBAZAR_LISTING, content: 'Pike Ultimate 29, 12 000 Kč' },
    ],
  },
];

const RECORDED_PAGES = [
  { url: BAZOS_LISTING, content: 'RockShox Pike 29 150 mm, 44 mm offset. Vidělo: 120 Cena: 9 500 Kč. Brno.' },
  { url: CYKLOBAZAR_LISTING, content: 'Pike Ultimate 29, 150 mm. Stav: použité. Cena: 12 000 Kč. Praha.' },
];

const SHOPPER_ANSWER = 'Pike 29 je k mání za 9 500–12 000 Kč.';

// The source a worker call is for, read from its system prompt.
function sourceOf(call: FakeCall): string {
  return call.messages[0].text;
}

function toolMessages(call: FakeCall): number {
  return call.messages.filter((message) => message.type === 'tool').length;
}

// Each worker searches, opens its one listing, and returns it. sbazar breaks; bazoš also claims a
// listing it never opened, which must not get through.
function searchWorkerModel(): FakeChatModel {
  return new FakeChatModel((call) => {
    const prompt = sourceOf(call);
    const id = `${String(call.messages.length)}-${prompt.slice(0, 40)}`;
    if (prompt.includes('sbazar.cz only')) throw new Error('sbazar is down');

    const listing = prompt.includes('sport.bazos.cz only')
      ? BAZOS_LISTING
      : prompt.includes('cyklobazar.cz only')
        ? CYKLOBAZAR_LISTING
        : undefined;

    if (toolMessages(call) === 0) return callsTool('search', `s-${id}`, { query: 'RockShox Pike 29' });
    if (toolMessages(call) === 1 && listing !== undefined) return callsTool('extract', `e-${id}`, { urls: [listing] });

    const listings =
      listing === undefined
        ? []
        : [
            {
              part: 'RockShox Pike 29',
              price: listing === BAZOS_LISTING ? 9500 : 12000,
              currency: 'CZK',
              condition: 'used',
              location: listing === BAZOS_LISTING ? 'Brno' : 'Praha',
              link: listing,
            },
            ...(listing === BAZOS_LISTING
              ? [
                  {
                    part: 'Pike claimed from a snippet',
                    price: 100,
                    currency: 'CZK',
                    condition: 'unknown',
                    location: null,
                    link: 'https://sport.bazos.cz/inzerat/1/never-opened.php',
                  },
                ]
              : []),
          ];

    return callsTool('search_worker_result', `r-${id}`, { listings });
  });
}

interface AgentRunArg {
  data: { agent: string; status: string; parent_run_id: number | null; input_summary: string; source?: string };
}

describe('AiChatService - Shopper', () => {
  let service: AiChatService;
  let events: ChatStreamEvent[];
  let models: Partial<Record<AgentName, FakeChatModel>>;
  let webSearch: RecordedWebSearch;
  let nextRunId: number;

  const mockPrisma = {
    users: { findUnique: jest.fn().mockResolvedValue({ language: 'cs', currency: 'CZK' }) },
    bikes: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    chat_messages: {
      create: jest.fn(({ data }: { data: { role: string; content: string } }) =>
        Promise.resolve({ id: 2, role: data.role, content: data.content, bike_id: null, created_at: new Date() }),
      ),
      // The answer written at the start is filled in at the pause and finished at the end.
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

  function runsWritten(): AgentRunArg['data'][] {
    return mockPrisma.agent_runs.create.mock.calls.map(([arg]: [AgentRunArg]) => arg.data);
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
    webSearch = new RecordedWebSearch(RECORDED_SEARCHES, RECORDED_PAGES);
    models = {
      orchestrator: new FakeChatModel(() => callsTool('compatibility', 'route-1')),
      compatibility: new FakeChatModel([callsTool('compatibility_result', 'c-1', FORK_RESULT)]),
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
        { provide: WEB_SEARCH, useValue: webSearch },
      ],
    }).compile();

    service = module.get<AiChatService>(AiChatService);
  });

  it('saves the answer and counts the question at the pause, then asks to search bazaars', async () => {
    await service.ask(OWNER_ID, { question: QUESTION }, emit);

    expect(endEvents(events)).toEqual([
      {
        type: 'interrupt',
        thread_id: expect.any(String) as string,
        value: {
          kind: 'search_bazaars',
          part: PART,
          message: expect.objectContaining({ id: 2, content: FORK_RESULT.answer }) as unknown,
        },
      },
    ]);
    expect(models.search_worker?.calls).toHaveLength(0);
    // An owner who never answers still has the question and its answer in the thread.
    expect(mockPrisma.chat_messages.create.mock.calls.map(([arg]) => arg.data.content)).toEqual([QUESTION, '']);
    expect(mockPrisma.chat_messages.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ content: FORK_RESULT.answer, status: 'paused' }) }),
    );
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
    expect(runsWritten().map((run) => run.agent)).toEqual(['orchestrator', 'compatibility']);
  });

  it('does not pause when no part fits', async () => {
    models.compatibility = new FakeChatModel([callsTool('compatibility_result', 'c-1', { ...FORK_RESULT, parts: [] })]);

    await service.ask(OWNER_ID, { question: QUESTION }, emit);

    expect(endEvents(events)).toEqual([
      { type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) },
    ]);
  });

  it('does not pause when the owner only checks a part they named', async () => {
    models.compatibility = new FakeChatModel([
      callsTool('compatibility_result', 'c-1', { ...FORK_RESULT, wants_part: false }),
    ]);

    await service.ask(OWNER_ID, { question: 'Sedí mi na Hightower Pike 150 mm?' }, emit);

    expect(endEvents(events)).toEqual([
      { type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) },
    ]);
  });

  it('saves the listings with the answer for the cards, and each worker with its source', async () => {
    await service.ask(OWNER_ID, { question: QUESTION }, emit);
    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    const done = events.at(-1);
    if (done?.type !== 'done') throw new Error('the run did not finish');
    expect(done.message.listings?.map((listing) => [listing.source, listing.price, listing.link])).toEqual([
      ['bazos.cz', 9500, BAZOS_LISTING],
      ['cyklobazar.cz', 12000, CYKLOBAZAR_LISTING],
    ]);
    const sources = runsWritten()
      .filter((run) => run.agent === 'search_worker')
      .map((run) => run.source)
      .sort();
    expect(sources).toEqual(['bazos.cz', 'bazos.sk', 'cyklobazar.cz', 'mtbiker', 'sbazar.cz', 'web', 'zbozi.cz']);
  });

  it('on "search" runs a Search Worker per source in parallel and merges what they found', async () => {
    await service.ask(OWNER_ID, { question: QUESTION }, emit);
    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    // Six fixed sources limited to their sites, plus the open web; sbazar broke before searching.
    expect(webSearch.queries.map((query) => query.include_domains?.join(',') ?? 'web').sort()).toEqual([
      'cyklobazar.cz',
      'mtbiker.sk,mtbiker.cz',
      'sport.bazos.cz',
      'sport.bazos.sk',
      'web',
      'zbozi.cz',
    ]);
    // Every listing returned was opened first.
    expect(webSearch.extracted.sort()).toEqual([BAZOS_LISTING, CYKLOBAZAR_LISTING].sort());

    // A worker per source under the Shopper, each with its own tool calls; a broken source ends failed.
    const lines = timelineLines(events);
    expect(lines.filter((line) => line.includes('search_worker:bazos.cz'))).toEqual([
      'agent_start search_worker:bazos.cz',
      'tool_start search_worker:bazos.cz/search {"query":"RockShox Pike 29"}',
      'tool_end search_worker:bazos.cz/search completed 1',
      'tool_start search_worker:bazos.cz/extract',
      'tool_end search_worker:bazos.cz/extract completed 1',
      'agent_end search_worker:bazos.cz completed',
    ]);
    expect(lines.filter((line) => line.includes('search_worker:sbazar.cz'))).toEqual([
      'agent_start search_worker:sbazar.cz',
      'agent_end search_worker:sbazar.cz failed',
    ]);
    expect(lines.filter((line) => line.startsWith('agent_start search_worker'))).toHaveLength(7);
    expect(lines.filter((line) => line.includes('shopper'))).toEqual([
      'agent_start shopper',
      'agent_end shopper completed',
    ]);
    expect(lines.indexOf('agent_end shopper completed')).toBe(lines.length - 1);
    const shopperRun = events.find((event) => event.type === 'agent_start' && event.agent === 'shopper');
    const workerParents = events.flatMap((event) =>
      event.type === 'agent_start' && event.agent === 'search_worker' ? [event.parent_id] : [],
    );
    expect(new Set(workerParents)).toEqual(new Set([shopperRun?.type === 'agent_start' ? shopperRun.run_id : '']));

    // The Shopper gets the live listings, cheapest first, the range, and the failed source - but
    // not the listing a worker claimed without opening it.
    const shopperInput = JSON.parse(models.shopper?.calls[0].messages[1].text ?? '') as {
      listings: { link: string; source: string }[];
      price_range: Record<string, { min: number; max: number }>;
      failed_sources: string[];
    };
    expect(shopperInput.listings.map((listing) => [listing.source, listing.link])).toEqual([
      ['bazos.cz', BAZOS_LISTING],
      ['cyklobazar.cz', CYKLOBAZAR_LISTING],
    ]);
    expect(shopperInput.price_range).toEqual({ CZK: { min: 9500, max: 12000, listings: 2 } });
    expect(shopperInput.failed_sources).toEqual(['sbazar.cz']);

    // The saved answer takes the Shopper's part; the question is not counted again.
    expect(events.at(-1)).toEqual({
      type: 'done',
      message: expect.objectContaining({ id: 2, content: `${FORK_RESULT.answer}\n\n${SHOPPER_ANSWER}` }),
    });
    expect(mockPrisma.chat_messages.create).toHaveBeenCalledTimes(2);
    expect(mockPrisma.chat_messages.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 2 } }));
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);

    // Orchestrator 100, compatibility 101, Shopper 102 under the orchestrator, workers under the Shopper.
    const runs = runsWritten();
    expect(runs.slice(0, 3).map((run) => [run.agent, run.parent_run_id])).toEqual([
      ['orchestrator', null],
      ['compatibility', 100],
      ['shopper', 100],
    ]);
    const workers = runs.slice(3);
    expect(workers).toHaveLength(7);
    expect(workers.every((run) => run.agent === 'search_worker' && run.parent_run_id === 102)).toBe(true);
    expect(workers.filter((run) => run.status === 'failed').map((run) => run.input_summary)).toEqual([
      `sbazar.cz: ${PART}`,
    ]);
  });

  it('gives the Search Workers nothing of the user, and only search and extract', async () => {
    await service.ask(OWNER_ID, { question: QUESTION }, emit);
    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    const calls = models.search_worker?.calls ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      const names = call.tools.map((tool) => {
        const offered = tool as { name?: string; function?: { name: string } };
        return offered.name ?? offered.function?.name;
      });
      expect(names).toEqual(['search', 'extract', 'search_worker_result']);
    }
    const seen = JSON.stringify(calls.map((call) => call.messages));
    expect(seen).not.toContain('Hightower');
    expect(seen).not.toContain(FORK_RESULT.answer);
    expect(seen).toContain(PART);
  });

  it('ends the turn without searching when the owner declines', async () => {
    await service.ask(OWNER_ID, { question: QUESTION }, emit);
    await service.resume(OWNER_ID, pausedThread(), 'decline', emit);

    expect(models.search_worker?.calls).toHaveLength(0);
    expect(webSearch.queries).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) });
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
  });

  it('gives a Free account the Pro offer at the pause, and searches nothing whatever it answers', async () => {
    billing.isPro.mockResolvedValue(false);

    await service.ask(OWNER_ID, { question: QUESTION }, emit);

    expect(endEvents(events)[0]).toEqual(
      expect.objectContaining({ type: 'interrupt', value: expect.objectContaining({ kind: 'pro_offer' }) as unknown }),
    );

    await service.resume(OWNER_ID, pausedThread(), 'search', emit);

    expect(models.search_worker?.calls).toHaveLength(0);
    expect(models.shopper?.calls).toHaveLength(0);
    expect(webSearch.queries).toHaveLength(0);
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) });
    expect(runsWritten().map((run) => run.agent)).toEqual(['orchestrator', 'compatibility']);
  });
});
