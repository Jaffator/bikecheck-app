// The compatibility eval on LangSmith `evaluate`, over the seeded eval garage with the web
// replayed from recorded_searches.ts (no Tavily credits). Two experiments:
//   routing - the whole chat is asked; which agent took the question is read from agent_runs
//   agent   - the compatibility agent alone, through its common entry, on its configured model
//
//   npm run chat:eval:compat               both
//   npm run chat:eval:compat -- agent C1   one part, only these items
//
// Terra or Luna: switch AGENT_MODELS.compatibility in ai.config.ts and compare the two
// `compatibility-<model>` experiments in LangSmith. Needs OPENAI_API_KEY and LANGSMITH_API_KEY.
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { LoggerModule } from 'nestjs-pino';
import { HumanMessage } from '@langchain/core/messages';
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
import type { ChatStreamEvent } from '../../src/ai-chat/ai-chat.types';
import {
  compatibilityAgent,
  type CompatibilityResult,
} from '../../src/ai-chat/agents/compatibility/compatibility.agent';
import { langChainTool } from '../../src/ai-chat/tools/langchain-tool';
import { garageTools } from '../../src/ai-chat/tools/garage.tools';
import { partsTools } from '../../src/ai-chat/tools/parts.tools';
import { webSearchTools } from '../../src/ai-chat/tools/web-search.tools';
import { BillingModule } from '../../src/billing/billing.module';
import { ServiceTrackingModule } from '../../src/service-tracking/service-tracking.module';
import { EVAL_CURRENCY, EVAL_LANGUAGE, bike } from './fixture';
import type { Needle } from './questions';
import { evalPrisma, seedEvalGarage, type SeededGarage } from './seed_eval';
import { RECORDED_SEARCHES } from './recorded_searches';
import { COMPATIBILITY_ITEMS, ROUTING_ITEMS, type CompatibilityItem, type RoutingItem } from './compatibility_items';

// Three runs of each item, so one bad draw does not read as a break; two of three is a pass.
const REPETITIONS = 3;
const RUNS_TO_PASS = 2;

const webSearch = new RecordedWebSearch(RECORDED_SEARCHES);

// AiChatService with the web replayed: the module's own WEB_SEARCH shadows the one AiCoreModule exports.
@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: { level: 'silent' } }),
    BullModule.forRoot({ connection: { host: process.env.REDIS_HOST ?? 'localhost', port: 6379 } }),
    PrismaModule,
    ServiceTrackingModule,
    BillingModule,
    AiCoreModule,
  ],
  providers: [AiChatService, { provide: WEB_SEARCH, useValue: webSearch }],
})
class CompatibilityEvalModule {}

// One dataset item as LangSmith keeps it.
interface DatasetItem {
  id: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
}

interface AgentOutput {
  result: CompatibilityResult | null;
  tools: string[];
}

// Numbers and words folded down the way the chat eval does: no diacritics, lower case, no spaces inside numbers.
function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d)[\s](?=\d)/g, '$1');
}

function found(text: string, needle: Needle): boolean {
  const forms = typeof needle === 'string' ? [needle] : needle;
  return forms.some((form) => normalise(text).includes(normalise(form)));
}

