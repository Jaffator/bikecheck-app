import { ConflictException, Inject, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Command, type BaseCheckpointSaver } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { NotificationService } from '../notification/notification.service';
import { ServiceTrackingService } from '../service-tracking/service-tracking.service';
import { CHECKPOINTER } from '../ai-core/checkpointer';
import { ModelFactory } from '../ai-core/model-factory';
import { WEB_SEARCH, type WebSearch } from '../ai-core/web-search';
import { MANUAL_SEARCH, type ManualSearch } from '../ai-core/manual-search';
import { costCzk, type ToolCallRecord } from '../ai-core/agent-run';
import { traceCallbacks } from '../ai-core/tracing';
import type { StopReason } from '../ai-core/agent-loop';
import { AskChatDto } from './dto/ask-chat.dto';
import {
  ResponseChatMessageDto,
  type ChatCardDto,
  type ChatListingDto,
  type ChatMessageStatus,
  type ChatPauseDto,
} from './dto/response-chat-message.dto';
import {
  ResponseAnswerTraceDto,
  type AgentTraceDto,
  type ToolTraceDto,
  type TraceTotalDto,
} from './dto/response-answer-trace.dto';
import { ResponseAnswerCostDto, type AgentCostDto } from './dto/response-answer-cost.dto';
import { ResponseChatConversationDto } from './dto/response-chat-conversation.dto';
import type {
  AgentEndStatus,
  ChatErrorReason,
  ChatStreamEvent,
  EmitChatEvent,
  ShopperAnswer,
  ShopperPause,
} from './ai-chat.types';
import { ChatRunRegistry } from './chat-run.registry';
import { filledCards } from './answer-cards';
import { buildChatGraph, searchedItem, type ChatGraphDeps } from './orchestrator/chat.graph';
import type { ChatStateValues, SavedTurn, TurnContext } from './orchestrator/chat.state';
import { langChainTool, shownArgs, type ToolTrace } from './tools/langchain-tool';
import { garageTools } from './tools/garage.tools';
import { partsTools } from './tools/parts.tools';
import { reportsTools } from './tools/reports.tools';
import { servicesTools } from './tools/services.tools';
import { setupTools } from './tools/setup.tools';
import { trackedActionTools } from './tools/tracked-actions.tools';
import { manualsTools } from './tools/manuals.tools';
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
type ChatGraphInput = Pick<ChatStateValues, 'messages' | 'context' | 'question' | 'bike_id' | 'answer_id'>;

interface GraphRun {
  threadId: string;
  answerId: number;
  input: ChatGraphInput | Command;
  // Only on a new conversation's first question: the router's title for it.
  nameConversation?: (title: string) => Promise<void>;
}

const CONVERSATION_SELECT = { id: true, title: true, updated_at: true } satisfies Prisma.chat_conversationsSelect;

// A conversation of the owner's, as a run names it.
type OwnedConversation = { id: number; title: string | null };

const MESSAGE_SELECT = {
  id: true,
  conversation_id: true,
  role: true,
  content: true,
  bike_id: true,
  status: true,
  thread_id: true,
  listings: true,
  cards: true,
  created_at: true,
} satisfies Prisma.chat_messagesSelect;

type ChatMessage = Prisma.chat_messagesGetPayload<{ select: typeof MESSAGE_SELECT }>;

// All a past turn is worth replaying: what was said. Never the tool calls that found it out.
const HISTORY_SELECT = { role: true, content: true, status: true } satisfies Prisma.chat_messagesSelect;

// Answers worth replaying: a failed or still running one has nothing said yet.
const ANSWERED: string[] = ['done', 'paused'] satisfies ChatMessageStatus[];

type HistoryRow = Prisma.chat_messagesGetPayload<{ select: typeof HISTORY_SELECT }>;

// What the saved run timeline reads: the answer's intent and pause, its runs and their tool calls, in order.
const TRACE_SELECT = {
  intent: true,
  pause_kind: true,
  pause_part: true,
  pause_answer: true,
  agent_runs: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      parent_run_id: true,
      agent: true,
      source: true,
      status: true,
      stop_reason: true,
      model: true,
      duration_ms: true,
      input_tokens: true,
      cached_tokens: true,
      output_tokens: true,
      chat_tool_calls: {
        orderBy: { id: 'asc' },
        select: {
          id: true,
          tool_name: true,
          arguments: true,
          row_count: true,
          truncated: true,
          duration_ms: true,
          status: true,
          error: true,
        },
      },
    },
  },
} satisfies Prisma.chat_messagesSelect;

