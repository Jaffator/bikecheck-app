import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Command, type BaseCheckpointSaver } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { CHECKPOINTER } from '../ai-core/checkpointer';
import { ModelFactory } from '../ai-core/model-factory';
import { WEB_SEARCH, type WebSearch } from '../ai-core/web-search';
import { costCzk, type ToolCallRecord } from '../ai-core/agent-run';
import { AskChatDto } from './dto/ask-chat.dto';
import { ResponseChatMessageDto } from './dto/response-chat-message.dto';
import { ResponseAnswerCostDto, type AgentCostDto } from './dto/response-answer-cost.dto';
import type { ChatErrorReason, EmitChatEvent, ShopperAnswer, ShopperPause } from './ai-chat.types';
import { buildChatGraph, type ChatGraphDeps } from './orchestrator/chat.graph';
import type { ChatStateValues, SavedTurn, TurnContext } from './orchestrator/chat.state';
import { langChainTool } from './tools/langchain-tool';
import { garageTools } from './tools/garage.tools';
import { partsTools } from './tools/parts.tools';
import { reportsTools } from './tools/reports.tools';
import { servicesTools } from './tools/services.tools';
import { setupTools } from './tools/setup.tools';
import { trackedActionTools } from './tools/tracked-actions.tools';
import { webSearchTools } from './tools/web-search.tools';

const DEFAULT_LANGUAGE = 'cs';
const DEFAULT_CURRENCY = 'CZK';

// What one user may spend on answers, over a rolling window rather than reset at midnight - so
// the user is told a time rather than "tomorrow". The real cap lives in the environment.
const DEFAULT_DAILY_TOKEN_BUDGET = 200_000;
const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

// How much of the thread the model is told about. The cap is in tokens, not in messages: two
// long turns cost what ten short ones do, and it is the cost that is being held down.
const HISTORY_TOKEN_BUDGET = 4_000;

// Three characters to a token, which under-reads English and roughly fits Czech. No tokenizer
// is pulled in for this: the estimate leans high, because overshooting the budget costs money.
const CHARS_PER_TOKEN = 3;

// What the role framing of one message costs on top of its text.
const MESSAGE_TOKEN_OVERHEAD = 4;

// How many messages are read at all. Not the cap - the cap is the token budget above, which
// runs out first; this only keeps a years-long thread from being loaded whole to be thrown away.
const HISTORY_READ_MESSAGES = 200;

// The bike the picker bound, resolved against the garage.
type SelectedBike = { id: number; bike_brand: string; bike_model: string | null };

// What a turn starts the graph with; a resumed turn starts it with a Command instead.
type ChatGraphInput = Pick<ChatStateValues, 'messages' | 'context' | 'question' | 'bike_id'>;

interface GraphRun {
  threadId: string;
  input: ChatGraphInput | Command;
}

const MESSAGE_SELECT = {
  id: true,
  role: true,
  content: true,
  bike_id: true,
  created_at: true,
} satisfies Prisma.chat_messagesSelect;

type ChatMessage = Prisma.chat_messagesGetPayload<{ select: typeof MESSAGE_SELECT }>;

// All a past turn is worth replaying: what was said. Never the tool calls that found it out.
const HISTORY_SELECT = { role: true, content: true } satisfies Prisma.chat_messagesSelect;

type HistoryRow = Prisma.chat_messagesGetPayload<{ select: typeof HISTORY_SELECT }>;

// One past turn as the model is told it: a question and the answer it got, priced together,
// because the two are kept or dropped as one.
interface HistoryTurn {
  messages: BaseMessage[];
  tokens: number;
}

// The chat: one thread per user, read-only over their own data. The thread, the budget and the
// trace live here; who answers is the orchestrator graph's, the queries are the tool sets'.
@Injectable()
export class AiChatService {
  constructor(
    @InjectPinoLogger(AiChatService.name) private readonly logger: PinoLogger,
    private readonly prisma: PrismaService,
    private readonly serviceTracking: ServiceTrackingService,
    private readonly billing: BillingService,
    private readonly models: ModelFactory,
    @Inject(CHECKPOINTER) private readonly checkpointer: BaseCheckpointSaver,
    @Inject(WEB_SEARCH) private readonly webSearch: WebSearch,
  ) {}

