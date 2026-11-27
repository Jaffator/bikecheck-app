import { dayStart, localDay } from '../ride/ride-period';
import { DEFAULT_TIME_ZONE } from '../service-tracking/plan-reminder';

export interface AiQuestionCount {
  ai_questions_month: Date | null;
  ai_questions_used: number;
}

// Midnight of the 1st in Prague: AI questions count per calendar month there, whoever asks.
export function aiMonthStart(now: Date): Date {
  const month = localDay(now, DEFAULT_TIME_ZONE).slice(0, 7);
  return dayStart(`${month}-01`, DEFAULT_TIME_ZONE);
}

// A count stored in an earlier month is read as none.
export function aiQuestionsThisMonth(count: AiQuestionCount, now: Date): number {
  return count.ai_questions_month?.getTime() === aiMonthStart(now).getTime() ? count.ai_questions_used : 0;
}
