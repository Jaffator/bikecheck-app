// What the agent evals on LangSmith share: the app with the web replayed, datasets kept in step
// with the items in code, one experiment run, and the routing check. Each eval script brings its items.
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { LoggerModule } from 'nestjs-pino';
import { Client, type Example } from 'langsmith';
import { evaluate, type EvaluationResult } from 'langsmith/evaluation';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { AiCoreModule } from '../../src/ai-core/ai-core.module';
import { AGENT_MODELS } from '../../src/ai-core/ai.config';
import type { ToolCallRecord } from '../../src/ai-core/agent-run';
import { ModelFactory } from '../../src/ai-core/model-factory';
import { WEB_SEARCH } from '../../src/ai-core/web-search';
import { RecordedWebSearch } from '../../src/ai-core/recorded-web-search.mock';
import { AiChatService } from '../../src/ai-chat/ai-chat.service';
import { ChatRunRegistry } from '../../src/ai-chat/chat-run.registry';
import type { ToolTrace } from '../../src/ai-chat/tools/langchain-tool';
import { NotificationModule } from '../../src/notification/notification.module';
import type { ChatStreamEvent, ShopperAnswer, ShopperPause } from '../../src/ai-chat/ai-chat.types';
import type { CalledAgent } from '../../src/ai-chat/orchestrator/chat.graph';
import type { TurnContext } from '../../src/ai-chat/orchestrator/chat.state';
import { BillingModule } from '../../src/billing/billing.module';
import { ServiceTrackingModule } from '../../src/service-tracking/service-tracking.module';
import { ServiceTrackingService } from '../../src/service-tracking/service-tracking.service';
import { EVAL_CURRENCY, EVAL_LANGUAGE, bike, type BikeKey } from './fixture';
import type { Needle } from './questions';
import { evalPrisma, seedEvalGarage, type SeededGarage } from './seed_eval';
import { RECORDED_SEARCHES } from './recorded_searches';
import { LISTING_PAGES, LISTING_SEARCHES } from './recorded_listings';

// Three runs of each item, so one bad draw does not read as a break; two of three is a pass.
const REPETITIONS = 3;
const RUNS_TO_PASS = 2;

export const evalWebSearch = new RecordedWebSearch([...RECORDED_SEARCHES, ...LISTING_SEARCHES], LISTING_PAGES);

// AiChatService with the web replayed: the module's own WEB_SEARCH shadows the one AiCoreModule exports.
@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: { level: 'silent' } }),
    BullModule.forRoot({ connection: { host: process.env.REDIS_HOST ?? 'localhost', port: 6379 } }),
    PrismaModule,
    ServiceTrackingModule,
    BillingModule,
    NotificationModule,
    AiCoreModule,
  ],
  providers: [AiChatService, ChatRunRegistry, { provide: WEB_SEARCH, useValue: evalWebSearch }],
})
class ChatEvalModule {}

export interface AppContext {
  chat: AiChatService;
  prisma: PrismaService;
  models: ModelFactory;
  tracking: ServiceTrackingService;
  garage: SeededGarage;
  close: () => Promise<void>;
}

// One dataset item as LangSmith keeps it.
export interface DatasetItem {
  id: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
}

export interface RoutingItem {
  id: string;
  question: string;
  bike?: BikeKey;
  agent: CalledAgent;
}

// ---------- The seeded eval garage and the app around it ----------
export async function startEval(): Promise<AppContext> {
  const seedPrisma = evalPrisma();
  let garage: SeededGarage;
  try {
    garage = await seedEvalGarage(seedPrisma);
  } finally {
    await seedPrisma.$disconnect();
  }

  const app = await NestFactory.createApplicationContext(ChatEvalModule, { logger: false });

  return {
    chat: app.get(AiChatService),
    prisma: app.get(PrismaService),
    models: app.get(ModelFactory),
    tracking: app.get(ServiceTrackingService),
    garage,
    close: async () => await app.close(),
  };
}

