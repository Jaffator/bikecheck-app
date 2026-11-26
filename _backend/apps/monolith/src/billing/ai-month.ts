import { dayStart, localDay } from '../ride/ride-period';
import { DEFAULT_TIME_ZONE } from '../service-tracking/plan-reminder';

// Midnight of the 1st in Prague: AI questions count per calendar month there, whoever asks.
export function aiMonthStart(now: Date): Date {
  const month = localDay(now, DEFAULT_TIME_ZONE).slice(0, 7);
  return dayStart(`${month}-01`, DEFAULT_TIME_ZONE);
}
