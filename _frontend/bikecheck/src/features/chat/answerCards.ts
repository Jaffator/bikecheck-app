// What the answer cards decide before they draw. No imports beyond types, so `npm test` runs it under plain Node.
import type { ChatMessage, ChatWearItem } from "./chat.types";

// ---------- The wear item nearest its limit: the one bar drawn in the accent ----------
export function nearestLimitIndex(items: ChatWearItem[]): number {
  return items.reduce((best, item, index) => (item.percentage > items[best].percentage ? index : best), 0);
}

// ---------- How full a wear bar runs; an overdue one fills it and no more ----------
export function wearBarFill(percentage: number): number {
  return Math.min(Math.max(percentage / 100, 0), 1);
}

// ---------- The answer whose choices are shown; null when none ----------
// Only the last answer of the thread, and only until the next question goes out.
export function latestChoicesId(messages: ChatMessage[], asking: boolean): number | null {
  const last = messages.at(-1);
  if (asking || last === undefined || last.role !== "assistant" || last.status !== "done") return null;
  return last.cards?.some((card) => card.type === "choices") === true ? last.id : null;
}
