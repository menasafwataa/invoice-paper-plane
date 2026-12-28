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
