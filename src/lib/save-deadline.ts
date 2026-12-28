/**
 * **مفيش زرار «...» للأبد** (٢٠ ديسمبر ٢٠٢٦، مينا: «بحاول اعمل سند قبض مش راضي تقيل جدا ومجمد»).
 *
 * مسار الحفظ كان بيستنى خطوات مش من شغله: `await qc.invalidateQueries` بيعيد قراءة القوايم اللي
 * الشاشة شايفاها، وأي قراءة بتستنى شبكة أو مهلة طويلة بتسيب الزرار على «...» من غير نهاية.
 *
 * القاعدة: الحفظ المحلي هو الحفظ. اللي بعده (إبطال كاش، تحديث أرقام) بيتعمل في الخلفية، وأي خطوة
 * في المسار ليها سقف زمني — لو عدّته بنكمّل محلي ونقول للمستخدم إنه اتحفظ.
 */
export const SAVE_DEADLINE_MS = 3_000;

/** بيستنى الوعد بسقف. بيرجّع true لو خلص في الوقت، false لو عدّى السقف (الوعد بيكمّل في الخلفية). */
/**
 * **سبب فشل الحفظ بلغة المستخدم** (٢٠ ديسمبر ٢٠٢٦، مينا: «كل اما اعمل سند تدوس حفظ ما حفظش»).
 *
 * المسار كان بيحوّل أي فشل حقيقي لـ«تم حفظ السند»: `write.catch(() => "saved")` بيبلع الاستثناء،
 * والنافذة بتقفل، والسند مش على الجهاز ومحدش عارف ليه. الدالة دي بترجّع السبب اللي يتقال في التوست
 * بدل السكوت. الرسائل اللي بتيجي من `write-queue` معروفة بالنص الإنجليزي لأنها من الكود مش من المستخدم.
 */
export function saveFailureReason(e: unknown): string {
  const msg = String((e as { message?: string } | null)?.message ?? e ?? "");
  if (/storage full/i.test(msg)) return "مساحة التخزين على الموبايل اتملأت — امسح نسخة قديمة أو نزّل نسخة احتياطية";
  if (/no signed-in user/i.test(msg)) return "البرنامج مش عارف الحساب — اقفله وافتحه تاني";
  return msg.trim().slice(0, 120) || "سبب غير معروف";
}

/**
 * **الحفظ المحلي بسقف أقصر** (٣٠ ديسمبر ٢٠٢٦، مينا: «شاشة حفظ واقفة على جارٍ الحفظ»).
 *
 * `applyQueuedLocally` بتقرا الصف، بتكتبه، بتقرا للتأكيد، وبتكتب الفهرس — أربع رحلات على IndexedDB
 * مالهاش سقف. لو القاعدة مشغولة (تعمير بنود ٢٤ ميجا مثلًا) الزرار يفضل بيلف. ٨٠٠ مللي كفاية
 * للكتابة العادية، واللي بعدها بيكمّل في الخلفية.
 */
export const LOCAL_WRITE_MS = 800;

/**
 * **الحفظ شغال دلوقتي** — علم واحد للعمليات اللي في الخلفية (تعمير البنود) عشان ما تزاحمش حفظ
 * المستخدم على القاعدة. مش بيمنع أي حاجة، بس بيأجّل.
 */
let savingNow = false;
export function markSaveInFlight(on: boolean): void {
  savingNow = on;
}
export function saveInFlight(): boolean {
  return savingNow;
}

/** بيستنى الوعد بسقف وبيرجّع نتيجته، أو `fallback` لو عدّى السقف (الوعد بيكمّل في الخلفية). */
export async function withDeadlineValue<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const capped = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  const out = await Promise.race([work.catch(() => fallback), capped]);
  if (timer) clearTimeout(timer);
  void work.catch((e: unknown) => {
    if (typeof console !== "undefined") console.warn("save path: background step failed", e);
  });
  return out;
}

/**
 * **نتيجة الكتابة المحلية: خلصت · فشلت · عدّت السقف.**
 *
 * «عدّت السقف» مش فشل: الصف بيفضل في الطابور لحد ما الكتابة تتأكد، والكتابة نفسها بتكمّل. اللي
 * بيتغيّر إن الشاشة ما تستناهاش.
 */
export async function settleLocalWrite(work: Promise<boolean>, ms: number = LOCAL_WRITE_MS): Promise<"done" | "failed" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const capped = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  const settled = work.then((ok) => (ok ? "done" : "failed") as "done" | "failed").catch(() => "failed" as const);
  const out = await Promise.race([settled, capped]);
  if (timer) clearTimeout(timer);
  return out;
}

export async function settleSave(work: Promise<unknown>, ms: number = SAVE_DEADLINE_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const capped = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const settled = work.then(
    () => true,
    () => true,
  );
  const out = await Promise.race([settled, capped]);
  if (timer) clearTimeout(timer);
  // الخطأ مش بيتبلع: بيتسجل عشان يبان في اللوج، والشاشة بتقول «اتحفظ على الجهاز» لأن ده اللي حصل.
  void work.catch((e: unknown) => {
    if (typeof console !== "undefined") console.warn("save path: background step failed", e);
  });
  return out;
}
