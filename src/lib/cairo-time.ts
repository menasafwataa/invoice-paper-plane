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
/**
 * **التاريخ المخزّن رقم بيتقرا كـepoch** (٢٩ ديسمبر ٢٠٢٦): تسع سندات على جهاز مينا تاريخها مخزّن
 * **رقم** (epoch) مش نص ISO. `new Date("1766…")` بترجّع تاريخ غير صالح، فـ`cairoDay` كانت ترجّع
 * نص فاضي والسند يتحسب في الرصيد ويغيب عن كل تقرير بالتاريخ (ديسمبر: ٥٠ سند بدل ٤١).
 * القراءة بقت تقبل الرقم والنص الرقمي، والكتابة تفضل نص ISO دايمًا.
 */
export function cairoDay(value: string | number | Date): string {
  const numeric = typeof value === "string" && /^\d{9,14}(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  const d = numeric instanceof Date ? numeric : new Date(numeric);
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

/**
 * «YYYY-MM-DD HH:MM» بنفس يوم القاهرة وساعتها.
 *
 * الورق (الفاتورة، الكشف، إيصال التقرير) كان بيبني التاريخ من توقيت الموبايل نفسه. موبايل بتوقيت
 * تاني (أو ساعته غلط) بيطبع يوم غير اليوم اللي الفاتورة بتتحسب عليه في التقارير وقاعدة البيانات —
 * وده بالظبط السبب اللي خلى كل الأرقام في البرنامج تتأرّخ بالقاهرة.
 */
const STAMP = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/**
 * فرق القاهرة عن جرينتش بالدقايق في اللحظة دي: ١٢٠ في الشتا و١٨٠ في التوقيت الصيفي.
 *
 * الرقم بيتحسب من المنطقة نفسها (`Africa/Cairo`) مش من `+02:00` مكتوبة في الكود: مصر بترجع
 * التوقيت الصيفي، وساعة مكتوبة بـ`+02:00` بتطلع غلط ساعة كاملة في الصيف.
 */
const CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function cairoOffsetMinutes(value: Date): number {
  const parts = CLOCK.formatToParts(value);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = get("hour") === 24 ? 0 : get("hour");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  const whole = value.getTime() - value.getMilliseconds();
  return Math.round((asUtc - whole) / 60_000);
}

/**
 * اللحظة الحقيقية ليوم وساعة بالقاهرة — «2026-12-18» و«15:40» → التوقيت اللي بيتخزن.
 *
 * الفاتورة كانت بتتسجل **١٢:٠٠ الضهر بالظبط** (`new Date(`${day}T12:00:00`)`)، والسند بيتسجل
 * بوقته الحقيقي. فسند تحصيل الساعة ٣ كان بيقع **بعد** فاتورة الساعة ٤، و«الحساب السابق» على
 * الورق بيطلع ناقص بمقدار تحصيل اليوم (مني، ١٨ ديسمبر 2026). الفاتورة بقى ليها وقتها زي السند،
 * واليوم اللي على الشاشة هو التاريخ بس.
 */
export function cairoInstant(day: string, clock: string): string {
  const time = clock.length === 5 ? `${clock}:00` : clock;
  const base = Date.parse(`${day}T${time}Z`);
  if (Number.isNaN(base)) return new Date().toISOString();
  // مرتين: مرة تفترض إن الساعة UTC، ومرة تصحّح بفرق القاهرة في اللحظة اللي طلعت. التكرار
  // التاني بيغطي لحظة تغيير التوقيت الصيفي نفسها.
  let guess = base;
  for (let i = 0; i < 2; i++) guess = base - cairoOffsetMinutes(new Date(guess)) * 60_000;
  return new Date(guess).toISOString();
}

/** نفس ساعة «دلوقتي» على يوم تاني (ولا حاجة لو اليوم هو النهاردة). */
export function cairoSameTimeOn(day: string, when: Date = new Date()): string {
  if (!day || cairoDay(when) === day) return when.toISOString();
  return cairoInstant(day, cairoStamp(when).slice(11));
}

export function cairoStamp(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const parts = STAMP.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")} ${hour}:${get("minute")}`;
}
