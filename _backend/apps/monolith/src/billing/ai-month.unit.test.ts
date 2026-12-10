import { aiMonthStart, aiQuestionsThisMonth } from './ai-month';

describe('aiMonthStart', () => {
  it('is midnight of the 1st in Prague, in winter time', () => {
    expect(aiMonthStart(new Date('2026-11-26T12:00:00Z'))).toEqual(new Date('2026-10-31T23:00:00Z'));
  });

  it('is midnight of the 1st in Prague, in summer time', () => {
    expect(aiMonthStart(new Date('2026-07-15T12:00:00Z'))).toEqual(new Date('2026-06-30T22:00:00Z'));
  });

  it('already turned in Prague while UTC is still on the last day', () => {
    expect(aiMonthStart(new Date('2026-11-30T23:30:00Z'))).toEqual(new Date('2026-11-30T23:00:00Z'));
  });

  it('counts its first moment to the new month', () => {
    const start = new Date('2026-10-31T23:00:00Z');
    expect(aiMonthStart(start)).toEqual(start);
    expect(aiMonthStart(new Date(start.getTime() - 1))).toEqual(new Date('2026-09-30T22:00:00Z'));
  });
});

describe('aiQuestionsThisMonth', () => {
  const now = new Date('2026-11-26T12:00:00Z');

  it('reads the count stored for this month', () => {
    expect(aiQuestionsThisMonth({ ai_questions_month: aiMonthStart(now), ai_questions_used: 42 }, now)).toBe(42);
  });

  it('reads a count from an earlier month, or none, as zero', () => {
    const october = aiMonthStart(new Date('2026-10-15T12:00:00Z'));
    expect(aiQuestionsThisMonth({ ai_questions_month: october, ai_questions_used: 100 }, now)).toBe(0);
    expect(aiQuestionsThisMonth({ ai_questions_month: null, ai_questions_used: 0 }, now)).toBe(0);
  });
});
