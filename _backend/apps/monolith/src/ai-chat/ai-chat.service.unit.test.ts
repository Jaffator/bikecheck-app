import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { MemorySaver } from '@langchain/langgraph';
import { AIMessage } from '@langchain/core/messages';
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
import { RecordedWebSearch, type RecordedSearch } from '../ai-core/recorded-web-search.mock';
import { ModelFactory } from '../ai-core/model-factory';
import type { AgentName } from '../ai-core/ai.config';
import {
  FakeChatModel,
  callsTool,
  fillsAnswer,
  saysText,
  type FakeCall,
  type FakeScript,
} from '../ai-core/fake-chat-model.mock';
import type { ChatStreamEvent } from './ai-chat.types';
import { endEvents, timelineLines } from './chat-events.mock';

const OWNER_ID = 7;
const BIKE_ID = 21;
const CONVERSATION_ID = 3;
const CREATED_AT = new Date('2026-09-09T08:39:40.000Z');

// The garage the tool reads, in the shape the query selects it.
const GARAGE = [
  {
    id: BIKE_ID,
    bike_brand: 'Santa Cruz',
    bike_model: 'Hightower',
    total_km: 4300,
    total_time_min: 12_000,
    total_elevation_m: 51_000,
    components_mounted: [
      {
        id: 55,
        component_type_id: 12,
        component_desc: 'Shimano XT M8100',
        position: null,
        total_km: 1240,
        total_time_min: 3600,
        component_types: { component_type: 'Chain' },
      },
    ],
  },
];

// One past turn as the thread stores it, newest message first - the order the history is read
// in. `answerChars` is what makes a turn expensive enough to be cut.
function storedTurn(index: number, answerChars: number): { role: string; content: string; status: string }[] {
  return [
    { role: 'assistant', content: `answer-${String(index)} ${'a'.repeat(answerChars)}`, status: 'done' },
    { role: 'user', content: `question-${String(index)}`, status: 'done' },
  ];
}

// What the web says about the bike and the fork, recorded once and replayed.
const RECORDED_SEARCHES: RecordedSearch[] = [
  {
    match: ['hightower'],
    results: [
      {
        title: 'Hightower 3 specifications',
        url: 'https://www.santacruzbicycles.com/hightower',
        content: '29" wheels, 150 mm fork travel, 44 mm offset, Boost 15x110 front axle, 160 mm post mount.',
      },
    ],
  },
];

// The compatibility agent's structured result, filled in by its last call.
const FORK_RESULT = {
  answer: 'Na Hightower sedí RockShox Pike 29 150 mm s offsetem 44 mm; ověřil jsem osu, zdvih a offset.',
  standards_checked: ['wheel size: 29"', 'axle: Boost 15x110', 'travel: 150 mm', 'offset: 44 mm'],
  parts: [{ part: 'RockShox Pike Ultimate 29 150 mm 44 mm', key_specs: ['axle: Boost 15x110'], confidence: 'fits' }],
  wants_part: true,
};

// The diagnostic agent's structured results: nothing to buy, a question back, and a worn part.
const LOOSE_THRU_AXLE = {
  answer: 'Nejspíš povolená přední osa. Dotáhni ji, nic kupovat nemusíš.',
  needs_follow_up: false,
  likely_cause: 'loose front thru axle',
  confidence: 'medium',
  part: null,
};

const FOLLOW_UP = {
  answer: 'Cvaká to při šlapání, nebo i když jen jedeš z kopce bez šlapání?',
  needs_follow_up: true,
  likely_cause: '',
  confidence: 'low',
  part: null,
};

const WORN_CHAIN = {
  answer: 'Řetěz je na 132 % intervalu, přeskakuje kvůli opotřebení.',
  needs_follow_up: false,
  likely_cause: 'worn chain, 132% of its replacement interval',
  confidence: 'high',
  part: 'chain, 11-speed, Shimano HG',
};

const CHAIN_RESULT = {
  answer: 'Sedí Shimano XT CN-M8100, 11 rychlostí.',
  standards_checked: ['speeds: 11'],
  parts: [{ part: 'Shimano CN-HG701-11', key_specs: ['speeds: 11'], confidence: 'fits' }],
  // The diagnosis needs the part, so the turn pauses whatever the model said here.
  wants_part: false,
};

// The owner's overdue chain, as Service Tracking reads it.
const WORN_CHAIN_READING = {
  bike_id: BIKE_ID,
  bike_brand: 'Santa Cruz',
  bike_model: 'Hightower',
  year: 2022,
  component_mounted_id: 31,
  component_type_id: 4,
  component_type: 'Chain',
  component_desc: 'Shimano XT',
  position: null,
  event_action_id: 5,
  action_name: 'Replace',
  axis: 'km',
  measure: 'drivetrain_km',
  current: 1320,
  interval: 1000,
  percentage: 132,
  level: 'overdue',
};

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

// The tools a model was offered, by name: LangChain tools and raw function definitions alike.
function toolNames(call: FakeCall): string[] {
  return call.tools.map((tool) => {
    const offered = tool as { name?: string; function?: { name: string } };
    return offered.name ?? offered.function?.name ?? '';
  });
}

// The last word is the one call forced to fill in the garage agent's answer.
function isLastWord(call: FakeCall): boolean {
  return call.toolChoice === 'garage_result';
}

// The garage agent's answer, with no cards.
function garageSays(text: string, tokens?: { input: number; output: number }): AIMessage {
  return fillsAnswer('garage_result', { answer: text }, tokens);
}

// What one write of the thread was asked to store.
interface CreateArg {
  data: {
    role: string;
    content: string;
    bike_id: number | null;
    status?: string;
  };
}

// How the answer written at the start was filled in.
interface UpdateArg {
  where: { id: number };
  data: { content?: string; total_tokens?: number; status: string; cards?: unknown };
}

// What one agent_runs write was asked to store.
interface AgentRunArg {
  data: {
    agent: string;
    model: string;
    status: string;
    parent_run_id: number | null;
    input_tokens: number;
    output_tokens: number;
    chat_tool_calls: { create: unknown[] };
  };
}

