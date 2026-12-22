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
 * **السقف اللي فوقه بنفضّي: ٢٤٠ ميجا** (٢٢ ديسمبر ٢٠٢٦).
 *
 * الرقم مش اختيار: بصمته على جهازه **١٨٩٫٨ ميجا** وهو شغال عادي، والموبايل ٢ جيجا، والنظام قتل
 * العملية عند **٣٦٨ ميجا**. يعني بين ١٩٠ و٣٦٨ فيه مساحة ~١٧٠ ميجا بتتحرق في نسخ مكررة (بنود
 * مجمّعة، كاش استعلامات، نسخة جهاز مقروءة). السقف ٢٤٠ بيقف في النص: بيسمح للشاشة الثقيلة تخلص
 * وبينضّف بعدها، قبل ما نوصل لمنطقة القتل.
 */
export const TRIM_ABOVE_MB = 240;

/**
 * **التفضية الآمنة شغالة** (٢٢ ديسمبر ٢٠٢٦).
 *
 * كانت متوقفة (٢٠ ديسمبر) لأن التفضية القديمة كانت بتفضّي **كل** حاجة فوق ١١٢ ميجا — وبصمته
 * ١٨٩٫٨ — فكانت بتشتغل على طول وكل مرة الشاشة تعيد تحميل: حلقة تفريغ وإعادة تحميل. اللي اتغيّر
 * دلوقتي إن التفضية **ما بتمسحش حاجة شغالة**: أي استعلام ليه شاشة مفتوحة بيتساب، والمسودة
 * المفتوحة بتوقف التفضية كلها، وفيه تهدئة دقيقتين بعد كل تفضية عشان ما يبقاش فيه حلقة.
 */
export const AUTO_TRIM = true;

/** تهدئة: بعد أي تفضية، مفيش تفضية تانية قبل المدة دي — الحلقة أخطر من الذاكرة. */
export const TRIM_BACKOFF_MS = 120_000;

let lastTrimAt = 0;

/** هل ينفع نفضّي دلوقتي؟ (فوق السقف + عدّت التهدئة). */
export function shouldTrim(now: MemoryNumbers | null, at: number = Date.now(), limit = TRIM_ABOVE_MB): boolean {
  if (!overMemoryLimit(now, limit)) return false;
  return at - lastTrimAt >= TRIM_BACKOFF_MS;
}

export function noteTrimmed(at: number = Date.now()): void {
  lastTrimAt = at;
}

export function resetTrimForTests(): void {
  lastTrimAt = 0;
}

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
