/**
 * **مفتاح التتبّع بيتقاس وقت كل نداء، مش وقت تحميل الملف** (٢٥ ديسمبر ٢٠٢٦).
 *
 * كل `?trace=…` في البرنامج كان بيتحسب في `const` على مستوى الموديول، أي **مرة واحدة** أول ما
 * الملف يتحمّل. المراجع بيفتح البرنامج من غير الباراميتر وبيدخل الشاشة بعدها، فالملف اتحمّل والشرط
 * `false` وفضل `false` للأبد — والسجل طلع `[]` على vc299 بعد ما كان فيه مداخل على vc297، واتحسب
 * إن «التتبّع مش شغال». التتبّع كان شغال؛ اللي كان غلط إنه بيتقرر مرة واحدة.
 *
 * الحل: الشرط بيتقاس كل نداء، وأول ما الباراميتر يتشاف مرة بيتحفظ في الجهاز، فالتنقّل جوه البرنامج
 * (اللي بيمسح الباراميتر من العنوان) يكمّل التتبّع بدل ما يقطعه.
 */
const STORE_PREFIX = "trace-on:";

export function traceOn(flag: string): boolean {
  if (typeof window === "undefined" || typeof window.location === "undefined") return false;
  const inUrl = new RegExp(`[?&]trace=${flag}\\b`).test(window.location.search);
  if (inUrl) {
    try {
      localStorage.setItem(STORE_PREFIX + flag, "1");
    } catch {
      // مخزن مقفول: الباراميتر في العنوان كفاية للجلسة دي.
    }
    return true;
  }
  try {
    return localStorage.getItem(STORE_PREFIX + flag) === "1";
  } catch {
    return false;
  }
}

/** يوقف التتبّع (من الكونسول) — عشان ما يفضلش شغال على جهاز حد بعد ما يخلص. */
export function traceOff(flag: string): void {
  try {
    localStorage.removeItem(STORE_PREFIX + flag);
  } catch {
    // مفيش حاجة تتشال.
  }
}

/**
 * **التتبّع في العنوان الحالي بس** (٢٩ ديسمبر ٢٠٢٦): `traceOn` بتحفظ المفتاح في الجهاز، فمرة واحدة
 * `?trace=open` كانت كفاية إن لوحة «قياس الفتح» تفتح **لوحدها مع كل شاشة** وتغطي المحتوى — المراجع
 * ما قدرش يضيف صنف لأن اللوحة كانت فوق الزرار.
 *
 * الدالة دي بتقرا العنوان الحالي بس، ومفيش أي حفظ: اللوحة تظهر بس طول ما `?trace=open` في العنوان،
 * وأي فتحة عادية (من غير الباراميتر) ما بتعرضش حاجة.
 */
export function traceInUrlNow(flag: string): boolean {
  try {
    if (typeof window === "undefined" || typeof window.location === "undefined") return false;
    return new RegExp(`[?&]trace=${flag}\\b`).test(window.location.search);
  } catch {
    return false;
  }
}
