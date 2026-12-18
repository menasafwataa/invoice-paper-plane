/**
 * أرضية زمنية **مش بإيد المستخدم**.
 *
 * الحماية من رجوع الساعة كانت بتقارن بـ«آخر مرة البرنامج اتفتح» (`license-seen-at`) — ومسح بيانات
 * التطبيق بيصفّرها، فمفيش أرضية، والواحد يظبط الساعة قبل تاريخ الانتهاء ويدخل كود منتهي.
 *
 * الحل: أي رد ناجح من السيرفر بيحمل وقت (هيدر `Date`)، والوقت ده بيتعمله **ratchet**: الأرضية =
 * `max(الأرضية, وقت السيرفر)`. مابتنزلش أبدًا. والتحقق من الانتهاء بيقارن بـ`max(ساعة الجهاز,
 * الأرضية)` بدل ساعة الجهاز لوحدها.
 *
 * الملف ده **مابيستوردش حاجة**: بيتقرا من الـfetch wrapper ومن الترخيص، وأي استيراد هنا بيبقى دورة.
 */
const FLOOR_KEY = "license-floor";

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** أعلى وقت سيرفر شفناه على الجهاز. صفر لما مفيش. */
export function serverFloor(): number {
  try {
    const v = Number(store()?.getItem(FLOOR_KEY) ?? 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

/**
 * بيسجّل وقت من السيرفر. بيرفع الأرضية بس — **مابينزّلهاش**، حتى لو الرد جاي بوقت أقدم (ساعة سيرفر
 * غلط أو رد متأخر).
 */
export function noteServerTime(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return;
  const current = serverFloor();
  if (ms <= current) return;
  try {
    store()?.setItem(FLOOR_KEY, String(Math.round(ms)));
  } catch {
    /* التخزين رفض: الأرضية تفضل اللي كانت */
  }
}

/** الوقت اللي بيتحاسب عليه الترخيص: ساعة الجهاز، أو أرضية السيرفر لو أعلى. */
export function effectiveNow(now: number = Date.now()): number {
  return Math.max(now, serverFloor());
}

/** للاختبارات: تصفير الأرضية. */
export function resetFloorForTests(): void {
  try {
    store()?.removeItem(FLOOR_KEY);
  } catch {
    /* ignore */
  }
}
