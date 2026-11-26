// The daily run that tells riders about their Pro (#414); a repeatable job, so nothing else polls.
export const BILLING_NOTICES_QUEUE = 'billing-notices-queue';
export const DAILY_NOTICES_JOB = 'billing-daily-notices';
export const DAILY_NOTICES_PATTERN = '0 9 * * *';