describe('AiChatService', () => {
  let service: AiChatService;
  let events: ChatStreamEvent[];
  let models: Partial<Record<AgentName, FakeChatModel>>;
  let webSearch: RecordedWebSearch;

  const mockPrisma = {
    users: { findUnique: jest.fn() },
    bikes: { findFirst: jest.fn(), findMany: jest.fn() },
    chat_messages: {
      create: jest.fn(),
      update: jest.fn(),
      updateManyAndReturn: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      aggregate: jest.fn(),
      deleteMany: jest.fn(),
    },
    chat_conversations: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    agent_runs: { create: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(),
  };

  // The wear readings are the one tool the loop does not read through Prisma.
  const mockServiceTracking = { getGarageTrackedActions: jest.fn() };

  const mockLogger = { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };

  const billing = unlockedBilling();

  const mockNotifications = { create: jest.fn() };

  // The garage agent's script; the orchestrator always hands the question to the garage.
  function stub(garage: FakeScript): FakeChatModel {
    models.orchestrator = new FakeChatModel(() => callsTool('garage', 'route-1'));
    models.garage = new FakeChatModel(garage);
    return models.garage;
  }

  // The compatibility agent's script; the orchestrator hands it the question.
  function stubCompatibility(compatibility: FakeScript): FakeChatModel {
    models.orchestrator = new FakeChatModel(() => callsTool('compatibility', 'route-1'));
    models.garage = new FakeChatModel([]);
    models.compatibility = new FakeChatModel(compatibility);
    return models.compatibility;
  }

  // The diagnostic agent's script; the orchestrator hands it the symptom.
  function stubDiagnostic(diagnostic: FakeScript): FakeChatModel {
    models.orchestrator = new FakeChatModel(() => callsTool('diagnostic', 'route-1'));
    models.garage = new FakeChatModel([]);
    models.compatibility = new FakeChatModel([]);
    models.diagnostic = new FakeChatModel(diagnostic);
    return models.diagnostic;
  }

  function created(): CreateArg[] {
    return mockPrisma.chat_messages.create.mock.calls.map(([arg]: [CreateArg]) => arg);
  }

  function updated(): UpdateArg[] {
    return mockPrisma.chat_messages.update.mock.calls.map(([arg]: [UpdateArg]) => arg);
  }

  function runsWritten(): AgentRunArg[] {
    return mockPrisma.agent_runs.create.mock.calls.map(([arg]: [AgentRunArg]) => arg);
  }

  function emit(event: ChatStreamEvent): void {
    events.push(event);
  }

  // Parts that fit pause the turn before the Shopper; declining finishes it.
  async function declineSearch(): Promise<void> {
    const pause = events.find((event) => event.type === 'interrupt');
    if (pause?.type !== 'interrupt') throw new Error('the run did not pause');
    await service.resume(OWNER_ID, pause.thread_id, 'decline', emit);
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    events = [];
    models = {};
    webSearch = new RecordedWebSearch(RECORDED_SEARCHES);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiChatService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: BillingService, useValue: billing },
        { provide: NotificationService, useValue: mockNotifications },
        ChatRunRegistry,
        { provide: ServiceTrackingService, useValue: mockServiceTracking },
        { provide: getLoggerToken(AiChatService.name), useValue: mockLogger },
        // The seam the agents are tested through: each gets its scripted fake.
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
        // The web, replayed from recordings.
        { provide: MANUAL_SEARCH, useValue: { search: jest.fn().mockResolvedValue([]) } },
        { provide: WEB_SEARCH, useValue: webSearch },
      ],
    }).compile();

    service = module.get<AiChatService>(AiChatService);

    mockPrisma.users.findUnique.mockResolvedValue({ language: 'cs', currency: 'CZK' });
    mockPrisma.bikes.findFirst.mockResolvedValue(null);
    mockPrisma.bikes.findMany.mockResolvedValue(GARAGE);
    mockPrisma.chat_messages.findMany.mockResolvedValue([]);
    mockPrisma.chat_messages.aggregate.mockResolvedValue({ _sum: { total_tokens: 0 }, _min: { created_at: null } });
    mockServiceTracking.getGarageTrackedActions.mockResolvedValue([]);
    mockPrisma.$transaction.mockImplementation((work: (tx: typeof mockPrisma) => Promise<unknown>) => work(mockPrisma));
    mockPrisma.chat_messages.create.mockImplementation(({ data }: CreateArg) =>
      Promise.resolve({
        id: data.role === 'assistant' ? 2 : 1,
        role: data.role,
        content: data.content,
        bike_id: data.bike_id,
        created_at: CREATED_AT,
      }),
    );
    mockPrisma.chat_messages.update.mockImplementation(({ data }: UpdateArg) =>
      Promise.resolve({
        id: 2,
        role: 'assistant',
        content: data.content ?? '',
        bike_id: null,
        status: data.status,
        thread_id: null,
        cards: data.cards ?? null,
        created_at: CREATED_AT,
      }),
    );
    mockPrisma.chat_messages.updateManyAndReturn.mockResolvedValue([]);
    // The paused answer a resume continues.
    mockPrisma.chat_messages.findFirst.mockResolvedValue({
      id: 2,
      conversation_id: CONVERSATION_ID,
      chat_conversations: { title: null },
    });
    mockPrisma.chat_conversations.create.mockResolvedValue({ id: CONVERSATION_ID });
    mockPrisma.chat_conversations.update.mockResolvedValue({ id: CONVERSATION_ID });
    mockPrisma.chat_conversations.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.chat_conversations.findFirst.mockResolvedValue({ id: CONVERSATION_ID, title: 'Kazeta pro Hightower' });
    mockPrisma.agent_runs.create.mockImplementation(({ data }: AgentRunArg) =>
      Promise.resolve({ id: data.agent === 'orchestrator' ? 100 : 101 }),
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('writes the whole turn and a run per agent, but never what a tool returned', async () => {
    stub([callsTool('get_garage', 'call-1'), garageSays('You have a Santa Cruz Hightower.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(timelineLines(events)).toEqual([
      'agent_start orchestrator',
      'agent_end orchestrator completed',
      'agent_start garage',
      'tool_start garage/get_garage',
      'tool_end garage/get_garage completed 1',
      'agent_end garage completed',
    ]);
    expect(endEvents(events)).toEqual([
      {
        type: 'done',
        message: {
          id: 2,
          role: 'assistant',
          content: 'You have a Santa Cruz Hightower.',
          bike_id: null,
          created_at: CREATED_AT.toISOString(),
          status: 'done',
        },
      },
    ]);

    // The question and an empty, running answer at the start; the answer filled in at the end.
    const writes = created();
    expect(writes.map((write) => [write.data.role, write.data.content, write.data.status])).toEqual([
      ['user', 'Jaká mám kola?', undefined],
      ['assistant', '', 'running'],
    ]);
    // Orchestrator 15, garage two rounds of 15.
    expect(updated().at(-1)?.data).toEqual({
      content: 'You have a Santa Cruz Hightower.',
      total_tokens: 45,
      status: 'done',
    });

    const [orchestrator, garage] = runsWritten();
    expect(orchestrator.data).toEqual(
      expect.objectContaining({
        agent: 'orchestrator',
        model: 'gpt-6-luna',
        status: 'completed',
        parent_run_id: null,
        input_tokens: 10,
        output_tokens: 5,
      }),
    );
    expect(garage.data).toEqual(
      expect.objectContaining({
        agent: 'garage',
        status: 'completed',
        parent_run_id: 100,
        input_tokens: 20,
        output_tokens: 10,
      }),
    );
    expect(garage.data.chat_tool_calls.create).toEqual([
      {
        tool_name: 'get_garage',
        arguments: {},
        row_count: 1,
        truncated: false,
        duration_ms: expect.any(Number) as number,
        status: 'completed',
        message_id: 2,
      },
    ]);

    // Nothing of what the tool answered reaches the rows.
    expect(JSON.stringify(runsWritten())).not.toContain('Shimano');
  });

  it("streams the router's intent first, before any agent event, and links each run to its caller", async () => {
    stub([callsTool('get_garage', 'call-1'), garageSays('You have a Santa Cruz Hightower.')]);
    models.orchestrator = new FakeChatModel(() => callsTool('garage', 'route-1', { intent: ' tvoje kola ' }));

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    // The new conversation it is in, then the intent before any agent event.
    expect(events.slice(0, 2)).toEqual([
      { type: 'conversation', conversation_id: CONVERSATION_ID, title: null },
      { type: 'understood', text: 'tvoje kola' },
    ]);
    expect(timelineLines(events).slice(0, 2)).toEqual(['understood tvoje kola', 'agent_start orchestrator']);

    const starts = events.flatMap((event) => (event.type === 'agent_start' ? [event] : []));
    const [router, garage] = starts;
    expect(router.parent_id).toBeNull();
    expect(garage.parent_id).toBe(router.run_id);
    // Saved with the answer for the saved timeline.
    expect(updated().at(-1)?.data).toEqual(expect.objectContaining({ intent: 'tvoje kola' }));
    const toolStart = events.find((event) => event.type === 'tool_start');
    expect(toolStart?.type === 'tool_start' && toolStart.run_id).toBe(garage.run_id);
  });

  it('answers an off-topic question from the router itself and runs no agent', async () => {
    const garage = stub([]);
    models.orchestrator = new FakeChatModel(() =>
      callsTool('off_topic', 'route-1', {
        intent: 'recept na guláš',
        answer: 'Tohle je mimo rozsah aplikace BikeCheck.',
      }),
    );

    await service.ask(OWNER_ID, { question: 'Recept na guláš' }, emit);

    expect(garage.calls).toHaveLength(0);
    expect(timelineLines(events).filter((line) => line.startsWith('agent_start'))).toEqual([
      'agent_start orchestrator',
    ]);
    expect(updated().at(-1)?.data).toEqual(
      expect.objectContaining({ content: 'Tohle je mimo rozsah aplikace BikeCheck.', intent: 'recept na guláš' }),
    );
    expect(runsWritten()).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ agent: 'orchestrator', output_summary: 'off_topic' }) }),
    ]);
  });

  it('gives two tool calls in one round a start and an end each, with only the shown arguments', async () => {
    const bothAtOnce = new AIMessage({
      content: '',
      tool_calls: [
        { name: 'get_garage', id: 'call-1', args: {}, type: 'tool_call' },
        {
          name: 'list_tracked_actions',
          id: 'call-2',
          args: { bike_id: BIKE_ID, min_percentage: 80 },
          type: 'tool_call',
        },
      ],
      usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    });
    stub([bothAtOnce, garageSays('One bike, no parts.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    const lines = timelineLines(events);
    expect(lines.filter((line) => line.startsWith('tool_start'))).toEqual([
      'tool_start garage/get_garage',
      `tool_start garage/list_tracked_actions {"bike_id":${String(BIKE_ID)}}`,
    ]);
    expect(lines.filter((line) => line.startsWith('tool_end'))).toHaveLength(2);
    const callIds = events.flatMap((event) => (event.type === 'tool_start' ? [event.call_id] : []));
    expect(new Set(callIds).size).toBe(2);
  });

  it('ends a failed tool call as failed, with its error for admins', async () => {
    mockPrisma.bikes.findMany.mockRejectedValue(new Error('the database is down'));
    stub([callsTool('get_garage', 'call-1'), garageSays('I could not read the garage.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(timelineLines(events)).toContain('tool_end garage/get_garage failed the database is down');
    expect(runsWritten()[1].data.chat_tool_calls.create).toEqual([
      expect.objectContaining({
        tool_name: 'get_garage',
        status: 'failed',
        error: 'the database is down',
        row_count: 0,
      }),
    ]);
  });

  it('counts one AI question however many agents ran', async () => {
    stub([garageSays('You have a Santa Cruz Hightower.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
    expect(runsWritten()).toHaveLength(2);
  });

  it('sends a last turn with the tools switched off when the rounds run out', async () => {
    const model = stub((call) =>
      isLastWord(call) ? garageSays('Ten rounds in.') : callsTool('get_garage', `call-${String(call.messages.length)}`),
    );

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    // Ten rounds with tools, then one without - the cap is a stopping rule, not an error.
    expect(model.calls).toHaveLength(11);
    expect(model.calls.filter(isLastWord)).toHaveLength(1);
    expect(isLastWord(model.calls[10])).toBe(true);
    expect(JSON.stringify(model.calls[10].messages)).toContain('no tools left');
    expect(events.filter((event) => event.type === 'tool_start')).toHaveLength(10);
    expect(timelineLines(events).at(-1)).toBe('agent_end garage stopped rounds');
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: 'Ten rounds in.' }) });
    expect(runsWritten()[1].data).toEqual(expect.objectContaining({ status: 'stopped', stop_reason: 'rounds' }));
  });

  it('answers from what it read when the minute runs out', async () => {
    let reachedModel: () => void = () => undefined;
    const inTheModel = new Promise<void>((resolve) => {
      reachedModel = resolve;
    });

    stub(async (call) => {
      if (isLastWord(call)) return garageSays('From what I read, you have one bike.');

      reachedModel();
      return await new Promise<AIMessage>((_resolve, reject) => {
        call.signal?.addEventListener('abort', () => reject(abortError()));
      });
    });

    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const asking = service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);
    await inTheModel;
    await jest.advanceTimersByTimeAsync(60_000);
    await asking;

    expect(events.at(-1)).toEqual({
      type: 'done',
      message: expect.objectContaining({ content: 'From what I read, you have one bike.' }),
    });
    expect(timelineLines(events).at(-1)).toBe('agent_end garage stopped timeout');
    expect(created().map((write) => write.data.role)).toEqual(['user', 'assistant']);
  });

  it('keeps the question with a failed answer when the turn fails, and counts nothing', async () => {
    stub(() => Promise.reject(new Error('the provider is down')));

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(endEvents(events)).toEqual([{ type: 'error', reason: 'failed' }]);
    expect(timelineLines(events).at(-1)).toBe('agent_end garage failed');
    expect(created().map((write) => write.data.role)).toEqual(['user', 'assistant']);
    expect(updated()).toEqual([{ where: { id: 2 }, data: { status: 'failed' } }]);
    expect(billing.countAiQuestion).not.toHaveBeenCalled();
  });

  it('does not replay a failed turn to the model', async () => {
    mockPrisma.chat_messages.findMany.mockResolvedValue([
      { role: 'assistant', content: '', status: 'failed' },
      { role: 'user', content: 'question-failed', status: 'done' },
      ...storedTurn(1, 10),
    ]);
    const model = stub([garageSays('One bike.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?', conversation_id: CONVERSATION_ID }, emit);

    const sent = JSON.stringify(model.calls[0].messages);
    expect(sent).toContain('question-1');
    expect(sent).not.toContain('question-failed');
  });

  it('does not call the model at all over the daily budget, and says when the window frees up', async () => {
    // The cap spent, and the oldest of it paid for at six in the morning.
    mockPrisma.chat_messages.aggregate.mockResolvedValue({
      _sum: { total_tokens: 200_000 },
      _min: { created_at: new Date('2026-09-09T06:00:00.000Z') },
    });
    const model = stub([garageSays('Never asked.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(model.calls).toHaveLength(0);
    expect(models.orchestrator?.calls).toHaveLength(0);
    // A concrete time, twenty-four hours after the oldest answer in the window.
    expect(events).toEqual([{ type: 'error', reason: 'budget', retry_at: '2026-09-10T06:00:00.000Z' }]);
    expect(mockPrisma.chat_messages.create).not.toHaveBeenCalled();
  });

  it('lets one question cross the cap and stops the one after it', async () => {
    mockPrisma.chat_messages.aggregate.mockResolvedValue({
      _sum: { total_tokens: 199_999 },
      _min: { created_at: new Date('2026-09-09T06:00:00.000Z') },
    });
    stub([garageSays('You have a Santa Cruz Hightower.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    // A token under the cap is under it: the turn runs, however much it goes on to spend.
    expect(events.at(-1)).toEqual({
      type: 'done',
      message: expect.objectContaining({ content: 'You have a Santa Cruz Hightower.' }),
    });
  });

  it('reads a bike that is not the caller as no selection at all', async () => {
    stub([garageSays('You have a Santa Cruz Hightower.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?', bike_id: 999 }, emit);

    expect(created()[1].data.bike_id).toBeNull();
  });

  it('cuts the history at whole turns, dropping the oldest first', async () => {
    // Four turns of ~1 515 tokens each: two fit in the 4 000 the model is told, the rest go.
    mockPrisma.chat_messages.findMany.mockResolvedValue([
      ...storedTurn(4, 4500),
      ...storedTurn(3, 4500),
      ...storedTurn(2, 4500),
      ...storedTurn(1, 4500),
    ]);
    const model = stub([garageSays('The other bike has 1 200 km.')]);

    await service.ask(OWNER_ID, { question: 'A co to druhé kolo?', conversation_id: CONVERSATION_ID }, emit);

    // Question and answer, twice, then the new question - never a question without its answer.
    const prompt = model.calls[0].messages;
    expect(prompt.map((message) => message.type)).toEqual(['system', 'human', 'ai', 'human', 'ai', 'human']);

    const sent = JSON.stringify(prompt);
    expect(sent).toContain('question-3');
    expect(sent).toContain('answer-3');
    expect(sent).toContain('question-4');
    expect(sent).toContain('answer-4');
    expect(sent).not.toContain('question-2');
    expect(sent).not.toContain('answer-2');
    expect(sent).not.toContain('question-1');
    expect(sent).not.toContain('answer-1');
  });

  it('never cuts the current question, however little history fits', async () => {
    // One turn that alone costs more than the whole budget: the history goes, the question stays.
    mockPrisma.chat_messages.findMany.mockResolvedValue(storedTurn(1, 30_000));
    const model = stub([garageSays('You have a Santa Cruz Hightower.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?', conversation_id: CONVERSATION_ID }, emit);

    const prompt = model.calls[0].messages;
    expect(prompt.map((message) => message.type)).toEqual(['system', 'human']);
    expect(JSON.stringify(prompt)).toContain('Jaká mám kola?');
    expect(JSON.stringify(prompt)).not.toContain('question-1');
    expect(events.at(-1)).toEqual({
      type: 'done',
      message: expect.objectContaining({ content: 'You have a Santa Cruz Hightower.' }),
    });
  });

  it('routes a fit question to the compatibility agent, which answers with the standards it checked', async () => {
    const model = stubCompatibility([
      callsTool('get_garage', 'call-1'),
      callsTool('web_search', 'call-2', { query: 'Santa Cruz Hightower fork specifications' }),
      callsTool('compatibility_result', 'call-3', FORK_RESULT),
    ]);

    await service.ask(OWNER_ID, { question: 'Jaká vidlice mi sedí na Hightower?' }, emit);
    await declineSearch();

    // The orchestrator offered every agent, and only the compatibility agent ran.
    expect(toolNames(models.orchestrator?.calls[0] as FakeCall)).toEqual([
      'garage',
      'compatibility',
      'diagnostic',
      'market',
      'off_topic',
    ]);
    expect(models.garage?.calls).toHaveLength(0);
    expect(toolNames(model.calls[0])).toEqual(['get_garage', 'list_parts', 'web_search', 'compatibility_result']);
    expect(webSearch.queries).toEqual([{ query: 'Santa Cruz Hightower fork specifications' }]);

    // The web query is shown; the answer tool is not a tool call. Declining reruns the gate.
    expect(timelineLines(events)).toEqual([
      'agent_start orchestrator',
      'agent_end orchestrator completed',
      'agent_start compatibility',
      'tool_start compatibility/get_garage',
      'tool_end compatibility/get_garage completed 1',
      'tool_start compatibility/web_search {"query":"Santa Cruz Hightower fork specifications"}',
      'tool_end compatibility/web_search completed 1',
      'agent_end compatibility completed',
      `pause search_bazaars ${FORK_RESULT.parts[0].part}`,
      `pause search_bazaars ${FORK_RESULT.parts[0].part}`,
      'pause_answer decline',
    ]);
    expect(endEvents(events)).toEqual([
      { type: 'interrupt', thread_id: expect.any(String) as string, value: expect.any(Object) as object },
      { type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) },
    ]);

    const [orchestrator, compatibility] = runsWritten();
    expect(orchestrator.data.agent).toBe('orchestrator');
    expect(compatibility.data).toEqual(
      expect.objectContaining({
        agent: 'compatibility',
        model: 'gpt-6-luna',
        status: 'completed',
        parent_run_id: 100,
        input_tokens: 30,
        output_tokens: 15,
      }),
    );
    expect(compatibility.data.chat_tool_calls.create.map((call) => (call as { tool_name: string }).tool_name)).toEqual([
      'get_garage',
      'web_search',
    ]);
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);

    // The pause is saved when the run stops at it, and the owner's answer with the finished turn.
    expect(updated()).toContainEqual({
      where: { id: 2 },
      data: { pause_kind: 'search_bazaars', pause_part: FORK_RESULT.parts[0].part },
    });
    expect(updated().at(-1)?.data).toEqual(
      expect.objectContaining({
        pause_kind: 'search_bazaars',
        pause_part: FORK_RESULT.parts[0].part,
        pause_answer: 'decline',
      }),
    );
  });

  it('makes the compatibility agent fill in its result when the rounds run out', async () => {
    const model = stubCompatibility((call) =>
      call.toolChoice === 'compatibility_result'
        ? callsTool('compatibility_result', 'last', FORK_RESULT)
        : callsTool('web_search', `call-${String(call.messages.length)}`, { query: 'Hightower fork' }),
    );

    await service.ask(OWNER_ID, { question: 'Jaká vidlice mi sedí?' }, emit);
    await declineSearch();

    expect(model.calls).toHaveLength(11);
    expect(JSON.stringify(model.calls[10].messages)).toContain('no tools left');
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ content: FORK_RESULT.answer }) });
    expect(runsWritten()[1].data.status).toBe('stopped');
  });

  it('fails the turn when the compatibility agent never fills in its result', async () => {
    stubCompatibility([saysText('Sedí ti Pike.')]);

    await service.ask(OWNER_ID, { question: 'Jaká vidlice mi sedí?' }, emit);

    expect(endEvents(events)).toEqual([{ type: 'error', reason: 'failed' }]);
    expect(timelineLines(events).at(-1)).toBe('agent_end compatibility failed');
    expect(updated().at(-1)?.data).toEqual({ status: 'failed' });
  });

  it('routes a symptom to the diagnostic agent, which ends the run when nothing needs buying', async () => {
    const model = stubDiagnostic([
      callsTool('get_garage', 'call-1'),
      callsTool('list_tracked_actions', 'call-2'),
      callsTool('diagnostic_result', 'call-3', LOOSE_THRU_AXLE),
    ]);

    await service.ask(OWNER_ID, { question: 'Při brzdění mi cvaká přední kolo.' }, emit);

    expect(toolNames(models.orchestrator?.calls[0] as FakeCall)).toEqual([
      'garage',
      'compatibility',
      'diagnostic',
      'market',
      'off_topic',
    ]);
    // Bike data, wear, the Manuals and the web - and nothing that reads rides (ADR 0047).
    expect(toolNames(model.calls[0])).toEqual([
      'get_garage',
      'list_parts',
      'list_services',
      'list_tracked_actions',
      'search_manuals',
      'web_search',
      'diagnostic_result',
    ]);
    expect(models.compatibility?.calls).toHaveLength(0);
    expect(timelineLines(events)).toEqual([
      'agent_start orchestrator',
      'agent_end orchestrator completed',
      'agent_start diagnostic',
      'tool_start diagnostic/get_garage',
      'tool_end diagnostic/get_garage completed 1',
      'tool_start diagnostic/list_tracked_actions',
      'tool_end diagnostic/list_tracked_actions completed 0',
      'agent_end diagnostic completed',
    ]);
    expect(endEvents(events)).toEqual([
      { type: 'done', message: expect.objectContaining({ content: LOOSE_THRU_AXLE.answer }) },
    ]);

    const [orchestrator, diagnostic] = runsWritten();
    expect(runsWritten()).toHaveLength(2);
    expect(orchestrator.data.agent).toBe('orchestrator');
    expect(diagnostic.data).toEqual(
      expect.objectContaining({ agent: 'diagnostic', model: 'gpt-6.1-terra', status: 'completed', parent_run_id: 100 }),
    );
  });

  it('ends the run with a follow-up question when the symptom is ambiguous', async () => {
    // A part named alongside the question is not a diagnosis yet, so nothing goes on.
    stubDiagnostic([callsTool('diagnostic_result', 'call-1', { ...FOLLOW_UP, part: 'chain' })]);

    await service.ask(OWNER_ID, { question: 'Něco mi cvaká.' }, emit);

    expect(models.compatibility?.calls).toHaveLength(0);
    expect(endEvents(events)).toEqual([
      { type: 'done', message: expect.objectContaining({ content: FOLLOW_UP.answer }) },
    ]);
  });

  it('hands a needed part on to the compatibility agent and answers with both', async () => {
    stubDiagnostic([callsTool('diagnostic_result', 'call-1', WORN_CHAIN)]);
    models.compatibility = new FakeChatModel([callsTool('compatibility_result', 'call-2', CHAIN_RESULT)]);

    await service.ask(OWNER_ID, { question: 'Přeskakuje mi řetěz.' }, emit);
    await declineSearch();

    // The compatibility agent is told what the diagnosis found, without the owner asking again.
    const compatibilityPrompt = JSON.stringify(models.compatibility.calls[0].messages);
    expect(compatibilityPrompt).toContain(WORN_CHAIN.likely_cause);
    expect(compatibilityPrompt).toContain(WORN_CHAIN.part);

    expect(events.at(-1)).toEqual({
      type: 'done',
      message: expect.objectContaining({ content: `${WORN_CHAIN.answer}\n\n${CHAIN_RESULT.answer}` }),
    });
    expect(runsWritten().map((run) => [run.data.agent, run.data.parent_run_id])).toEqual([
      ['orchestrator', null],
      ['diagnostic', 100],
      ['compatibility', 100],
    ]);
    expect(billing.countAiQuestion).toHaveBeenCalledTimes(1);
  });

  it('refuses to resume a run that is not paused for this user', async () => {
    stub([garageSays('Never asked.')]);
    mockPrisma.chat_messages.findFirst.mockResolvedValue(null);

    await service.resume(OWNER_ID, 'no-such-thread', 'search', emit);

    expect(events).toEqual([{ type: 'error', reason: 'failed' }]);
    expect(models.garage?.calls).toHaveLength(0);
  });

  it('prices an answer per agent and model at read time', async () => {
    mockPrisma.agent_runs.findMany.mockResolvedValue([
      { agent: 'orchestrator', model: 'gpt-6-luna', input_tokens: 1_000_000, cached_tokens: 0, output_tokens: 0 },
      {
        agent: 'garage',
        model: 'gpt-6-luna',
        input_tokens: 1_000_000,
        cached_tokens: 1_000_000,
        output_tokens: 1_000_000,
      },
    ]);

    const cost = await service.getAnswerCost(OWNER_ID, 2);

    expect(mockPrisma.agent_runs.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { message_id: 2, chat_messages: { user_id: OWNER_ID } } }),
    );
    // Luna: $0.10 input, $0.01 cached, $0.50 output per 1M; 21 CZK to the dollar.
    expect(cost.agents.map((row) => [row.agent, row.cost_czk])).toEqual([
      ['orchestrator', expect.closeTo(2.1) as number],
      ['garage', expect.closeTo(10.71) as number],
    ]);
    expect(cost.cost_czk).toBeCloseTo(12.81);
    expect(cost.input_tokens).toBe(2_000_000);
  });

  // ---------- The saved run timeline ----------
  // One saved run as the trace query selects it.
  function savedRun(id: number, agent: string, rest: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id,
      agent,
      parent_run_id: null,
      source: null,
      status: 'completed',
      stop_reason: null,
      model: 'gpt-6-luna',
      duration_ms: 1000,
      input_tokens: 0,
      cached_tokens: 0,
      output_tokens: 0,
      chat_tool_calls: [],
      ...rest,
    };
  }

  // One saved tool call as the trace query selects it.
  function savedCall(id: number, tool_name: string, rest: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id,
      tool_name,
      arguments: {},
      row_count: 1,
      truncated: false,
      duration_ms: 50,
      status: 'completed',
      error: null,
      ...rest,
    };
  }

  // The answer with its runs, as the trace reads it, and whether the reader is an admin.
  function savedAnswer(runs: Record<string, unknown>[], rest: Record<string, unknown> = {}, admin = false): void {
    mockPrisma.users.findUnique.mockResolvedValue({ is_admin: admin });
    mockPrisma.chat_messages.findFirst.mockResolvedValue({
      intent: 'tvoje kola',
      pause_kind: null,
      pause_part: null,
      pause_answer: null,
      agent_runs: runs,
      ...rest,
    });
  }

  it("reads a garage answer's saved timeline for its owner: no router, whitelisted arguments only", async () => {
    savedAnswer([
      savedRun(100, 'orchestrator', { input_tokens: 10, output_tokens: 5 }),
      savedRun(101, 'garage', {
        parent_run_id: 100,
        chat_tool_calls: [
          savedCall(1, 'get_garage'),
          savedCall(2, 'list_parts', { arguments: { bike_id: BIKE_ID, cursor: 'abc' }, row_count: 12 }),
        ],
      }),
    ]);

    const trace = await service.getAnswerTrace(OWNER_ID, 2);

    expect(mockPrisma.chat_messages.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 2, user_id: OWNER_ID, role: 'assistant' } }),
    );
    expect(trace).toEqual({
      message_id: 2,
      intent: 'tvoje kola',
      pause: null,
      agents: [
        {
          run_id: '101',
          parent_id: null,
          agent: 'garage',
          source: null,
          status: 'completed',
          reason: null,
          duration_ms: 1000,
          tools: [
            {
              call_id: '1',
              tool: 'get_garage',
              args: {},
              status: 'completed',
              row_count: 1,
              truncated: false,
              duration_ms: 50,
            },
            {
              call_id: '2',
              tool: 'list_parts',
              args: { bike_id: BIKE_ID },
              status: 'completed',
              row_count: 12,
              truncated: false,
              duration_ms: 50,
            },
          ],
        },
      ],
    });
  });

  it('nests the Search Workers under the Shopper, a stopped worker and a failed source included', async () => {
    savedAnswer([
      savedRun(100, 'orchestrator'),
      savedRun(101, 'compatibility', { parent_run_id: 100 }),
      savedRun(102, 'shopper', { parent_run_id: 100 }),
      savedRun(103, 'search_worker', {
        parent_run_id: 102,
        source: 'bazos.cz',
        status: 'stopped',
        stop_reason: 'timeout',
        chat_tool_calls: [savedCall(5, 'search', { arguments: { query: 'Pike 29' }, row_count: 8 })],
      }),
      savedRun(104, 'search_worker', { parent_run_id: 102, source: 'sbazar.cz', status: 'failed' }),
    ]);

    const trace = await service.getAnswerTrace(OWNER_ID, 2);

    expect(
      trace.agents.map((run) => [run.run_id, run.parent_id, run.agent, run.source, run.status, run.reason]),
    ).toEqual([
      ['101', null, 'compatibility', null, 'completed', null],
      ['102', null, 'shopper', null, 'completed', null],
      ['103', '102', 'search_worker', 'bazos.cz', 'stopped', 'timeout'],
      ['104', '102', 'search_worker', 'sbazar.cz', 'failed', null],
    ]);
    expect(trace.agents[2].tools[0].args).toEqual({ query: 'Pike 29' });
  });

  it('reads the pause with the answer the owner gave, or a pause still waiting', async () => {
    savedAnswer([savedRun(100, 'orchestrator'), savedRun(101, 'compatibility', { parent_run_id: 100 })], {
      pause_kind: 'search_bazaars',
      pause_part: 'RockShox Pike 29',
      pause_answer: 'search',
    });
    expect((await service.getAnswerTrace(OWNER_ID, 2)).pause).toEqual({
      kind: 'search_bazaars',
      part: 'RockShox Pike 29',
      answer: 'search',
    });

    savedAnswer([savedRun(101, 'compatibility')], { pause_kind: 'pro_offer', pause_part: 'RockShox Pike 29' });
    expect((await service.getAnswerTrace(OWNER_ID, 2)).pause).toEqual({
      kind: 'pro_offer',
      part: 'RockShox Pike 29',
      answer: null,
    });
  });

  it('shows its owner a failed tool call without the error', async () => {
    savedAnswer([
      savedRun(101, 'garage', {
        chat_tool_calls: [
          savedCall(1, 'get_garage', { status: 'failed', row_count: 0, error: 'the database is down' }),
        ],
      }),
    ]);

    const [tool] = (await service.getAnswerTrace(OWNER_ID, 2)).agents[0].tools;

    expect(tool.status).toBe('failed');
    expect(tool).not.toHaveProperty('error');
    expect(tool).not.toHaveProperty('raw_args');
  });

  it('gives an admin the router, the model, raw arguments, the error and the total cost', async () => {
    savedAnswer(
      [
        savedRun(100, 'orchestrator', { input_tokens: 1_000_000 }),
        savedRun(101, 'garage', {
          parent_run_id: 100,
          input_tokens: 1_000_000,
          output_tokens: 1_000_000,
          chat_tool_calls: [
            savedCall(1, 'list_parts', {
              arguments: { bike_id: BIKE_ID, cursor: 'abc' },
              status: 'failed',
              error: 'the database is down',
            }),
          ],
        }),
      ],
      {},
      true,
    );

    const trace = await service.getAnswerTrace(OWNER_ID, 2);

    expect(trace.agents.map((run) => [run.agent, run.parent_id, run.model])).toEqual([
      ['orchestrator', null, 'gpt-6-luna'],
      ['garage', '100', 'gpt-6-luna'],
    ]);
    expect(trace.agents[1].tools[0]).toEqual(
      expect.objectContaining({
        args: { bike_id: BIKE_ID },
        raw_args: { bike_id: BIKE_ID, cursor: 'abc' },
        error: 'the database is down',
      }),
    );
    // Luna: $0.10 input, $0.50 output per 1M; 21 CZK to the dollar.
    expect(trace.total).toEqual({
      input_tokens: 2_000_000,
      cached_tokens: 0,
      output_tokens: 1_000_000,
      cost_czk: expect.closeTo(14.7) as number,
    });
  });

  it("refuses the trace of another user's answer", async () => {
    mockPrisma.users.findUnique.mockResolvedValue({ is_admin: true });
    mockPrisma.chat_messages.findFirst.mockResolvedValue(null);

    await expect(service.getAnswerTrace(OWNER_ID, 99)).rejects.toThrow('No agent runs for this answer');
  });

  it('refuses the trace of an answer with no runs', async () => {
    savedAnswer([]);

    await expect(service.getAnswerTrace(OWNER_ID, 2)).rejects.toThrow('No agent runs for this answer');
  });

  it('reads one conversation of the logged-in user, oldest first', async () => {
    mockPrisma.chat_messages.findMany.mockResolvedValue([
      {
        id: 1,
        role: 'user',
        content: 'Jaká mám kola?',
        bike_id: BIKE_ID,
        status: 'done',
        thread_id: null,
        created_at: CREATED_AT,
      },
      {
        id: 2,
        role: 'assistant',
        content: 'One.',
        bike_id: BIKE_ID,
        status: 'done',
        thread_id: null,
        created_at: CREATED_AT,
      },
    ]);

    const thread = await service.getConversation(OWNER_ID, CONVERSATION_ID);

    expect(mockPrisma.chat_messages.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user_id: OWNER_ID, conversation_id: CONVERSATION_ID } }),
    );
    expect(thread.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(thread[0].created_at).toBe(CREATED_AT.toISOString());
  });

  it('saves the cards with the wear numbers read from the database, and reads them back after a reload', async () => {
    mockServiceTracking.getGarageTrackedActions.mockResolvedValue([WORN_CHAIN_READING]);
    stub([
      callsTool('list_tracked_actions', 'call-1'),
      fillsAnswer('garage_result', {
        answer: 'Řetěz je za intervalem. Chceš vědět víc?',
        cards: [
          // The model's own made-up id is dropped; the owner's reading is filled in.
          {
            type: 'wear',
            tracked_actions: [
              { component_mounted_id: 31, event_action_id: 5 },
              { component_mounted_id: 1, event_action_id: 1 },
            ],
          },
          { type: 'choices', options: ['Ano', 'Ne'] },
        ],
      }),
    ]);

    await service.ask(OWNER_ID, { question: 'Jak je na tom řetěz?' }, emit);

    const cards = [
      {
        type: 'wear',
        items: [expect.objectContaining({ bike: 'Santa Cruz Hightower', percentage: 132, current: 1320 })],
      },
      { type: 'choices', options: ['Ano', 'Ne'] },
    ];
    expect(updated().at(-1)?.data.cards).toEqual(cards);
    expect(events.at(-1)).toEqual({ type: 'done', message: expect.objectContaining({ cards }) });

    // After a reload the cards come from the saved row, as they were.
    const saved = updated().at(-1)?.data.cards;
    mockPrisma.chat_messages.findMany.mockResolvedValue([
      {
        id: 2,
        role: 'assistant',
        content: 'Řetěz.',
        bike_id: null,
        status: 'done',
        thread_id: null,
        cards: saved,
        created_at: CREATED_AT,
      },
    ]);
    const [answer] = await service.getConversation(OWNER_ID, CONVERSATION_ID);
    expect(answer.cards).toEqual(saved);
  });

  it('deletes every conversation of the logged-in user and nobody else, and says how much it reached', async () => {
    mockPrisma.chat_messages.findMany.mockResolvedValue([]);
    mockPrisma.chat_messages.deleteMany.mockResolvedValue({ count: 4 });

    const count = await service.deleteConversations(OWNER_ID);

    expect(mockPrisma.chat_messages.deleteMany).toHaveBeenCalledWith({ where: { user_id: OWNER_ID } });
    expect(mockPrisma.chat_conversations.deleteMany).toHaveBeenCalledWith({ where: { user_id: OWNER_ID } });
    expect(count).toBe(4);
  });

  it("reads another owner's conversation as none at all", async () => {
    mockPrisma.chat_conversations.findFirst.mockResolvedValue(null);

    await expect(service.getConversation(OWNER_ID, 99)).rejects.toThrow('Conversation not found');
    expect(mockPrisma.chat_conversations.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 99, user_id: OWNER_ID } }),
    );
    expect(mockPrisma.chat_messages.findMany).not.toHaveBeenCalled();
  });

  it('reads the history from the asked conversation only', async () => {
    mockPrisma.chat_messages.findMany.mockResolvedValue(storedTurn(1, 10));
    const model = stub([garageSays('One bike.')]);

    await service.ask(OWNER_ID, { question: 'A druhé kolo?', conversation_id: CONVERSATION_ID }, emit);

    expect(mockPrisma.chat_messages.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { conversation_id: CONVERSATION_ID } }),
    );
    expect(JSON.stringify(model.calls[0].messages)).toContain('question-1');
    // Saved into that conversation, which moves to the top of the list.
    expect(created().map((write) => (write.data as { conversation_id?: number }).conversation_id)).toEqual([
      CONVERSATION_ID,
      CONVERSATION_ID,
    ]);
    expect(mockPrisma.chat_conversations.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CONVERSATION_ID } }),
    );
  });

  it('starts a new conversation with no history at all', async () => {
    mockPrisma.chat_messages.findMany.mockResolvedValue(storedTurn(1, 10));
    const model = stub([garageSays('One bike.')]);

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(mockPrisma.chat_conversations.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { user_id: OWNER_ID } }),
    );
    expect(model.calls[0].messages.map((message) => message.type)).toEqual(['system', 'human']);
    expect(JSON.stringify(model.calls[0].messages)).not.toContain('question-1');
  });

  it("titles a new conversation from the router's first route, in the same call as the intent", async () => {
    stub([garageSays('One bike.')]);
    models.orchestrator = new FakeChatModel(() =>
      callsTool('garage', 'route-1', { intent: 'tvoje kola', title: ' Moje kola ' }),
    );

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    // The router was asked for a title.
    expect(JSON.stringify(models.orchestrator.calls[0].tools)).toContain('title');
    expect(mockPrisma.chat_conversations.updateMany).toHaveBeenCalledWith({
      where: { id: CONVERSATION_ID, title: null },
      data: { title: 'Moje kola' },
    });
    expect(events).toContainEqual({ type: 'conversation', conversation_id: CONVERSATION_ID, title: 'Moje kola' });
  });

  it('does not title a conversation on a later question', async () => {
    stub([garageSays('One bike.')]);
    models.orchestrator = new FakeChatModel(() =>
      callsTool('garage', 'route-1', { intent: 'tvoje kola', title: 'Jiný název' }),
    );

    await service.ask(OWNER_ID, { question: 'A druhé?', conversation_id: CONVERSATION_ID }, emit);

    expect(JSON.stringify(models.orchestrator.calls[0].tools)).not.toContain('title');
    expect(mockPrisma.chat_conversations.updateMany).not.toHaveBeenCalled();
    // The conversation is named with the title it already has.
    expect(events[0]).toEqual({
      type: 'conversation',
      conversation_id: CONVERSATION_ID,
      title: 'Kazeta pro Hightower',
    });
  });

  it('keeps a title the owner set before the router named the conversation', async () => {
    stub([garageSays('One bike.')]);
    models.orchestrator = new FakeChatModel(() => callsTool('garage', 'route-1', { intent: 'kola', title: 'Kola' }));
    // The owner renamed it while the run was starting: no row without a title is left.
    mockPrisma.chat_conversations.updateMany.mockResolvedValue({ count: 0 });

    await service.ask(OWNER_ID, { question: 'Jaká mám kola?' }, emit);

    expect(events.filter((event) => event.type === 'conversation')).toEqual([
      { type: 'conversation', conversation_id: CONVERSATION_ID, title: null },
    ]);
  });

  it("renames only the owner's conversation, trimmed", async () => {
    mockPrisma.chat_conversations.update.mockResolvedValue({
      id: CONVERSATION_ID,
      title: 'Vidlice',
      updated_at: CREATED_AT,
    });

    const renamed = await service.renameConversation(OWNER_ID, CONVERSATION_ID, '  Vidlice ');

    expect(mockPrisma.chat_conversations.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CONVERSATION_ID }, data: { title: 'Vidlice' } }),
    );
    expect(renamed).toEqual({ id: CONVERSATION_ID, title: 'Vidlice', updated_at: CREATED_AT.toISOString() });

    mockPrisma.chat_conversations.findFirst.mockResolvedValue(null);
    await expect(service.renameConversation(OWNER_ID, 99, 'Cizí')).rejects.toThrow('Conversation not found');
  });
});
