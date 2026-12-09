/**
 * The calendar day in Cairo — the one every number in this app is dated by.
 *
 * The reports dated invoices by the phone's own calendar (`toDateString`), while the database
 * functions (`home_summary`, `member_cash`) date everything by Africa/Cairo. A phone on another
 * timezone, or with a clock a few hours off, put the same sale in a different day than the home
 * screen and the database did: «مبيعات اليوم» read one number on the home screen and another in the
 * report, and a sale at 23:30 landed in tomorrow's report.
 *
 * One formatter, cached: a report walks thousands of invoices and building an Intl formatter per row
 * is the difference between a report that opens and one that hangs.
 */
const DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD in Cairo. Empty string for a value that is not a date. */
export function cairoDay(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return DAY.format(d);
}

/** YYYY-MM in Cairo. */
export function cairoMonth(value: string | number | Date): string {
  return cairoDay(value).slice(0, 7);
}

/* Day-key arithmetic that does not depend on the phone's timezone: a calendar day is a name, and
   adding days to it must give the same answer on any device. Noon UTC keeps the sum inside the day. */

const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

/** The day n days after `day` (negative for before). */
export function addDays(day: string, n: number): string {
  return keyOf(new Date(noon(day).getTime() + n * 86_400_000));
}

/** 0 = Sunday … 6 = Saturday, for a day key. */
export function weekdayOf(day: string): number {
  return noon(day).getUTCDay();
}

/** First day of the month a YYYY-MM key names. */
export const firstOfMonth = (month: string): string => `${month}-01`;

/** Last day of the month a YYYY-MM key names. */
export function lastOfMonth(month: string): string {
  // A day inside the following month, then one day back from its first.
  const nextMonth = addDays(firstOfMonth(month), 32).slice(0, 7);
  return addDays(firstOfMonth(nextMonth), -1);
}