// The turn's context as the chat builds it, with the given bike picked in the header.
export function evalTurnContext(app: AppContext, bikeKey: BikeKey): TurnContext {
  const picked = bike(bikeKey);

  return {
    userId: app.garage.userId,
    today: new Date().toISOString().slice(0, 10),
    userLanguage: EVAL_LANGUAGE,
    currency: EVAL_CURRENCY,
    selectedBike: `${picked.brand} ${picked.model}`,
    stravaConnected: true,
  };
}

// A tool-call collector for an agent built by hand, and the tool names it saw. No timeline here.
export function toolCalls(): { trace: ToolTrace; names: () => string[] } {
  const calls: ToolCallRecord[] = [];

  return {
    trace: {
      runId: 'eval',
      emit: () => undefined,
      onCall: (record) => {
        calls.push(record);
      },
    },
    names: () => calls.map((call) => call.tool_name),
  };
}

// Numbers and words folded down the way the chat eval does: no diacritics, lower case, no spaces inside numbers.
function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d)[\s](?=\d)/g, '$1');
}

export function found(text: string, needle: Needle): boolean {
  const forms = typeof needle === 'string' ? [needle] : needle;
  return forms.some((form) => normalise(text).includes(normalise(form)));
}

// The reasons an answer fails its must / mustNot needles.
export function checkNeedles(text: string, must: Needle[] = [], mustNot: Needle[] = []): string[] {
  return [
    ...must.filter((needle) => !found(text, needle)).map((needle) => `answer lacks ${String(needle)}`),
    ...mustNot.filter((needle) => found(text, needle)).map((needle) => `answer has ${String(needle)}`),
  ];
}

// ---------- A dataset kept in step with the items in code ----------
// Created once, then examples added, updated and removed so the code stays the source of truth.
export async function syncDataset(client: Client, name: string, items: DatasetItem[]): Promise<Example[]> {
  if (!(await client.hasDataset({ datasetName: name }))) await client.createDataset(name);

  const existing = new Map<string, Example>();
  for await (const example of client.listExamples({ datasetName: name })) {
    existing.set(String(example.metadata?.item_id), example);
  }

  const toCreate = items.filter((item) => !existing.has(item.id));
  const toUpdate = items.filter((item) => existing.has(item.id));
  const stale = [...existing.entries()].filter(([id]) => !items.some((item) => item.id === id));

  if (toCreate.length > 0) {
    await client.createExamples(
      toCreate.map((item) => ({
        dataset_name: name,
        inputs: item.inputs,
        reference_outputs: item.outputs,
        metadata: { item_id: item.id },
      })),
    );
  }
  if (toUpdate.length > 0) {
    await client.updateExamples(
      toUpdate.map((item) => ({
        id: existing.get(item.id)?.id ?? '',
        inputs: item.inputs,
        outputs: item.outputs,
        metadata: { item_id: item.id },
      })),
    );
  }
  if (stale.length > 0) await client.deleteExamples(stale.map(([, example]) => example.id));

  const examples: Example[] = [];
  for await (const example of client.listExamples({ datasetName: name })) examples.push(example);

  return examples;
}

