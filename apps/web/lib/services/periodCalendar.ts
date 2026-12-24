/**
 * Which calendar days each period covers. Mirrors `PeriodCalendar.swift` in the iOS app — the two
 * must agree, or the app would default a purchase into a period the server already closed. The month
 * is split into `periodCount` blocks of `floor(daysInMonth / periodCount)` days; the days left over
 * at the end belong to the last period. E.g. 3 periods in a 31-day month: 1–10, 11–20, 21–31.
 */
export function periodOfDay(day: number, daysInMonth: number, periodCount: number): number {
  const blockSize = Math.max(1, Math.floor(daysInMonth / periodCount));
  return Math.min(periodCount, Math.floor((day - 1) / blockSize) + 1);
}

/**
 * How many of the month's periods are over as of `today` (a calendar date, read in UTC): none for a
 * future month, all of them for a past one.
 */
export function countEndedPeriods(periodMonth: Date, periodCount: number, today: Date): number {
  const year = periodMonth.getUTCFullYear();
  const month = periodMonth.getUTCMonth();
  if (today < periodMonth) return 0;
  if (today.getTime() >= Date.UTC(year, month + 1, 1)) return periodCount;

  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return periodOfDay(today.getUTCDate(), daysInMonth, periodCount) - 1;
}
