import { noteScreenCost } from "./screen-cost";

/**
 * **توقيت المسارات اللي بتوقف الشاشة** (٢٢ ديسمبر ٢٠٢٦، مينا: «الحفظ والتعديل والطباعة كلهم بياخدوا وقت»).
 *
 * قياس الرسم بيقول الرسم كام. ده بيقيس **الشغل اللي بيحصل بعد الضغط**: الحفظ، فتح التعديل، والطباعة
 * (تجهيز الورقة · تحويلها لصورة · إرسالها للطابعة). كل مسار بيسجّل خطواته، والسطر بيتكتب في نفس
 * سجل قياسات الشاشات اللي مينا بيبعته — **بس لو المسار عدّى ٥٠٠ مللي**، عشان السجل ما يتمليش.
 *
 * **ما بيسجّلش ولا بيحسب أي رقم من أرقام البرنامج**: قراءة ساعة وكتابة في سجل القياس.
 */
export const SLOW_FLOW_MS = 500;
const MAX_STEPS = 10;

function now(): number {
  try {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  } catch {
    return Date.now();
  }
}

export interface FlowTrace {
  /** خطوة متزامنة خلصت. */
  mark(label: string): void;
  /** خطوة غير متزامنة: بتتنفذ وبيرجع وقتها. */
  time<T>(label: string, run: () => Promise<T> | T): Promise<T>;
  /** آخر المسار: السطر بيتكتب لو عدّى الحد. */
  flush(): void;
}

export function flowTrace(screen: string, label: string, threshold = SLOW_FLOW_MS): FlowTrace {
  const start = now();
  const steps: string[] = [];
  const push = (step: string, ms: number) => {
    steps.push(`${step} ${Math.round(ms)}`);
    if (steps.length > MAX_STEPS) steps.shift();
  };
  return {
    mark(step: string) {
      push(step, 0);
    },
    async time<T>(step: string, run: () => Promise<T> | T): Promise<T> {
      const at = now();
      try {
        return await run();
      } finally {
        push(step, now() - at);
      }
    },
    flush() {
      const total = now() - start;
      if (total < threshold || steps.length === 0) return;
      noteScreenCost(screen, `${label} ${Math.round(total)}ms · ${steps.join(" · ")}`);
    },
  };
}

/** مسار قصير من غير خطوات: الوقت الكلي بس (بيتكتب لو عدّى الحد). */
export async function timed<T>(screen: string, label: string, run: () => Promise<T> | T, threshold = SLOW_FLOW_MS): Promise<T> {
  const at = now();
  try {
    return await run();
  } finally {
    const total = now() - at;
    if (total >= threshold) noteScreenCost(screen, `${label} ${Math.round(total)}ms`);
  }
}
