import { noteScreenCost } from "./screen-cost";

/**
 * **الرسم البطيء بيتفكّ خطوة خطوة** (٢٢ ديسمبر ٢٠٢٦، مينا: «٧ ثواني في شاشة الفاتورة بـ٣ بنود»).
 *
 * القياس اللي على الجهاز بيقول الرسم كله كام، وما بيقولش **فين**. هنا كل خطوة في جسم الشاشة بتسجّل
 * وقتها من اللي قبلها، ولما الرسم يعدّي الحد (٥٠٠ مللي) السطور بتتكتب في نفس سجل قياسات الشاشات
 * اللي مينا بيبعته — فالسطر بيقول: الرسم ٧٠٢٢ مللي · parties ٤٠ · invoices+lines ٦٨٠٠ · ...
 *
 * **ما بيسجّلش ولا بيحسب أي رقم من أرقام البرنامج**: قراءة ساعة بس، وكتابة في سجل القياس.
 */
export const SLOW_RENDER_MS = 500;
const MAX_STEPS = 10;

export interface RenderTrace {
  /** خطوة خلصت: بيسجّل الوقت من اللي قبلها. */
  mark(label: string): void;
  /** آخر الرسم: لو عدّى الحد، السطور بتتكتب في سجل القياسات. */
  flush(totalMs: number): void;
}

function now(): number {
  try {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  } catch {
    return Date.now();
  }
}

export function renderTrace(screen: string): RenderTrace {
  const start = now();
  let last = start;
  const steps: string[] = [];
  return {
    mark(label: string) {
      const at = now();
      steps.push(`${label} ${Math.round(at - last)}`);
      last = at;
      if (steps.length > MAX_STEPS) steps.shift();
    },
    flush(totalMs: number) {
      if (totalMs < SLOW_RENDER_MS || steps.length === 0) return;
      noteScreenCost(screen, `رسم بطيء ${Math.round(totalMs)}ms · ${steps.join(" · ")}`);
    },
  };
}
