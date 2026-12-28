/**
 * **سجل مسار المخزون** (٢٨ ديسمبر ٢٠٢٦، طلب الوالد: «قيس، متخمّنش»).
 *
 * الحركة مش بتوصل للصنف، والكونسول مش كفاية (ممكن يتقفل، وممكن البناء ما يطبعش). السجل ده بيتكتب
 * في التخزين تحت مفتاح واحد، آخر ٢٠ سطر، والبوابة تقراه من الجهاز زي أي مفتاح تاني.
 *
 * مفيش أي بيانات مينا فيه: معرّفات وأعداد وخطوات بس.
 */
const KEY = "stock-apply-trace-v1";
const MAX = 20;

export function stockTrace(step: string, data: Record<string, unknown> = {}): void {
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(KEY);
    const rows = raw ? (JSON.parse(raw) as Array<{ step: string; at: string; data: Record<string, unknown> }>) : [];
    const list = Array.isArray(rows) ? rows : [];
    list.push({ step, at: new Date().toISOString(), data });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    // التخزين رفض: السجل ميزة تشخيص، مش سبب يوقف حفظ.
  }
}

/**
 * **حركة الفاتورة بتتطبق مرة واحدة بالظبط** (٢٨ ديسمبر ٢٠٢٦، بوابة: نفس الفاتورة طلعت **٤** بدل ٢،
 * لأن النداء موجود في فرعين للطابور — والمرة اللي قبلها طلعت **٠**، يعني المسار مش حتمي).
 *
 * الحماية مش شرط «واحد ينفّذ» (الشرط بيتكسر أول تعديل)، لكن **بمفتاح الفاتورة**:
 *  · مجموعة في الرام للنداءات المتزامنة (`inFlight`) — الفرعين بيتنادوا في نفس اللحظة.
 *  · مجموعة محفوظة في التخزين (آخر ٣٠٠ فاتورة) — عشان إعادة التحميل ما تعيدش التطبيق.
 * التسجيل بيحصل **بعد** ما الكتابة تنجح، فلو فشلت الحركة بتتحاول تاني.
 */
const APPLIED_KEY = "stock-applied-invoices-v1";
const APPLIED_MAX = 300;
const inFlight = new Set<string>();

function readApplied(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(APPLIED_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** تبدأ الحركة؟ `false` معناها إنها اتطبقت قبل كده أو ماشية دلوقتي. */
export function stockApplyBegin(invoiceId: string): boolean {
  const id = String(invoiceId ?? "");
  if (!id) return true;
  if (inFlight.has(id)) return false;
  if (readApplied().includes(id)) return false;
  inFlight.add(id);
  return true;
}

/** خلصت؟ بتسجّل المعرّف في التخزين لو نجحت، وبتفكّ القفل في الحالتين. */
export function stockApplyDone(invoiceId: string, ok: boolean): void {
  const id = String(invoiceId ?? "");
  if (!id) return;
  inFlight.delete(id);
  if (!ok) return;
  try {
    const list = readApplied();
    if (list.includes(id)) return;
    localStorage.setItem(APPLIED_KEY, JSON.stringify([...list, id].slice(-APPLIED_MAX)));
  } catch {
    // التخزين رفض: الحماية في الرام شغالة للجلسة دي. مفيش رقم بيتغيّر.
  }
}
