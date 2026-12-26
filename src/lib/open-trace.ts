import { traceOn } from "./trace-flag";
/**
 * **تتبّع زمني لمسار الفتح** (٢٥ ديسمبر ٢٠٢٦، vc282 — طلب مينا: «أول ما بيفتح بياخد وقت طويل»).
 *
 * من غير قياس مفيش إصلاح: أي انتظار على مسار الفتح لازم يبان بالأرقام. التتبّع بيتفعّل بكلمة
 * `?trace=open` في الرابط بس — من غيرها مفيش أي شغل ومفيش أي أثر (سطر واحد في الذاكرة).
 *
 * الاستخدام: افتح البرنامج بـ`?trace=open`، وبعد ما الشاشة تظهر اكتب في الكونسول `__openTrace`.
 */
/**
 * **وقت كل نداء، مش وقت التحميل** (٢٥ ديسمبر ٢٠٢٦): نفس عيب `?trace=order` و`?trace=number`.
 * التفاصيل في `trace-flag.ts`.
 */
const enabled = (): boolean => traceOn("open");

type Mark = { step: string; ms: number; extra?: string | undefined };
const marks: Mark[] = [];
const t0 = enabled() && typeof performance !== "undefined" ? performance.now() : 0;

export function openTraceEnabled(): boolean {
  return enabled();
}

/** سجّل خطوة على مسار الفتح. من غير `?trace=open` الدالة بترجع فورًا. */
export function traceOpen(step: string, extra?: string): void {
  if (!enabled()) return;
  const ms = Math.round(performance.now() - t0);
  marks.push({ step, ms, extra });
  (window as unknown as { __openTrace?: Mark[] }).__openTrace = marks;
  // ونسخة على الجهاز: الشاشة بتقراها بعد التنقّل، ومينا بيصوّرها.
  try {
    localStorage.setItem("open-trace:v1", JSON.stringify(marks.slice(-MAX_MARKS)));
  } catch {
    /* المخزن مقفول: الكونسول كفاية */
  }
}

/** الوقت من بداية التتبّع بالمللي — لقياس مدة خطوة واحدة. */
export function traceNow(): number {
  return enabled() ? performance.now() : 0;
}

/** سجّل مدة خطوة ابتدت في `start` (ناتج `traceNow`). */
export function traceSince(step: string, start: number, extra?: string): void {
  if (!enabled()) return;
  traceOpen(step, `${Math.round(performance.now() - start)}ms${extra ? ` · ${extra}` : ""}`);
}

/**
 * **الأرقام على شاشة، مش في الكونسول** (٢٦ ديسمبر ٢٠٢٦، قياس vc396: الفتح ١٣ ثانية).
 *
 * مينا على موبايله ما بيفتحش كونسول. الأرقام بتتحفظ في الجهاز مع كل خطوة، وشاشة القياس
 * (`<OpenTracePanel/>`) بتقراها وبتعرضها بالعربي — يفتح البرنامج بـ`?trace=open`، يبعت صورة، وخلاص.
 */
const STORE = "open-trace:v1";
const MAX_MARKS = 60;

export interface OpenTraceMark {
  step: string;
  ms: number;
  extra?: string;
}

/** قراءة الأرقام من الجهاز (لو الجهاز قفل أو المخزن مش متاح، بنرجع اللي في الذاكرة). */
export function openTraceMarks(): OpenTraceMark[] {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      const saved = JSON.parse(raw) as OpenTraceMark[];
      if (Array.isArray(saved) && saved.length) return saved;
    }
  } catch {
    /* مخزن مقفول: الذاكرة كفاية */
  }
  return marks;
}

export function clearOpenTrace(): void {
  marks.length = 0;
  try {
    localStorage.removeItem(STORE);
  } catch {
    /* مفيش حاجة نعملها */
  }
}
