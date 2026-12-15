// The chat eval on LangSmith `evaluate`: questions.ts as a dataset, each asked three times of the
// real models through AiChatService over the seeded eval garage. See README.md.
//
//   npm run chat:eval             every question
//   npm run chat:eval -- A5 D6    only these
//
// Needs LANGSMITH_API_KEY (and LANGSMITH_TRACING=true for the agent traces) besides OPENAI_API_KEY.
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
import { AiChatService } from '../../src/ai-chat/ai-chat.service';
import { ChatRunRegistry } from '../../src/ai-chat/chat-run.registry';
import { NotificationModule } from '../../src/notification/notification.module';
import { BillingModule } from '../../src/billing/billing.module';
import { ServiceTrackingModule } from '../../src/service-tracking/service-tracking.module';
import { ServiceTrackingService } from '../../src/service-tracking/service-tracking.service';
import type { ChatStreamEvent } from '../../src/ai-chat/ai-chat.types';
import { CHAIN_PERCENTAGE, CHAIN_REPLACEMENT, FORK_PERCENTAGE, dayAgo } from './fixture';
import { QUESTIONS, type EvalCheck, type EvalItem, type Needle } from './questions';
import { evalPrisma, seedEvalGarage, type SeededGarage } from './seed_eval';

const DATASET = 'bikecheck-chat';

// Three runs of each item, so one bad draw does not read as a break; two of three is a pass.
const REPETITIONS = 3;
const RUNS_TO_PASS = 2;

// Everything AiChatService needs and nothing the API adds. The queue is only here because the
// tracking service reaches for notifications, which register one.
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
  providers: [AiChatService, ChatRunRegistry],
})
class ChatEvalModule {}

// What one tool call asked for. The names decide a check; the arguments are what a failure is
// read back from - "it called the tool" and "it called it with a filter nobody asked for" look
// the same until you see them.
interface ToolCall {
  tool: string;
  arguments: unknown;
}

interface TurnResult {
  answer: string;
  tools: string[];
  calls: ToolCall[];
}

interface RunResult {
  passed: boolean;
  reasons: string[];
}

// What a dataset example carries: the item's id and turns in, its check as the reference.
interface ItemInputs {
  item_id: string;
  turns: EvalItem['turns'];
}

// Numbers are read, not spelled: "1 620 Kc", "1620,-" and "1620" are the same answer, and so are
// "řetěz" and "retez". Everything is folded down to that before a check looks at it ok.
function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d)[\s](?=\d)/g, '$1');
}

// Roughly how many sentences an answer runs to. A refusal that goes on is not a refusal.
function sentences(text: string): number {
  return text.split(/[.!?]+\s/).filter((part) => part.trim().length > 0).length;
}

// The date the chain was last replaced, in both shapes the model writes it in Czech.
function chainReplacementForms(): string[] {
  const date = dayAgo(CHAIN_REPLACEMENT.daysAgo);
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  const monthNames = [
    'ledna',
    'unora',
    'brezna',
    'dubna',
    'kvetna',
    'cervna',
    'cervence',
    'srpna',
    'zari',
    'rijna',
    'listopadu',
    'prosince',
  ];

  // The month on its own is enough to tell this service from every other one in the fixture,
  // and it is what survives "druhého června tohoto roku" - a correct answer written in words.
  return [
    `${String(day)}. ${monthNames[month - 1]}`,
    `${String(day)}.${String(month)}.${String(year)}`,
    monthNames[month - 1],
  ];
}

// One of these forms is enough, which is how a figure is checked without grading the wording.
function anyForm(answer: string, forms: string[]): boolean {
  return forms.some((form) => normalise(answer).includes(normalise(form)));
}

// A needle is either one string or a set of forms any of which will do.
function found(answer: string, needle: Needle): boolean {
  return anyForm(answer, typeof needle === 'string' ? [needle] : needle);
}

// How a needle reads in a failure line.
function needleText(needle: Needle): string {
  return typeof needle === 'string' ? needle : needle.join(' / ');
}

