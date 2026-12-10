import { ApiError } from "@/api/client";
import { hasPro } from "@/features/billing/bikeLimit";
import type { BillingMe } from "@/features/billing/billing.types";

const AI_MONTHLY_LIMIT = "AI_MONTHLY_LIMIT";

// The server counts the month in Prague, whoever asks.
const AI_TIME_ZONE = "Europe/Prague";

export function isAiLimitError(error: unknown): boolean {
  return error instanceof ApiError && error.details.includes(AI_MONTHLY_LIMIT);
}

// Pro has no monthly limit.
export function isAtAiLimit(me: BillingMe): boolean {
  return !hasPro(me) && me.ai_questions_used >= me.ai_questions_limit;
}

export interface AiMonth {
  // 1-12, the month the questions ran out in.
  month: number;
  // Noon UTC of the next month's 1st: any language formats it as that day.
  nextStart: Date;
}

export function aiMonth(now: Date): AiMonth {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: AI_TIME_ZONE,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return { month, nextStart: new Date(Date.UTC(year, month, 1, 12)) };
}

// "1. prosince" / "December 1".
export function aiResetDay(nextStart: Date, language: string): string {
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(nextStart);
}
