import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Res, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AdminGuard } from '../auth/guards/admin.guard';
import { AiChatService } from './ai-chat.service';
import { AskChatDto } from './dto/ask-chat.dto';
import { ResumeChatDto } from './dto/resume-chat.dto';
import { ResponseAnswerCostDto } from './dto/response-answer-cost.dto';
import { ResponseAnswerTraceDto } from './dto/response-answer-trace.dto';
import { ResponseChatDeletedDto } from './dto/response-chat-deleted.dto';
import { ResponseChatMessageDto } from './dto/response-chat-message.dto';
import { ResponseChatConversationDto } from './dto/response-chat-conversation.dto';
import { RenameChatConversationDto } from './dto/rename-chat-conversation.dto';
import type { ChatStreamEvent, EmitChatEvent } from './ai-chat.types';

// How often a line is sent while the loop has nothing to say. Between two tool rounds the loop
// is quiet for a long time, so without a heartbeat the client cannot tell a dead connection from
// a model still thinking - and a phone that changes network never fails the read, it hangs it.
const KEEPALIVE_MS = 10_000;

// A pass-through, plus the two things the transport owes the loop: writing a line to a
// connection that may already be gone, and keeping that line audible. What an answer is made of
// is decided in AiChatService.
@Controller('ai-chat')
export class AiChatController {
  constructor(private readonly aiChatService: AiChatService) {}

  // ---------- GET the conversations of the logged-in user, newest question first ----------
  @Get('conversations')
  @ApiResponse({ status: 200, type: ResponseChatConversationDto, isArray: true })
  async listConversations(@CurrentUser('userId') userId: string): Promise<ResponseChatConversationDto[]> {
    return await this.aiChatService.listConversations(Number(userId));
  }

  // ---------- DELETE every conversation of the logged-in user ("delete my chat") ----------
  @Delete('conversations')
  @ApiResponse({ status: 200, type: ResponseChatDeletedDto })
  async deleteAllConversations(@CurrentUser('userId') userId: string): Promise<ResponseChatDeletedDto> {
    return { count: await this.aiChatService.deleteConversations(Number(userId)) };
  }