// ---------- A dataset kept in step with the items in code ----------
// Created once, then examples added, updated and removed so the code stays the source of truth.
async function syncDataset(client: Client, name: string, items: DatasetItem[]): Promise<Example[]> {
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

// ---------- Routing: which agent took the question ----------
async function runRouting(app: AppContext, garage: SeededGarage, item: RoutingItem): Promise<{ agent: string }> {
  await app.chat.deleteThread(garage.userId);

  let messageId: number | null = null;
  const emit = (event: ChatStreamEvent): void => {
    if (event.type === 'done') messageId = event.message.id;
  };
  const bikeId = item.bike === undefined ? undefined : garage.bikeIds.get(item.bike);
  await app.chat.ask(garage.userId, { question: item.question, bike_id: bikeId }, emit);
  if (messageId === null) return { agent: 'failed' };

  const called = await app.prisma.agent_runs.findFirst({
    where: { message_id: messageId, parent_run_id: { not: null } },
    select: { agent: true },
  });

  return { agent: called?.agent ?? 'none' };
}

// ---------- The compatibility agent on its own ----------
async function runAgent(app: AppContext, garage: SeededGarage, item: CompatibilityItem): Promise<AgentOutput> {
  const calls: ToolCallRecord[] = [];
  const onCall = (record: ToolCallRecord): void => {
    calls.push(record);
  };
  const ridden = bike(item.bike);

  const agent = compatibilityAgent({
    model: app.models.model('compatibility'),
    tools: [
      langChainTool('get_garage', garageTools(app.prisma, garage.userId).get_garage, onCall),
      langChainTool('list_parts', partsTools(app.prisma, garage.userId).list_parts, onCall),
      langChainTool('web_search', webSearchTools(webSearch).web_search, onCall),
    ],
    emit: () => undefined,
  });

  try {
    const { result } = await agent.invoke({
      context: {
        userId: garage.userId,
        today: new Date().toISOString().slice(0, 10),
        userLanguage: EVAL_LANGUAGE,
        currency: EVAL_CURRENCY,
        selectedBike: `${ridden.brand} ${ridden.model}`,
        stravaConnected: true,
      },
      messages: [new HumanMessage(item.question)],
    });

    return { result, tools: calls.map((call) => call.tool_name) };
  } catch {
    return { result: null, tools: calls.map((call) => call.tool_name) };
  }
}

function checkAgent(item: CompatibilityItem, output: AgentOutput): string[] {
  const { check } = item;
  const { result } = output;
  if (result === null) return ['no result'];

  const reasons: string[] = [];
  const standards = result.standards_checked.join(' | ');

  for (const needle of check.must ?? [])
    if (!found(result.answer, needle)) reasons.push(`answer lacks ${String(needle)}`);
  for (const needle of check.mustNot ?? [])
    if (found(result.answer, needle)) reasons.push(`answer has ${String(needle)}`);
  for (const needle of check.standards ?? [])
    if (!found(standards, needle)) reasons.push(`not checked ${String(needle)}`);
  for (const tool of check.tools ?? []) if (!output.tools.includes(tool)) reasons.push(`did not call ${tool}`);

  if (check.minParts !== undefined && result.parts.length < check.minParts) {
    reasons.push(`${String(result.parts.length)} parts, wanted ${String(check.minParts)}+`);
  }
  if (check.noneFit === true && result.parts.some((part) => part.confidence === 'fits')) {
    reasons.push('a part is marked fits');
  }

  return reasons;
}

interface AppContext {
  chat: AiChatService;
  prisma: PrismaService;
  models: ModelFactory;
}

// Runs one experiment and prints a pass per item, two of three runs being a pass.
async function experiment<Output>(options: {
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

async function main(): Promise<void> {
  const [part, ...ids] = process.argv.slice(2);
  const parts = part === 'routing' || part === 'agent' ? [part] : ['routing', 'agent'];
  const wantedIds = part === 'routing' || part === 'agent' ? ids : process.argv.slice(2);
  const pick = <Item extends { id: string }>(items: Item[]): Item[] =>
    wantedIds.length === 0 ? items : items.filter((item) => wantedIds.includes(item.id));

  const seedPrisma = evalPrisma();
  let garage: SeededGarage;
  try {
    garage = await seedEvalGarage(seedPrisma);
  } finally {
    await seedPrisma.$disconnect();
  }

  const app = await NestFactory.createApplicationContext(CompatibilityEvalModule, { logger: false });
  const context: AppContext = {
    chat: app.get(AiChatService),
    prisma: app.get(PrismaService),
    models: app.get(ModelFactory),
  };

  let passed = true;
  try {
    if (parts.includes('routing')) {
      const items = pick(ROUTING_ITEMS);
      passed &&= await experiment({
        name: 'bikecheck-routing',
        prefix: `routing-${AGENT_MODELS.orchestrator}`,
        items: items.map((item) => ({
          id: item.id,
          inputs: { item_id: item.id, ...item },
          outputs: { agent: item.agent },
        })),
        run: async (id) => await runRouting(context, garage, byId(ROUTING_ITEMS, id)),
        check: (id, output: { agent: string }) => {
          const expected = byId(ROUTING_ITEMS, id).agent;
          return output.agent === expected ? [] : [`went to ${output.agent}, expected ${expected}`];
        },
      });
    }

    if (parts.includes('agent')) {
      const items = pick(COMPATIBILITY_ITEMS);
      passed &&= await experiment({
        name: 'bikecheck-compatibility',
        prefix: `compatibility-${AGENT_MODELS.compatibility}`,
        items: items.map((item) => ({
          id: item.id,
          inputs: { item_id: item.id, question: item.question, bike: item.bike },
          outputs: { check: item.check },
        })),
        run: async (id) => await runAgent(context, garage, byId(COMPATIBILITY_ITEMS, id)),
        check: (id, output: AgentOutput) => checkAgent(byId(COMPATIBILITY_ITEMS, id), output),
      });
    }
  } finally {
    await app.close();
  }

  process.exitCode = passed ? 0 : 1;
}

function byId<Item extends { id: string }>(items: Item[], id: string): Item {
  const item = items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`No eval item ${id}`);

  return item;
}

void main();