// ---------- One experiment ----------
// Runs it on LangSmith and prints a pass per item, two of three runs being a pass.
export async function experiment<Output>(options: {
  name: string;
  prefix: string;
  items: DatasetItem[];
  run: (id: string) => Promise<Output>;
  check: (id: string, output: Output) => string[];
}): Promise<boolean> {
  const examples = await syncDataset(new Client(), options.name, options.items);
  const wanted = new Set(options.items.map((item) => item.id));
  const passes = new Map<string, boolean[]>();

  const results = await evaluate(
    async (inputs: Record<string, unknown>): Promise<Output> => await options.run(String(inputs.item_id)),
    {
      data: examples.filter((example) => wanted.has(String(example.metadata?.item_id))),
      evaluators: [
        ({ inputs, outputs }): EvaluationResult => {
          const id = String(inputs.item_id);
          const reasons = options.check(id, outputs as Output);
          passes.set(id, [...(passes.get(id) ?? []), reasons.length === 0]);

          return { key: 'checks', score: reasons.length === 0 ? 1 : 0, comment: reasons.join('; ') || undefined };
        },
      ],
      numRepetitions: REPETITIONS,
      // One eval user and one thread: the items must not run side by side.
      maxConcurrency: 1,
      experimentPrefix: options.prefix,
      metadata: { models: AGENT_MODELS },
    },
  );
  console.log(`Experiment: ${results.experimentName}`);

  let allPassed = true;
  for (const item of options.items) {
    const runs = passes.get(item.id) ?? [];
    const ok = runs.filter(Boolean).length >= RUNS_TO_PASS;
    allPassed &&= ok;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${item.id} (${String(runs.filter(Boolean).length)}/${String(runs.length)})`);
  }

  return allPassed;
}

// ---------- One question through the whole chat ----------
// The agents that ran under the orchestrator, in order, read from agent_runs, and the stored answer.
// A pause before the Shopper is answered with `pauseAnswer`: declined unless an eval searches.
export async function askChat(
  app: AppContext,
  question: string,
  { bikeKey, pauseAnswer = 'decline' }: { bikeKey?: BikeKey; pauseAnswer?: ShopperAnswer } = {},
): Promise<{ agents: string[]; answer: string; paused: ShopperPause['kind'] | null }> {
  await app.chat.deleteConversations(app.garage.userId);

  const saved: { answer?: { id: number; content: string }; pause?: { thread: string; kind: ShopperPause['kind'] } } =
    {};
  const emit = (event: ChatStreamEvent): void => {
    if (event.type === 'done') saved.answer = event.message;
    if (event.type === 'interrupt') saved.pause = { thread: event.thread_id, kind: event.value.kind };
  };
  const bikeId = bikeKey === undefined ? undefined : app.garage.bikeIds.get(bikeKey);
  await app.chat.ask(app.garage.userId, { question, bike_id: bikeId }, emit);
  if (saved.pause !== undefined) await app.chat.resume(app.garage.userId, saved.pause.thread, pauseAnswer, emit);

  const { answer } = saved;
  const paused = saved.pause?.kind ?? null;
  if (answer === undefined) return { agents: ['failed'], answer: '', paused };

  const runs = await app.prisma.agent_runs.findMany({
    where: { message_id: answer.id, parent_run_id: { not: null } },
    orderBy: { id: 'asc' },
    select: { agent: true },
  });

  return { agents: runs.map((run) => run.agent), answer: answer.content, paused };
}

// ---------- Routing: which agent took the question ----------
export async function routingExperiment(app: AppContext, name: string, items: RoutingItem[]): Promise<boolean> {
  return await experiment({
    name,
    prefix: `routing-${AGENT_MODELS.orchestrator}`,
    items: items.map((item) => ({
      id: item.id,
      inputs: { item_id: item.id, ...item },
      outputs: { agent: item.agent },
    })),
    run: async (id) => {
      const item = byId(items, id);
      // The first agent is the one the orchestrator picked; a chained one follows it.
      return { agent: (await askChat(app, item.question, { bikeKey: item.bike })).agents[0] ?? 'none' };
    },
    check: (id, output: { agent: string }) => {
      const expected = byId(items, id).agent;
      return output.agent === expected ? [] : [`went to ${output.agent}, expected ${expected}`];
    },
  });
}

// Which experiments to run and which items, from `-- <part> <ids...>`.
export function cliSelection(parts: string[]): {
  parts: string[];
  pick: <Item extends { id: string }>(items: Item[]) => Item[];
} {
  const [first, ...rest] = process.argv.slice(2);
  const named = first !== undefined && parts.includes(first);
  const ids = named ? rest : process.argv.slice(2);

  return {
    parts: named ? [first] : parts,
    pick: (items) => (ids.length === 0 ? items : items.filter((item) => ids.includes(item.id))),
  };
}

export function byId<Item extends { id: string }>(items: Item[], id: string): Item {
  const item = items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`No eval item ${id}`);

  return item;
}