  // ---------- GET one conversation's messages, oldest first ----------
  @Get('conversations/:id/messages')
  @ApiResponse({ status: 200, type: ResponseChatMessageDto, isArray: true })
  @ApiResponse({ status: 404, description: 'Not a conversation of the logged-in user' })
  async getConversation(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseIntPipe) conversationId: number,
  ): Promise<ResponseChatMessageDto[]> {
    return await this.aiChatService.getConversation(Number(userId), conversationId);
  }

  // ---------- PATCH the title of one conversation ----------
  @Patch('conversations/:id')
  @ApiResponse({ status: 200, type: ResponseChatConversationDto })
  @ApiResponse({ status: 404, description: 'Not a conversation of the logged-in user' })
  async renameConversation(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseIntPipe) conversationId: number,
    @Body() dto: RenameChatConversationDto,
  ): Promise<ResponseChatConversationDto> {
    return await this.aiChatService.renameConversation(Number(userId), conversationId, dto.title);
  }

  // ---------- DELETE one conversation, hard ----------
  @Delete('conversations/:id')
  @ApiResponse({ status: 200, type: ResponseChatDeletedDto })
  @ApiResponse({ status: 404, description: 'Not a conversation of the logged-in user' })
  async deleteConversation(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseIntPipe) conversationId: number,
  ): Promise<ResponseChatDeletedDto> {
    return { count: await this.aiChatService.deleteConversations(Number(userId), conversationId) };
  }

  // ---------- GET what one answer cost, admins only ----------
  // Tokens and approximate CZK per agent and model, priced now from the config.
  @Get('messages/:id/cost')
  @UseGuards(AdminGuard)
  @ApiResponse({ status: 200, type: ResponseAnswerCostDto })
  @ApiResponse({ status: 403, description: 'ADMIN_ONLY' })
  async getAnswerCost(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseIntPipe) messageId: number,
  ): Promise<ResponseAnswerCostDto> {
    return await this.aiChatService.getAnswerCost(Number(userId), messageId);
  }

  // ---------- GET the saved run timeline of one answer ----------
  // Read when the owner expands it, so the thread stays small. Admins get the detail and the cost.
  @Get('messages/:id/trace')
  @ApiResponse({ status: 200, type: ResponseAnswerTraceDto })
  @ApiResponse({ status: 404, description: 'No agent runs for this answer' })
  async getAnswerTrace(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseIntPipe) messageId: number,
  ): Promise<ResponseAnswerTraceDto> {
    return await this.aiChatService.getAnswerTrace(Number(userId), messageId);
  }

  // ---------- POST one question, answered on a held connection ----------
  // NDJSON: the run timeline, `ping` while a round runs, then `done` or `error`.
  // No job and no polling - the state is the connection.
  // Ten questions a minute, counted per user rather than per address - see
  // UserThrottlerGuard. The daily token budget is the cost limit; this is only the burst.
  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiResponse({
    status: 200,
    description:
      'NDJSON stream, one JSON per line: {"type":"conversation"|"understood"|"agent_start"|"agent_end"|"tool_start"|"tool_end"|"pause"|"pause_answer"|"ping"|"interrupt"|"done"|"error", ...}',
  })
  @ApiResponse({ status: 403, description: "AI_MONTHLY_LIMIT: the month's Free questions are used up" })
  @ApiResponse({ status: 404, description: 'conversation_id is not a conversation of the logged-in user' })
  @ApiResponse({
    status: 409,
    description: 'RUN_IN_PROGRESS: the owner already has a run going; the body names its conversation_id and title',
  })
  async ask(@CurrentUser('userId') userId: string, @Body() dto: AskChatDto, @Res() res: Response): Promise<void> {
    await this.aiChatService.refuseOverMonthlyLimit(Number(userId));
    // Before the line opens, so another owner's conversation is a plain 404 rather than a stream error.
    if (dto.conversation_id !== undefined) {
      await this.aiChatService.ownedConversation(Number(userId), dto.conversation_id);
    }
    // Right before the stream with no await between, so start() in ask cannot be raced.
    this.aiChatService.refuseRunInProgress(Number(userId));

    await streamEvents(res, async (emit) => await this.aiChatService.ask(Number(userId), dto, emit));
  }

  // ---------- POST the owner's answer to a paused run ----------
  // The same NDJSON stream as a question, continuing the run the `interrupt` event named. Not
  // refused over the monthly limit: the question was let in when it was asked.
  @Post('resume')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiResponse({ status: 200, description: 'NDJSON stream, as POST /ai-chat' })
  @ApiResponse({ status: 409, description: 'RUN_IN_PROGRESS: as POST /ai-chat' })
  async resume(@CurrentUser('userId') userId: string, @Body() dto: ResumeChatDto, @Res() res: Response): Promise<void> {
    this.aiChatService.refuseRunInProgress(Number(userId));
    await streamEvents(
      res,
      async (emit) => await this.aiChatService.resume(Number(userId), dto.thread_id, dto.answer, emit),
    );
  }

  // ---------- GET the run in progress, for a client coming back to /chat ----------
  // The same NDJSON stream: the timeline so far, then the rest live. Ends at once with no run.
  @Get('run')
  @ApiResponse({ status: 200, description: 'NDJSON stream, as POST /ai-chat; empty when nothing runs' })
  async run(@CurrentUser('userId') userId: string, @Res() res: Response): Promise<void> {
    await streamEvents(res, async (emit) => await this.aiChatService.attach(Number(userId), emit));
  }
}

// ---------- A held connection the run's events are written to ----------
async function streamEvents(res: Response, run: (emit: EmitChatEvent) => Promise<void>): Promise<void> {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  // No buffering anywhere on the way: a progress line that arrives at the end is not progress.
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.flushHeaders();

  // Runs beside the loop rather than inside it: how often the line has to be heard from is a
  // property of the connection, which the loop knows nothing about.
  const keepalive = setInterval(() => writeEvent(res, { type: 'ping' }), KEEPALIVE_MS);
  try {
    await run((event) => writeEvent(res, event));
  } finally {
    clearInterval(keepalive);
  }

  if (!res.writableEnded) res.end();
}

// A dead socket is not an error: the turn was paid for in tool rounds and is saved either way,
// so a write nobody can read is dropped rather than raised. False tells the run its owner left.
function writeEvent(res: Response, event: ChatStreamEvent): boolean {
  if (res.writableEnded || res.destroyed) return false;

  res.write(`${JSON.stringify(event)}\n`, () => undefined);
  return true;
}