type TracedRun = Prisma.chat_messagesGetPayload<{ select: typeof TRACE_SELECT }>['agent_runs'][number];

// One past turn as the model is told it: a question and the answer it got, priced together,
// because the two are kept or dropped as one.
interface HistoryTurn {
  messages: BaseMessage[];
  tokens: number;
}

// The chat: conversations per user, read-only over their own data. The conversations, the
// budget and the trace live here; who answers is the orchestrator graph's, the queries are the tool sets'.
@Injectable()
export class AiChatService implements OnModuleInit {
  constructor(
    @InjectPinoLogger(AiChatService.name) private readonly logger: PinoLogger,
    private readonly prisma: PrismaService,
    private readonly serviceTracking: ServiceTrackingService,
    private readonly billing: BillingService,
    private readonly notifications: NotificationService,
    private readonly models: ModelFactory,
    private readonly runs: ChatRunRegistry,
    @Inject(CHECKPOINTER) private readonly checkpointer: BaseCheckpointSaver,
    @Inject(WEB_SEARCH) private readonly webSearch: WebSearch,
    @Inject(MANUAL_SEARCH) private readonly manualSearch: ManualSearch,
  ) {}

  // A run still `running` at boot died with the last server. A resumed one has its answer and
  // checkpoint from the pause, so it goes back to paused.
  async onModuleInit(): Promise<void> {
    await this.prisma.chat_messages.updateMany({
      where: { status: 'running', content: '' },
      data: { status: 'failed' },
    });
    await this.prisma.chat_messages.updateMany({ where: { status: 'running' }, data: { status: 'paused' } });
  }

  // ---------- The owner's conversations, newest question first ----------
  async listConversations(userId: number): Promise<ResponseChatConversationDto[]> {
    const conversations = await this.prisma.chat_conversations.findMany({
      where: { user_id: userId },
      orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
      select: CONVERSATION_SELECT,
    });

    return conversations.map((row) => ({ ...row, updated_at: row.updated_at.toISOString() }));
  }

