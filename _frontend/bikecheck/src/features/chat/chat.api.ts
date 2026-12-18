// Chat API requests. The conversations are ordinary JSON; the question is not - it is answered
// on a held connection, so its body is read by hand rather than through apiFetch.
import { apiFetch, apiFetchStream } from "@/api/client";
import type {
  AnswerTrace,
  ChatConversation,
  ChatDeleted,
  ChatMessage,
  ChatStreamEvent,
  ShopperAnswer,
} from "./chat.types";

// The longest question the backend accepts.
export const QUESTION_MAX_LENGTH = 2000;

// The owner's conversations, newest question first.
export async function getChatConversations(): Promise<ChatConversation[]> {
  return apiFetch<ChatConversation[]>("/ai-chat/conversations");
}

// One conversation's messages, oldest first.
export async function getConversationMessages(conversationId: number): Promise<ChatMessage[]> {
  return apiFetch<ChatMessage[]>(`/ai-chat/conversations/${String(conversationId)}/messages`);
}

export async function renameConversation(conversationId: number, title: string): Promise<ChatConversation> {
  return apiFetch<ChatConversation>(`/ai-chat/conversations/${String(conversationId)}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

// Hard delete: nothing to restore, which is what deleting a conversation has to mean.
export async function deleteConversation(conversationId: number): Promise<ChatDeleted> {
  return apiFetch<ChatDeleted>(`/ai-chat/conversations/${String(conversationId)}`, { method: "DELETE" });
}

// "Delete my chat": every conversation, for good.
export async function deleteAllConversations(): Promise<ChatDeleted> {
  return apiFetch<ChatDeleted>("/ai-chat/conversations", { method: "DELETE" });
}

// The question asked: its text, the bike the picker had bound (null is all bikes) and the
// conversation it is asked in (null starts a new one).
export interface ChatQuestion {
  question: string;
  bikeId: number | null;
  conversationId: number | null;
}

// One question, answered while the caller holds the line. Every line of the NDJSON body is
// handed to `onEvent` as it arrives, so the run timeline grows as the run does.
export async function askChat(
  { question, bikeId, conversationId }: ChatQuestion,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await apiFetchStream("/ai-chat", {
    method: "POST",
    body: JSON.stringify({
      question,
      ...(bikeId === null ? {} : { bike_id: bikeId }),
      ...(conversationId === null ? {} : { conversation_id: conversationId }),
    }),
    signal,
  });
  await readEvents(response, onEvent);
}

// POST /ai-chat/resume - the owner's answer to a paused run, streamed like a question.
export async function resumeChat(
  threadId: string,
  answer: ShopperAnswer,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await apiFetchStream("/ai-chat/resume", {
    method: "POST",
    body: JSON.stringify({ thread_id: threadId, answer }),
    signal,
  });
  await readEvents(response, onEvent);
}

// The saved run timeline of one answer; 404 for an answer from before agents were traced.
export async function getAnswerTrace(messageId: number): Promise<AnswerTrace> {
  return apiFetch<AnswerTrace>(`/ai-chat/messages/${String(messageId)}/trace`);
}

// GET /ai-chat/run - back on the page during a run: the steps so far, then the rest live. The
// body ends at once, with no event, when nothing is running.
export async function attachChatRun(onEvent: (event: ChatStreamEvent) => void, signal: AbortSignal): Promise<void> {
  const response = await apiFetchStream("/ai-chat/run", { signal });
  await readEvents(response, onEvent);
}

// The NDJSON body, one event per line as it arrives.
async function readEvents(response: Response, onEvent: (event: ChatStreamEvent) => void): Promise<void> {
  if (response.body === null) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  // A chunk can end mid-line, so what is left over waits here for the rest of its line.
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      emitLine(buffer.slice(0, newline), onEvent);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }

  // A last line the server did not terminate is still a line.
  emitLine(buffer, onEvent);
}

// One line of NDJSON. The shape is the controller's contract, which the client cannot check.
function emitLine(line: string, onEvent: (event: ChatStreamEvent) => void): void {
  const trimmed = line.trim();
  if (trimmed.length === 0) return;

  onEvent(JSON.parse(trimmed) as ChatStreamEvent);
}
