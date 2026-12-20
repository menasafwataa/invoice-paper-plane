/**
 * **عدّاد أداء بيتشغّل بكلمة** (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا بيسجّل تجميد أثناء كتابة الفاتورة، ومفيش عندنا بروفايلر على تليفونه. الملف ده بيسجّل قياسات
 * حقيقية على الجهاز لما حد يفتحه بكلمة: `localStorage.setItem("mandoob-perf", "1")`، وبيقفل بـ
 * `removeItem`. التسجيل ما بيعملش حاجة لو الكلمة مش موجودة، ومش بيرسل حاجة لأي مكان.
 */
const KEY = "mandoob-perf";

export function perfOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** قياس واحد: الاسم والوقت بالمللي، ومعلومات عن الحجم اللي اشتغل عليه. */
export function perfLog(name: string, ms: number, info?: Record<string, number | string>): void {
  if (!perfOn()) return;
  try {
    const line = `${new Date().toISOString()} ${name} ${Math.round(ms)}ms${info ? ` ${JSON.stringify(info)}` : ""}`;
    const prev = localStorage.getItem(`${KEY}:log`) ?? "";
    // آخر ٤٠ سطر بس: التخزين على تليفونه مش مكان لسجل بلا نهاية.
    localStorage.setItem(`${KEY}:log`, `${prev}${line}\n`.split("\n").slice(-40).join("\n"));
  } catch {
    /* القياس ما ينفعش يبقى سبب مشكلة */
  }
}

/** غلاف: بيقيس دالة متزامنة ويسجّلها. */
export function timeIt<T>(name: string, fn: () => T, info?: Record<string, number | string>): T {
  if (!perfOn()) return fn();
  const t0 = Date.now();
  try {
    return fn();
  } finally {
    perfLog(name, Date.now() - t0, info);
  }
}

export function readPerfLog(): string {
  try {
    return localStorage.getItem(`${KEY}:log`) ?? "";
  } catch {
    return "";
  }
}