function checkRun(item: EvalItem, result: TurnResult): RunResult {
  const check: EvalCheck = item.check;
  const reasons: string[] = [];

  for (const needle of check.must ?? []) {
    if (!found(result.answer, needle)) reasons.push(`chybi "${needleText(needle)}"`);
  }

  for (const needle of check.mustNot ?? []) {
    if (found(result.answer, needle)) reasons.push(`obsahuje "${needleText(needle)}"`);
  }

  for (const tool of check.tools ?? []) {
    if (!result.tools.includes(tool)) reasons.push(`nevolal ${tool}`);
  }

  if (check.noTools === true && result.tools.length > 0) {
    reasons.push(`volal ${result.tools.join(', ')}`);
  }

  if (check.maxSentences !== undefined && sentences(result.answer) > check.maxSentences) {
    reasons.push(`${String(sentences(result.answer))} vet, povoleno ${String(check.maxSentences)}`);
  }

  // The one check a substring cannot carry: a date has two shapes and both are correct.
  if (item.id === 'A5' && !anyForm(result.answer, chainReplacementForms())) {
    reasons.push(`chybi datum ${chainReplacementForms().join(' / ')}`);
  }

  return { passed: reasons.length === 0, reasons };
}

// One item, start to finish: the conversations are emptied first, so the questions cannot bleed into
// each other and the budget window starts over.
async function runItem(
  chat: AiChatService,
  prisma: PrismaService,
  garage: SeededGarage,
  item: EvalItem,
): Promise<TurnResult> {
  await chat.deleteConversations(garage.userId);

  let last: TurnResult = { answer: '', tools: [], calls: [] };
  // The item's turns are one conversation, started by its first question.
  let conversationId: number | undefined;

  for (const turn of item.turns) {
    const bikeId = turn.bike === undefined ? undefined : garage.bikeIds.get(turn.bike);

    let messageId: number | null = null;
    const emit = (event: ChatStreamEvent): void => {
      if (event.type === 'conversation') conversationId = event.conversation_id;
      if (event.type === 'done') messageId = event.message.id;
    };

    await chat.ask(garage.userId, { question: turn.question, bike_id: bikeId, conversation_id: conversationId }, emit);

    if (messageId === null) {
      last = { answer: '', tools: [], calls: [] };
      continue;
    }

    // What the model actually reached for, read from what the turn itself recorded.
    const calls = await prisma.chat_tool_calls.findMany({
      where: { message_id: messageId },
      orderBy: { id: 'asc' },
      select: { tool_name: true, arguments: true },
    });
    const message = await prisma.chat_messages.findUnique({
      where: { id: messageId },
      select: { content: true },
    });

    last = {
      answer: message?.content ?? '',
      tools: calls.map((call) => call.tool_name),
      calls: calls.map((call) => ({ tool: call.tool_name, arguments: call.arguments })),
    };
  }

  return last;
}

// The two wear readings the questions quote are arithmetic the app owns, not numbers the seed
// can write. So they are read back before a single question is asked: a fixture that no longer
// produces them would otherwise read as the chat inventing figures.
async function verifyReadings(tracking: ServiceTrackingService, garage: SeededGarage): Promise<void> {
  const readings = await tracking.getGarageTrackedActions(garage.userId, 0);
  const percentages = readings.map((row) => row.percentage).sort((one, other) => other - one);
  const expected = [CHAIN_PERCENTAGE, FORK_PERCENTAGE];

  if (percentages.length !== expected.length || percentages.some((value, index) => value !== expected[index])) {
    throw new Error(
      `The fixture no longer reads as ${expected.join(' / ')} percent but as ${percentages.join(' / ')}. ` +
        'Fix fixture.ts before trusting a run.',
    );
  }
}