  // The whole thread of the logged-in user, oldest first. There is no thread in the path
  // because there is only ever one.
  async getThread(userId: number): Promise<ResponseChatMessageDto[]> {
    const messages = await this.prisma.chat_messages.findMany({
      where: { user_id: userId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      select: MESSAGE_SELECT,
    });

    return messages.map(toMessageDto);
  }

  // The whole thread of the logged-in user, gone for good - hard, not soft, because "delete my
  // chat" has to mean deleted. What the model did goes with it, cascaded from the messages.
  async deleteThread(userId: number): Promise<number> {
    const { count } = await this.prisma.chat_messages.deleteMany({ where: { user_id: userId } });

    return count;
  }

  // Checked before the line opens, so the refusal is a plain 403.
  async refuseOverMonthlyLimit(userId: number): Promise<void> {
    await this.billing.refuseOverAiLimit(userId);
  }

  // One question, answered while the caller holds the line. Progress is handed to `emit` and never
  // awaited, so a dropped connection takes nothing with it - the turn is finished and saved.
  async ask(userId: number, dto: AskChatDto, emit: EmitChatEvent): Promise<void> {
    const question = dto.question.trim();
    if (await this.refusedOverBudget(userId, emit)) return;

    const [user, selectedBike, history] = await Promise.all([
      this.prisma.users.findUnique({
        where: { id: userId },
        select: { language: true, currency: true, strava_athlete_id: true },
      }),
      this.selectedBike(userId, dto.bike_id),
      this.history(userId),
    ]);

    const context: TurnContext = {
      userId,
      today: new Date().toISOString().slice(0, 10),
      userLanguage: user?.language ?? DEFAULT_LANGUAGE,
      currency: user?.currency ?? DEFAULT_CURRENCY,
      selectedBike: selectedBike === null ? null : bikeName(selectedBike),
      // A connected account with no bike paired is a real state, and the garage alone reads it
      // as no Strava at all - so the account is said here rather than guessed from the bikes.
      stravaConnected: user?.strava_athlete_id != null,
    };

    // The question goes in after the history, which is what keeps it from ever being cut: the
    // budget is spent on past turns only.
    const input: ChatGraphInput = {
      messages: [...history, new HumanMessage(question)],
      context,
      question,
      bike_id: selectedBike?.id ?? null,
    };

    await this.runGraph(userId, { threadId: randomUUID(), input }, emit);
  }

  // The owner's answer to a paused run ("search bazaars?"), continuing it where it stopped.
  // Only the user whose turn it is may resume it; the whole turn is saved and counted once, at its end.
  async resume(userId: number, threadId: string, answer: ShopperAnswer, emit: EmitChatEvent): Promise<void> {
    const saved = await this.checkpointer.getTuple({ configurable: { thread_id: threadId } });
    const context = saved?.checkpoint.channel_values.context as TurnContext | undefined;
    if (context?.userId !== userId) {
      emit({ type: 'error', reason: 'failed' });
      return;
    }
    if (await this.refusedOverBudget(userId, emit)) return;

    await this.runGraph(userId, { threadId, input: new Command({ resume: answer }) }, emit);
  }

  // Admins only (the controller guards it): what one answer cost, per agent and model, priced
  // now from the config rather than stored as money.
  async getAnswerCost(userId: number, messageId: number): Promise<ResponseAnswerCostDto> {
    const runs = await this.prisma.agent_runs.findMany({
      where: { message_id: messageId, chat_messages: { user_id: userId } },
      orderBy: { id: 'asc' },
      select: { agent: true, model: true, input_tokens: true, cached_tokens: true, output_tokens: true },
    });
    if (runs.length === 0) throw new NotFoundException('No agent runs for this answer');

    const byAgent = new Map<string, AgentCostDto>();
    for (const run of runs) {
      const key = `${run.agent}|${run.model}`;
      const row = byAgent.get(key) ?? {
        agent: run.agent,
        model: run.model,
        input_tokens: 0,
        cached_tokens: 0,
        output_tokens: 0,
        cost_czk: 0,
      };
      row.input_tokens += run.input_tokens;
      row.cached_tokens += run.cached_tokens;
      row.output_tokens += run.output_tokens;
      byAgent.set(key, row);
    }

    const agents = [...byAgent.values()].map((row) => ({ ...row, cost_czk: costCzk(row.model, row) }));
    const priced = agents.every((row) => row.cost_czk !== null);

    return {
      message_id: messageId,
      input_tokens: agents.reduce((sum, row) => sum + row.input_tokens, 0),
      cached_tokens: agents.reduce((sum, row) => sum + row.cached_tokens, 0),
      output_tokens: agents.reduce((sum, row) => sum + row.output_tokens, 0),
      // A model missing from the price table makes the total unknown rather than too low.
      cost_czk: priced ? agents.reduce((sum, row) => sum + (row.cost_czk ?? 0), 0) : null,
      agents,
    };
  }

  // ---------- One run of the chat graph, started or resumed ----------
  // A finished run is saved as a whole turn; a paused one stays in the checkpointer until resumed.
  private async runGraph(userId: number, run: GraphRun, emit: EmitChatEvent): Promise<void> {
    const graph = buildChatGraph({
      models: this.models,
      tools: await this.agentTools(userId),
      emit,
      checkpointer: this.checkpointer,
      isPro: async () => await this.billing.isPro(userId),
      webSearch: this.webSearch,
      saveTurn: async (state) => await this.saveTurn(userId, state),
    });
    const config = { configurable: { thread_id: run.threadId } };

    let saved: ResponseChatMessageDto;
    try {
      await graph.invoke(run.input, config);

      const snapshot = await graph.getState(config);
      const pause = snapshot.tasks.flatMap((task) => task.interrupts)[0];
      if (pause !== undefined) {
        emit({ type: 'interrupt', thread_id: run.threadId, value: pause.value as ShopperPause });
        return;
      }

      saved = (await this.saveTurn(userId, snapshot.values as ChatStateValues)).message;
    } catch (error) {
      // Half a turn is no turn: nothing is written, so the question goes back to the input
      // instead of sitting in the thread without an answer. A turn saved at its pause stays.
      const reason: ChatErrorReason = isTimeout(error) ? 'timeout' : 'failed';
      this.logger.warn({ custom: true, reason }, `ai-chat turn failed: ${message(error)}`);
      // A failed resume keeps its paused state, so the owner can answer again.
      if (!(run.input instanceof Command)) await this.checkpointer.deleteThread(run.threadId);
      emit({ type: 'error', reason });
      return;
    }

    // Only paused runs are worth keeping in the checkpointer.
    await this.checkpointer.deleteThread(run.threadId);
    emit({ type: 'done', message: saved });
  }

  // Each agent's tools for this user as LangChain tools, each call logged as metadata only -
  // nothing of the conversation, and nothing the tool returned.
  private async agentTools(userId: number): Promise<ChatGraphDeps['tools']> {
    const lockedBikeIds = await this.billing.lockedBikeIds(userId);
    const garage = garageTools(this.prisma, userId, lockedBikeIds);
    const parts = partsTools(this.prisma, userId, lockedBikeIds);
    const services = servicesTools(this.prisma, userId, lockedBikeIds);
    const setup = setupTools(this.prisma, userId, lockedBikeIds);
    const reports = reportsTools(this.prisma, userId);
    const tracked = trackedActionTools(this.serviceTracking, this.prisma, userId);
    const web = webSearchTools(this.webSearch);

    return (agent, onCall) => {
      const logged = (record: ToolCallRecord): void => {
        const { tool_name: tool, row_count, truncated, duration_ms } = record;
        this.logger.info({ custom: true, tool, row_count, truncated, duration_ms }, 'ai-chat tool call');
        onCall(record);
      };

      // The bike's build is what a part has to fit; the web knows the specs the garage does not.
      if (agent === 'compatibility') {
        return [
          langChainTool('get_garage', garage.get_garage, logged),
          langChainTool('list_parts', parts.list_parts, logged),
          langChainTool('web_search', web.web_search, logged),
        ];
      }

      // A symptom is read against the build, its wear and its history; the web knows the usual causes.
      if (agent === 'diagnostic') {
        return [
          langChainTool('get_garage', garage.get_garage, logged),
          langChainTool('list_parts', parts.list_parts, logged),
          langChainTool('list_services', services.list_services, logged),
          langChainTool('list_tracked_actions', tracked.list_tracked_actions, logged),
          langChainTool('web_search', web.web_search, logged),
        ];
      }

      return [
        langChainTool('get_garage', garage.get_garage, logged),
        langChainTool('list_parts', parts.list_parts, logged),
        langChainTool('list_services', services.list_services, logged),
        langChainTool('get_setup', setup.get_setup, logged),
        langChainTool('list_reports', reports.list_reports, logged),
        langChainTool('list_tracked_actions', tracked.list_tracked_actions, logged),
      ];
    };
  }

  // The tail of the thread as the model is told it, oldest first. Read newest first because
  // that is the end the budget is spent from, then turned back into reading order.
  private async history(userId: number): Promise<BaseMessage[]> {
    const rows = await this.prisma.chat_messages.findMany({
      where: { user_id: userId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: HISTORY_READ_MESSAGES,
      select: HISTORY_SELECT,
    });

    return trimmedHistory(rows.reverse());
  }

  // Over the cap the model is not called at all, so the refusal costs nothing but one sum.
  private async refusedOverBudget(userId: number, emit: EmitChatEvent): Promise<boolean> {
    const freesUpAt = await this.overBudgetUntil(userId);
    if (freesUpAt === null) return false;

    this.logger.warn({ custom: true, reason: 'budget' }, 'ai-chat turn refused: the daily budget is spent');
    emit({ type: 'error', reason: 'budget', retry_at: freesUpAt.toISOString() });
    return true;
  }

  // Whether this user is over the cap, and when the window frees up. Checked before the turn, so
  // the overshoot is at most a single expensive answer.
  private async overBudgetUntil(userId: number): Promise<Date | null> {
    const since = new Date(Date.now() - BUDGET_WINDOW_MS);
    const window = await this.prisma.chat_messages.aggregate({
      where: { user_id: userId, created_at: { gte: since }, total_tokens: { not: null } },
      _sum: { total_tokens: true },
      _min: { created_at: true },
    });

    if ((window._sum.total_tokens ?? 0) < dailyTokenBudget()) return null;

    // The oldest answer in the window is the one that frees room, and its moment plus the
    // window is the time the user is given.
    const oldest = window._min.created_at ?? since;

    return new Date(oldest.getTime() + BUDGET_WINDOW_MS);
  }

  // The picker's choice, resolved against the garage: an id that matches no bike of this
  // user's reads as no selection, which is all bikes.
  private async selectedBike(userId: number, bikeId: number | undefined): Promise<SelectedBike | null> {
    if (bikeId === undefined) return null;

    return await this.prisma.bikes.findFirst({
      where: { ...(await this.billing.countedBikesWhere(userId)), id: bikeId },
      select: { id: true, bike_brand: true, bike_model: true },
    });
  }

  // ---------- The turn written, whole or nothing ----------
  // Both messages, one AI question counted however many agents ran, and an agent_runs row per agent
  // with its tool calls. A turn saved at its pause is finished here: the answer message takes the
  // rest of the answer and the runs after the pause are added, without counting again.
  private async saveTurn(userId: number, state: ChatStateValues): Promise<SavedTurn> {
    const totalTokens = state.runs.reduce((sum, run) => sum + run.input_tokens + run.output_tokens, 0);
    const { saved } = state;

    return await this.prisma.$transaction(async (tx) => {
      let answer: ChatMessage;
      if (saved === undefined) {
        await tx.chat_messages.create({
          data: { user_id: userId, role: 'user', content: state.question, bike_id: state.bike_id },
        });
        await this.billing.countAiQuestion(tx, userId);

        answer = await tx.chat_messages.create({
          data: {
            user_id: userId,
            role: 'assistant',
            content: state.answer,
            bike_id: state.bike_id,
            total_tokens: totalTokens,
          },
          select: MESSAGE_SELECT,
        });
      } else {
        answer = await tx.chat_messages.update({
          where: { id: saved.message.id },
          data: { content: state.answer, total_tokens: totalTokens },
          select: MESSAGE_SELECT,
        });
      }

      // Callers run before the agents they call, so a parent's id is always known by its child.
      const runIds = new Map<string, number>(Object.entries(saved?.run_ids ?? {}));
      for (const { key, parentKey, calls, ...run } of state.runs) {
        if (runIds.has(key)) continue;

        const row = await tx.agent_runs.create({
          data: {
            ...run,
            message_id: answer.id,
            parent_run_id: parentKey === null ? null : (runIds.get(parentKey) ?? null),
            chat_tool_calls: { create: calls.map((call) => ({ ...call, message_id: answer.id })) },
          },
          select: { id: true },
        });
        runIds.set(key, row.id);
      }

      return { message: toMessageDto(answer), run_ids: Object.fromEntries(runIds) };
    });
  }
}

// The cap, read on every turn so it can be raised without a new build. The same number for
// everyone, and anything but a positive number reads as the default.
function dailyTokenBudget(): number {
  const configured = Number(process.env.AI_CHAT_DAILY_TOKEN_BUDGET);

  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_DAILY_TOKEN_BUDGET;
}

// A bike is named by what it is, not by what its owner calls it: `bikename` never reaches the
// model, here or in a tool.
function bikeName(bike: SelectedBike): string {
  return [bike.bike_brand, bike.bike_model].filter((part) => part !== null && part !== '').join(' ');
}

// The thread cut to the budget, oldest first. Cut at whole turns, so a question is never replayed
// without its answer; what a tool returned is not here at all, the model reads it again.
function trimmedHistory(rows: HistoryRow[]): BaseMessage[] {
  const kept: HistoryTurn[] = [];
  let spent = 0;

  // Newest turn first, so what runs out of budget is the oldest turn rather than the freshest.
  for (const turn of wholeTurns(rows).reverse()) {
    if (spent + turn.tokens > HISTORY_TOKEN_BUDGET) break;

    spent += turn.tokens;
    kept.unshift(turn);
  }

  return kept.flatMap((turn) => turn.messages);
}

// The thread paired into turns. A row that pairs with nothing is skipped - a failed turn
// writes neither message, so this only guards against a thread no turn should have left.
function wholeTurns(rows: HistoryRow[]): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  let index = 0;

  while (index < rows.length - 1) {
    const question = rows[index];
    const answer = rows[index + 1];

    if (question.role !== 'user' || answer.role !== 'assistant') {
      index += 1;
      continue;
    }

    turns.push({
      messages: [new HumanMessage(question.content), new AIMessage(answer.content)],
      tokens: estimateTokens(question.content) + estimateTokens(answer.content),
    });
    index += 2;
  }

  return turns;
}

// What one message costs the prompt, near enough to spend a budget against.
function estimateTokens(text: string): number {
  return MESSAGE_TOKEN_OVERHEAD + Math.ceil(text.length / CHARS_PER_TOKEN);
}

function toMessageDto(message: ChatMessage): ResponseChatMessageDto {
  return {
    id: message.id,
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content: message.content,
    bike_id: message.bike_id,
    created_at: message.created_at.toISOString(),
  };
}

// The agent answers from what it read when its own minute runs out; this is the last word's
// minute running out too.
function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
