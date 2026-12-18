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

// ---------- Historie's day groups: today, yesterday, the rest of the week, older ----------
export type ConversationGroup = "today" | "yesterday" | "week" | "older";

// The last seven calendar days count as this week, so a Monday still sees Saturday under it.
const WEEK_DAYS = 7;

export function conversationGroup(iso: string, now: Date): ConversationGroup {
  const day = conversationDay(iso, now);
  if (day !== "date") return day;
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (WEEK_DAYS - 1)).getTime();
  return new Date(iso).getTime() >= weekStart ? "week" : "older";
}

// The list cut into its groups, in the list's own order (newest first); empty groups are left out.
export function groupConversations(
  conversations: ChatConversation[],
  now: Date,
): { group: ConversationGroup; conversations: ChatConversation[] }[] {
  const groups: {
    group: ConversationGroup;
    conversations: ChatConversation[];
  }[] = [];
  for (const conversation of conversations) {
    const group = conversationGroup(conversation.updated_at, now);
    const last = groups.at(-1);
    if (last?.group === group) last.conversations.push(conversation);
    else groups.push({ group, conversations: [conversation] });
  }
  return groups;
}

// ---------- Historie's search: every word somewhere in the title, case and accents aside ----------
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function matchesSearch(title: string, query: string): boolean {
  const haystack = fold(title);
  return fold(query)
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .every((word) => haystack.includes(word));
}
