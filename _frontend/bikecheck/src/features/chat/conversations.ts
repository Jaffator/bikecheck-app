// Which conversation the chat page is on and what the list says about it. No imports beyond
// types, so `npm test` runs it under plain Node.
import type { ChatConversation, ChatMessage, RunConversation } from "./chat.types";

// What the owner picked: a conversation, a new one, or nothing yet (the last conversation).
export type ConversationSelection = number | "new" | null;

// ---------- The conversation on screen; null is the empty state ----------
export function currentConversationId(
  selection: ConversationSelection,
  conversations: ChatConversation[] | undefined,
): number | null {
  if (selection === "new") return null;
  if (selection !== null) return selection;
  return conversations?.[0]?.id ?? null;
}

// ---------- A run's conversation event written into the list ----------
// Asked in just now, so it goes first; a null title keeps the one the list already has.
export function upsertConversation(
  list: ChatConversation[] | undefined,
  event: { conversation_id: number; title: string | null },
  now: string,
): ChatConversation[] {
  const known = list?.find((row) => row.id === event.conversation_id);
  const row: ChatConversation = {
    id: event.conversation_id,
    title: event.title ?? known?.title ?? null,
    updated_at: now,
  };
  return [row, ...(list ?? []).filter((other) => other.id !== event.conversation_id)];
}

// ---------- The run that locks the composer: one in another conversation ----------
export function lockingRun(run: RunConversation | null, currentId: number | null): RunConversation | null {
  return run !== null && run.id !== currentId ? run : null;
}

// ---------- How Historie names a day: today, yesterday, or the date itself ----------
// Calendar days in the device's zone, so 23:59 yesterday is "yesterday" at 00:01.
export function conversationDay(iso: string, now: Date): "today" | "yesterday" | "date" {
  const day = new Date(iso);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (day.getTime() >= midnight) return "today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  return day.getTime() >= yesterday ? "yesterday" : "date";
}

// ---------- The bike of a conversation's last question; undefined when it has none ----------
export function lastQuestionBike(messages: ChatMessage[]): number | null | undefined {
  return messages.findLast((message) => message.role === "user")?.bike_id;
}
