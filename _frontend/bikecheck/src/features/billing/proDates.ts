import dayjs from "dayjs";

const FORMAT = "D. M. YYYY";

export function proDate(date: string): string {
  return dayjs(date).format(FORMAT);
}

// "25. prosince" / "December 25": a payment within the year needs no year.
export function proDayMonth(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(new Date(date));
}

// "25. prosince 2026" / "December 25, 2026": a list row has room for the whole date.
export function proLongDate(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric" }).format(new Date(date));
}

// Pro renews monthly; a day the next month does not have is its last one.
export function nextPaymentDate(paidAt?: string): string {
  return dayjs(paidAt).add(1, "month").format(FORMAT);
}

// The right to withdraw from a web purchase, while its last day is ahead.
export function canWithdraw(until: string | null): until is string {
  return until !== null && new Date(until).getTime() > Date.now();
}
