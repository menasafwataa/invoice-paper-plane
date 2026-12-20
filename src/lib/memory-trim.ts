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

/**
 * السقف اللي فوقه بنفضّي: **١٥٠ ميجا** (٢٠ ديسمبر ٢٠٢٦، مينا: «في موبايلات بتبقى مع المناديب أقل
 * من كده… عايزين نقلل ده خالص»). الهدف إن البرنامج يشتغل على موبايل ١ جيجا، مش ٢.
 */
export const TRIM_ABOVE_MB = 320;

/**
 * **التفضية التلقائية متوقفة** (٢٠ ديسمبر ٢٠٢٦، مينا: البرنامج لسه بيقفل لوحده).
 *
 * البصمة الطبيعية للبرنامج على جهازه ١٨٩.٨ ميجا، والحد اللي حطّيناه كان ١٥٠ (تفضية عند ١١٢) —
 * يعني التفضية كانت بتشتغل **على طول** وكل مرة تعيد تحميل البيانات: حلقة تفريغ وإعادة تحميل أخطر
 * من الذاكرة نفسها. القرار: مفيش تفضية تلقائية لحد ما نعرف سبب القفلة؛ بنسجّل القمة (peak) بس.
 */
export const AUTO_TRIM = false;

/** القمة اللي شفناها في الجلسة دي — بتتسجل في سجل التشغيل عشان نشوف الرقم قبل القفلة. */
let peakMB = 0;
export function noteMemorySample(now: MemoryNumbers | null = memoryNowMB()): void {
  if (now && now.usedMB > peakMB) peakMB = now.usedMB;
}
export function peakMemoryMB(): number {
  return peakMB;
}
export function resetPeakMemoryForTests(): void {
  peakMB = 0;
}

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