  // ---------- One conversation's messages, oldest first ----------
  // A paused answer carries its pause, read from the checkpointer.
  async getConversation(userId: number, conversationId: number): Promise<ResponseChatMessageDto[]> {
    await this.ownedConversation(userId, conversationId);
    const messages = await this.prisma.chat_messages.findMany({
      where: { user_id: userId, conversation_id: conversationId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      select: MESSAGE_SELECT,
    });

    return await Promise.all(
      messages.map(async (message) => ({ ...toMessageDto(message), ...(await this.pauseOf(userId, message)) })),
    );
  }

  // ---------- The owner's own title, which the router never overwrites ----------
  async renameConversation(
    userId: number,
    conversationId: number,
    title: string,
  ): Promise<ResponseChatConversationDto> {
    await this.ownedConversation(userId, conversationId);
    const renamed = await this.prisma.chat_conversations.update({
      where: { id: conversationId },
      data: { title: title.trim() },
      select: CONVERSATION_SELECT,
    });

    return { ...renamed, updated_at: renamed.updated_at.toISOString() };
  }

  // ---------- One conversation gone for good, or all of them without an id ----------
  // Hard, because "delete my chat" has to mean deleted; a live run would write into deleted rows, so 409.
  async deleteConversations(userId: number, conversationId?: number): Promise<number> {
    if (conversationId !== undefined) await this.ownedConversation(userId, conversationId);
    const running = this.runs.running(userId);
    if (running !== undefined && (conversationId === undefined || running.conversation_id === conversationId)) {
      throw new ConflictException({ message: 'RUN_IN_PROGRESS', ...running });
    }
    const where = { user_id: userId, ...(conversationId === undefined ? {} : { conversation_id: conversationId }) };

    const paused = await this.prisma.chat_messages.findMany({
      where: { ...where, status: 'paused' },
      select: { thread_id: true },
    });
    for (const { thread_id } of paused) {
      if (thread_id !== null) await this.checkpointer.deleteThread(thread_id);
    }

    return await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.chat_messages.deleteMany({ where });
      await tx.chat_conversations.deleteMany({
        where: { user_id: userId, ...(conversationId === undefined ? {} : { id: conversationId }) },
      });
      return count;
    });
  }

  // ---------- A conversation of the owner's, or 404 ----------
  // Another owner's conversation reads as none at all.
  async ownedConversation(userId: number, conversationId: number): Promise<OwnedConversation> {
    const conversation = await this.prisma.chat_conversations.findFirst({
      where: { id: conversationId, user_id: userId },
      select: { id: true, title: true },
    });
    if (conversation === null) throw new NotFoundException('Conversation not found');

    return conversation;
  }

  // Checked before the line opens, so the refusal is a plain 403.
  async refuseOverMonthlyLimit(userId: number): Promise<void> {
    await this.billing.refuseOverAiLimit(userId);
  }

  // One run per owner; checked before the line opens, so the refusal is a plain 409 that names
  // the conversation the run is in, for the client to link to.
  refuseRunInProgress(userId: number): void {
    const running = this.runs.running(userId);
    if (running !== undefined) throw new ConflictException({ message: 'RUN_IN_PROGRESS', ...running });
  }

  // A reattaching client: the timeline of the run in progress, then its further events. Ends at once with none.
  async attach(userId: number, emit: EmitChatEvent): Promise<void> {
    await this.runs.attach(userId, emit);
  }

  // One question. The run does not depend on the caller's line: `emit` is only its first listener,
  // the question and an empty answer are saved at once, and a client can reattach later.
  async ask(userId: number, dto: AskChatDto, emit: EmitChatEvent): Promise<void> {
    await this.ownedRun(userId, emit, async () => await this.askRun(userId, dto));
  }

  // The owner's answer to a paused run ("search bazaars?"), continuing it where it stopped.
  // Only the user whose turn it is may resume it; the whole turn is counted once.
  async resume(userId: number, threadId: string, answer: ShopperAnswer, emit: EmitChatEvent): Promise<void> {
    await this.ownedRun(userId, emit, async () => await this.resumeRun(userId, threadId, answer));
  }

  // ---------- A run held in the registry from start to its last event ----------
  // Synchronous up to start(), so the controller's 409 check right before it cannot be raced.
  private async ownedRun(userId: number, emit: EmitChatEvent, run: () => Promise<ChatStreamEvent>): Promise<void> {
    if (!this.runs.start(userId, emit)) {
      emit({ type: 'error', reason: 'failed' });
      return;
    }

    try {
      await this.finishRun(userId, await run());
    } catch (error) {
      this.logger.warn({ custom: true, reason: 'failed' }, `ai-chat run failed: ${message(error)}`);
      await this.finishRun(userId, { type: 'error', reason: 'failed' });
    }
  }

  // ---------- A new turn, up to its last event ----------
  private async askRun(userId: number, dto: AskChatDto): Promise<ChatStreamEvent> {
    const question = dto.question.trim();
    const refusal = await this.budgetRefusal(userId);
    if (refusal !== null) return refusal;

    // Read again rather than trusted from the controller's check: the run must not start in another's.
    const asked = dto.conversation_id === undefined ? null : await this.ownedConversation(userId, dto.conversation_id);
    if (asked !== null) this.runs.emit(userId, { type: 'conversation', conversation_id: asked.id, title: asked.title });

    const [user, selectedBike, history] = await Promise.all([
      this.prisma.users.findUnique({
        where: { id: userId },
        select: { language: true, currency: true, strava_athlete_id: true },
      }),
      this.selectedBike(userId, dto.bike_id),
      asked === null ? [] : this.history(asked.id),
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

    // A new question ends a pause in its own conversation only: a pause elsewhere stays answerable.
    if (asked !== null) {
      const ended = await this.prisma.chat_messages.updateManyAndReturn({
        where: { user_id: userId, conversation_id: asked.id, status: 'paused' },
        data: { status: 'done' },
        select: { thread_id: true },
      });
      for (const { thread_id } of ended) {
        if (thread_id !== null) await this.checkpointer.deleteThread(thread_id);
      }
    }

    // Saved before the run, so the conversation shows the question and a running answer to a
    // returning client. A new conversation is created by this question, so it is never empty.
    const threadId = randomUUID();
    const bikeId = selectedBike?.id ?? null;
    const { conversationId, answerId } = await this.prisma.$transaction(async (tx) => {
      const conversation =
        asked === null
          ? await tx.chat_conversations.create({ data: { user_id: userId }, select: { id: true } })
          : await tx.chat_conversations.update({
              where: { id: asked.id },
              data: { updated_at: new Date() },
              select: { id: true },
            });
      const turn = { user_id: userId, conversation_id: conversation.id, bike_id: bikeId };
      await tx.chat_messages.create({ data: { ...turn, role: 'user', content: question } });
      const answer = await tx.chat_messages.create({
        data: { ...turn, role: 'assistant', content: '', status: 'running', thread_id: threadId },
        select: { id: true },
      });
      return { conversationId: conversation.id, answerId: answer.id };
    });
    if (asked === null) this.runs.emit(userId, { type: 'conversation', conversation_id: conversationId, title: null });

    // The question goes in after the history, which is what keeps it from ever being cut: the
    // budget is spent on past turns only.
    const input: ChatGraphInput = {
      messages: [...history, new HumanMessage(question)],
      context,
      question,
      bike_id: bikeId,
      answer_id: answerId,
    };

    return await this.runGraph(userId, {
      threadId,
      answerId,
      input,
      nameConversation:
        asked === null ? async (title) => await this.nameConversation(userId, conversationId, title) : undefined,
    });
  }

  // ---------- The router's title for a new conversation ----------
  // Only while it has none, so a title the owner already set is kept.
  private async nameConversation(userId: number, conversationId: number, title: string): Promise<void> {
    const { count } = await this.prisma.chat_conversations.updateMany({
      where: { id: conversationId, title: null },
      data: { title },
    });
    if (count > 0) this.runs.emit(userId, { type: 'conversation', conversation_id: conversationId, title });
  }

  // ---------- A resumed turn, up to its last event ----------
  private async resumeRun(userId: number, threadId: string, answer: ShopperAnswer): Promise<ChatStreamEvent> {
    const paused = await this.prisma.chat_messages.findFirst({
      where: { user_id: userId, thread_id: threadId, status: 'paused' },
      select: { id: true, conversation_id: true, chat_conversations: { select: { title: true } } },
    });
    if (paused === null) return { type: 'error', reason: 'failed' };
    this.runs.emit(userId, {
      type: 'conversation',
      conversation_id: paused.conversation_id,
      title: paused.chat_conversations.title,
    });

    const refusal = await this.budgetRefusal(userId);
    if (refusal !== null) return refusal;

    await this.prisma.chat_messages.update({ where: { id: paused.id }, data: { status: 'running' } });
    return await this.runGraph(userId, { threadId, answerId: paused.id, input: new Command({ resume: answer }) });
  }

  // ---------- The run's last event, and a push when nobody read it ----------
  // Done or paused while the owner was away from /chat: "Odpověď je hotová", opening /chat.
  private async finishRun(userId: number, event: ChatStreamEvent): Promise<void> {
    const read = this.runs.end(userId, event);
    if (read || (event.type !== 'done' && event.type !== 'interrupt')) return;

    try {
      await this.notifications.create({ userId, type: 'ai_answer_ready' });
    } catch (error) {
      this.logger.warn({ custom: true }, `ai-chat push failed: ${message(error)}`);
    }
  }

  // ---------- The pause of a paused answer ----------
  // Pro is read now, so an owner who got Pro since the pause is offered the search.
  private async pauseOf(userId: number, answer: ChatMessage): Promise<{ pause?: ChatPauseDto }> {
    if (answer.status !== 'paused' || answer.thread_id === null) return {};

    const saved = await this.checkpointer.getTuple({ configurable: { thread_id: answer.thread_id } });
    const part = searchedItem(saved?.checkpoint.channel_values as ChatStateValues | undefined)?.part;
    if (part === undefined) return {};

    const kind = (await this.billing.isPro(userId)) ? 'search_bazaars' : 'pro_offer';
    return { pause: { thread_id: answer.thread_id, kind, part } };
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

  // ---------- The saved run timeline of one answer, for its owner ----------
  // The rows the live events drew, rebuilt from the database. Admins also get the router, the
  // models, the raw arguments, the errors and the total cost.
  async getAnswerTrace(userId: number, messageId: number): Promise<ResponseAnswerTraceDto> {
    const [reader, answer] = await Promise.all([
      this.prisma.users.findUnique({ where: { id: userId }, select: { is_admin: true } }),
      this.prisma.chat_messages.findFirst({
        where: { id: messageId, user_id: userId, role: 'assistant' },
        select: TRACE_SELECT,
      }),
    ]);
    if (answer === null || answer.agent_runs.length === 0) throw new NotFoundException('No agent runs for this answer');
    const admin = reader?.is_admin === true;

    // An owner does not see the router, so its children become roots.
    const shown = answer.agent_runs.filter((run) => admin || run.agent !== 'orchestrator');
    const shownIds = new Set(shown.map((run) => run.id));

    const agents: AgentTraceDto[] = shown.map((run) => ({
      run_id: String(run.id),
      parent_id: run.parent_run_id !== null && shownIds.has(run.parent_run_id) ? String(run.parent_run_id) : null,
      agent: run.agent,
      source: run.source,
      status: run.status as AgentEndStatus,
      reason: run.stop_reason as StopReason | null,
      duration_ms: run.duration_ms,
      ...(admin ? { model: run.model } : {}),
      tools: run.chat_tool_calls.map((call) => ({
        call_id: String(call.id),
        tool: call.tool_name,
        args: shownArgs(call.tool_name, call.arguments),
        status: call.status as ToolTraceDto['status'],
        row_count: call.row_count ?? 0,
        truncated: call.truncated,
        duration_ms: call.duration_ms,
        ...(admin ? { raw_args: call.arguments as Record<string, unknown>, error: call.error } : {}),
      })),
    }));

    const pause =
      answer.pause_kind === null || answer.pause_part === null
        ? null
        : {
            kind: answer.pause_kind as ShopperPause['kind'],
            part: answer.pause_part,
            answer: answer.pause_answer as ShopperAnswer | null,
          };

    return {
      message_id: messageId,
      intent: answer.intent,
      agents,
      pause,
      ...(admin ? { total: traceTotal(answer.agent_runs) } : {}),
    };
  }

  // ---------- One run of the chat graph, started or resumed ----------
  // A finished run fills in its answer; a paused one stays in the checkpointer until resumed.
  // Returns the run's last event rather than sending it, so the registry ends the run with it.
  private async runGraph(userId: number, run: GraphRun): Promise<ChatStreamEvent> {
    const config = { configurable: { thread_id: run.threadId } };

    let saved: ResponseChatMessageDto;
    try {
      // Inside the try, so a failure building it still marks the answer instead of leaving it running.
      const graph = buildChatGraph({
        models: this.models,
        tools: await this.agentTools(userId),
        emit: (event) => this.runs.emit(userId, event),
        checkpointer: this.checkpointer,
        isPro: async () => await this.billing.isPro(userId),
        webSearch: this.webSearch,
        saveTurn: async (state) => await this.saveTurn(userId, state, 'paused'),
        nameConversation: run.nameConversation,
      });
      // One Langfuse trace per run, grouped by thread; nothing is sent without its keys.
      await graph.invoke(run.input, {
        ...config,
        callbacks: traceCallbacks({ userId, sessionId: run.threadId }),
      });

      const snapshot = await graph.getState(config);
      const pause = snapshot.tasks.flatMap((task) => task.interrupts)[0];
      if (pause !== undefined) {
        const value = pause.value as ShopperPause;
        // Kept for the saved timeline; the owner's answer is added when the turn finishes.
        await this.prisma.chat_messages.update({
          where: { id: run.answerId },
          data: { pause_kind: value.kind, pause_part: value.part },
        });
        return { type: 'interrupt', thread_id: run.threadId, value };
      }

      saved = (await this.saveTurn(userId, snapshot.values as ChatStateValues, 'done')).message;
    } catch (error) {
      // The question stays in the thread with a failed answer, so an owner who was away sees it.
      // A failed resume keeps its paused state instead, so the owner can answer again.
      const reason: ChatErrorReason = isTimeout(error) ? 'timeout' : 'failed';
      this.logger.warn({ custom: true, reason }, `ai-chat turn failed: ${message(error)}`);
      const resumed = run.input instanceof Command;
      await this.prisma.chat_messages.update({
        where: { id: run.answerId },
        data: { status: resumed ? 'paused' : 'failed' },
      });
      if (!resumed) await this.checkpointer.deleteThread(run.threadId);
      return { type: 'error', reason };
    }

    // Only paused runs are worth keeping in the checkpointer.
    await this.checkpointer.deleteThread(run.threadId);
    return { type: 'done', message: saved };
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
    const manuals = manualsTools(this.manualSearch);

    return (agent, trace) => {
      const logged: ToolTrace = {
        ...trace,
        onCall: (record: ToolCallRecord): void => {
          const { tool_name: tool, row_count, truncated, duration_ms } = record;
          this.logger.info({ custom: true, tool, row_count, truncated, duration_ms }, 'ai-chat tool call');
          trace.onCall(record);
        },
      };

      // The bike's build is what a part has to fit; the web knows the specs the garage does not.
      if (agent === 'compatibility') {
        return [
          langChainTool('get_garage', garage.get_garage, logged),
          langChainTool('list_parts', parts.list_parts, logged),
          langChainTool('web_search', web.web_search, logged),
        ];
      }

      // A bike to look for is read from the garage; a new-price question is answered from the web.
      if (agent === 'market') {
        return [
          langChainTool('get_garage', garage.get_garage, logged),
          langChainTool('web_search', web.web_search, logged),
        ];
      }

      // A symptom is read against the build, its wear and its history; the Manuals and the web
      // know the usual causes.
      if (agent === 'diagnostic') {
        return [
          langChainTool('get_garage', garage.get_garage, logged),
          langChainTool('list_parts', parts.list_parts, logged),
          langChainTool('list_services', services.list_services, logged),
          langChainTool('list_tracked_actions', tracked.list_tracked_actions, logged),
          langChainTool('search_manuals', manuals.search_manuals, logged),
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
        // General cycling questions the user's data cannot answer.
        langChainTool('web_search', web.web_search, logged),
      ];
    };
  }

  // The tail of the asked conversation as the model is told it, oldest first. Read newest first
  // because that is the end the budget is spent from, then turned back into reading order.
  private async history(conversationId: number): Promise<BaseMessage[]> {
    const rows = await this.prisma.chat_messages.findMany({
      where: { conversation_id: conversationId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: HISTORY_READ_MESSAGES,
      select: HISTORY_SELECT,
    });

    return trimmedHistory(rows.reverse());
  }

  // Over the cap the model is not called at all and nothing is saved, so the refusal costs one sum.
  private async budgetRefusal(userId: number): Promise<ChatStreamEvent | null> {
    const freesUpAt = await this.overBudgetUntil(userId);
    if (freesUpAt === null) return null;

    this.logger.warn({ custom: true, reason: 'budget' }, 'ai-chat turn refused: the daily budget is spent');
    return { type: 'error', reason: 'budget', retry_at: freesUpAt.toISOString() };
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

  // ---------- The answer filled in, whole or nothing ----------
  // One AI question counted however many agents ran, once; runs after a pause are added to it.
  private async saveTurn(userId: number, state: ChatStateValues, status: ChatMessageStatus): Promise<SavedTurn> {
    const totalTokens = state.runs.reduce((sum, run) => sum + run.input_tokens + run.output_tokens, 0);
    const { saved } = state;
    // Read before the transaction: the wear numbers come from the database, never from the model.
    const cards = await filledCards(this.serviceTracking, userId, state.cards);

    return await this.prisma.$transaction(async (tx) => {
      if (saved === undefined) await this.billing.countAiQuestion(tx, userId);

      const answer = await tx.chat_messages.update({
        where: { id: state.answer_id },
        data: {
          content: state.answer,
          total_tokens: totalTokens,
          status,
          listings: state.listings,
          cards: cards.length === 0 ? undefined : (cards as unknown as Prisma.InputJsonValue),
          intent: state.intent,
          ...(state.pause === undefined
            ? {}
            : { pause_kind: state.pause.kind, pause_part: state.pause.part, pause_answer: state.pause.answer }),
        },
        select: MESSAGE_SELECT,
      });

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

// The thread paired into turns; a row that pairs with nothing is skipped, a failed turn dropped.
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
    // A failed answer said nothing; its question is not replayed alone.
    if (!ANSWERED.includes(answer.status)) {
      index += 2;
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

// An answer's tokens over all its runs, priced now; a model with no price makes the cost unknown.
function traceTotal(runs: TracedRun[]): TraceTotalDto {
  const total: TraceTotalDto = { input_tokens: 0, cached_tokens: 0, output_tokens: 0, cost_czk: 0 };
  for (const run of runs) {
    total.input_tokens += run.input_tokens;
    total.cached_tokens += run.cached_tokens;
    total.output_tokens += run.output_tokens;
    const cost = costCzk(run.model, run);
    total.cost_czk = total.cost_czk === null || cost === null ? null : total.cost_czk + cost;
  }

  return total;
}

function toMessageDto(message: ChatMessage): ResponseChatMessageDto {
  return {
    id: message.id,
    conversation_id: message.conversation_id,
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content: message.content,
    bike_id: message.bike_id,
    created_at: message.created_at.toISOString(),
    status: message.status as ChatMessageStatus,
    // Written by the Shopper from its validated listings, so the JSON is that shape.
    ...(Array.isArray(message.listings) ? { listings: message.listings as unknown as ChatListingDto[] } : {}),
    // Filled in by saveTurn from the card schemas, so the JSON is that shape.
    ...(Array.isArray(message.cards) ? { cards: message.cards as unknown as ChatCardDto[] } : {}),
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