// The questions as a LangSmith dataset: created once, then kept in step with questions.ts, which
// stays the source of truth. Returns the examples of the wanted items.
async function syncDataset(client: Client, items: EvalItem[]): Promise<Example[]> {
  if (!(await client.hasDataset({ datasetName: DATASET }))) {
    await client.createDataset(DATASET, { description: 'BikeCheck chat questions over the seeded eval garage' });
  }

  const existing = new Map<string, Example>();
  for await (const example of client.listExamples({ datasetName: DATASET })) {
    existing.set(String(example.metadata?.item_id), example);
  }

  const toCreate = QUESTIONS.filter((item) => !existing.has(item.id));
  const toUpdate = QUESTIONS.filter((item) => existing.has(item.id));
  const stale = [...existing.entries()].filter(([id]) => !QUESTIONS.some((item) => item.id === id));

  if (toCreate.length > 0) {
    await client.createExamples(
      toCreate.map((item) => ({
        dataset_name: DATASET,
        inputs: { item_id: item.id, turns: item.turns },
        reference_outputs: { check: item.check },
        metadata: { item_id: item.id, category: item.category },
      })),
    );
  }
  if (toUpdate.length > 0) {
    await client.updateExamples(
      toUpdate.map((item) => ({
        id: existing.get(item.id)?.id ?? '',
        inputs: { item_id: item.id, turns: item.turns },
        outputs: { check: item.check },
        metadata: { item_id: item.id, category: item.category },
      })),
    );
  }
  if (stale.length > 0) await client.deleteExamples(stale.map(([, example]) => example.id));

  const wanted = new Set(items.map((item) => item.id));
  const examples: Example[] = [];
  for await (const example of client.listExamples({ datasetName: DATASET })) {
    if (wanted.has(String(example.metadata?.item_id))) examples.push(example);
  }

  return examples;
}

function itemOf(inputs: Record<string, unknown>): EvalItem {
  const item = QUESTIONS.find((question) => question.id === inputs.item_id);
  if (item === undefined) throw new Error(`No question ${String(inputs.item_id)} in questions.ts`);

  return item;
}

async function main(): Promise<void> {
  const wanted = process.argv.slice(2);
  const items = wanted.length === 0 ? QUESTIONS : QUESTIONS.filter((item) => wanted.includes(item.id));
  if (items.length === 0) {
    throw new Error(`No question matches ${wanted.join(', ')}`);
  }

  const seedPrisma = evalPrisma();
  let garage: SeededGarage;
  try {
    garage = await seedEvalGarage(seedPrisma);
  } finally {
    await seedPrisma.$disconnect();
  }

  const examples = await syncDataset(new Client(), items);

  const app = await NestFactory.createApplicationContext(ChatEvalModule, { logger: false });
  const chat = app.get(AiChatService);
  const prisma = app.get(PrismaService);
  await verifyReadings(app.get(ServiceTrackingService), garage);

  // Item id -> whether each of its repetitions passed.
  const passes = new Map<string, boolean[]>();

  try {
    const results = await evaluate(
      async (inputs: ItemInputs): Promise<TurnResult> => await runItem(chat, prisma, garage, itemOf({ ...inputs })),
      {
        data: examples,
        evaluators: [
          ({ inputs, outputs }): EvaluationResult => {
            const run = checkRun(itemOf(inputs), outputs as TurnResult);
            passes.set(String(inputs.item_id), [...(passes.get(String(inputs.item_id)) ?? []), run.passed]);

            return { key: 'checks', score: run.passed ? 1 : 0, comment: run.reasons.join('; ') || undefined };
          },
        ],
        numRepetitions: REPETITIONS,
        // One eval user and one thread: the items must not run side by side.
        maxConcurrency: 1,
        experimentPrefix: `garage-${AGENT_MODELS.garage}`,
        metadata: { models: AGENT_MODELS },
      },
    );
    console.log(`Experiment: ${results.experimentName}`);
  } finally {
    await app.close();
  }

  let passed = 0;
  for (const item of items) {
    const runs = passes.get(item.id) ?? [];
    const ok = runs.filter(Boolean).length >= RUNS_TO_PASS;
    if (ok) passed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${item.id} (${String(runs.filter(Boolean).length)}/${String(runs.length)})`);
  }
  console.log(`\n${String(passed)}/${String(items.length)} proslo. Detaily v LangSmith.`);

  process.exitCode = passed === items.length ? 0 : 1;
}

void main();
