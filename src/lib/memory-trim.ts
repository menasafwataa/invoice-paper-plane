/**
 * **ذاكرة البرنامج: نسخة واحدة مش اتنين** (٢٠ ديسمبر ٢٠٢٦، مينا: البرنامج بيقفل وهو بيكتب، وسجل
 * التشغيل بيقول العملية اتقتلت من غير أي إشعار — والموبايل ٢ جيجا والبرنامج واخد ٣٦٨ ميجا).
 *
 * أكبر تكرار في البرنامج: نسخة الجهاز (`snapshotCache`) بتتحوّل لكائنات JS كاملة عشان الشاشات
 * تقرا منها — وبتفضل في الذاكرة بعد ما التنزيل خلص، ومعاها نفس البيانات في كاش الاستعلامات.
 * يعني الفواتير والبنود والسندات موجودين مرتين.
 *
 * القاعدة هنا: النسخة اللي في الذاكرة تتشال بعد ما التحميل يخلص (اللي في التخزين بيفضل زي ما هو،
 * وأي قراءة بعد كده بترجع تقرا من التخزين)، وكاش الاستعلامات الثقيل يتفضّى لو الذاكرة عدّت حد.
 */
export interface MemoryNumbers {
  usedMB: number;
  limitMB: number;
}

/** السقف اللي فوقه بنفضّي: أقل من نص سقف الـWebView على موبايل ٢ جيجا. */
export const TRIM_ABOVE_MB = 220;

export function memoryNowMB(): MemoryNumbers | null {
  try {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } }).memory;
    if (!mem?.usedJSHeapSize || !mem?.jsHeapSizeLimit) return null;
    return {
      usedMB: Math.round((mem.usedJSHeapSize / 1024 / 1024) * 10) / 10,
      limitMB: Math.round((mem.jsHeapSizeLimit / 1024 / 1024) * 10) / 10,
    };
  } catch {
    return null;
  }
}

export function overMemoryLimit(now: MemoryNumbers | null, limit = TRIM_ABOVE_MB): boolean {
  return !!now && now.usedMB > limit;
}

/**
 * بينفض اللي بيتكرر: نسخة الجهاز اللي في الذاكرة + كاش الاستعلامات الثقيل.
 * **ما بيمسحش أي بيانات محفوظة**: اللي في التخزين ما بيتلمسش، وأي شاشة بتقرا تاني من التخزين.
 */
export function trimHeavyMemory(deps: {
  releaseSnapshot: () => void;
  dropQueries: () => void;
}): void {
  try {
    deps.releaseSnapshot();
  } catch {
    /* النسخة تحسين */
  }
  try {
    deps.dropQueries();
  } catch {
    /* الكاش تحسين */
  }
}
