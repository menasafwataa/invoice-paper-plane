/**
 * **سجل كتابات المرآة** (٢٧ ديسمبر ٢٠٢٦، الوالد): «الرفض الصامت نفسه لازم يختفي أو يبان. أي كتابة
 * بتترفض لازم تتسجل بسببها (اسم المفتاح وعدد الصفوف قبل/بعد)، مش `console.warn` وخلاص — ده اللي
 * خلّى العيب يعيش ٩ ساعات من غير ما حد يشوفه».
 *
 * سجل صغير (٦٠ حدث) في التخزين المحلي: مين المفتاح، ليه ما اتكتبش، وعدد الصفوف قبل/بعد.
 */
export interface MirrorEvent {
  at: number;
  name: string;
  /**
   * `items` (عدّاد بنود عند نقطة معيّنة — ٢٨ ديسمبر ٢٠٢٦: عدد البنود وقت الطابور ووقت التطبيق، عشان
   * نعرف البنود ضاعت قبل الحفظ ولا بعده) ·
   * `shorter` (الكتابة أقصر من اللي على الجهاز) · `threw` (الكتابة رمت) · `allowed-shrink` (حذف
   * حقيقي) · `merge-shorter` (كتابة أقصر اتضمّت للمخزَّن بالمعرّف، مفيش صف ضاع — ٢٨ ديسمبر ٢٠٢٦) ·
   * `header-only` (فاتورة مالهاش بنود، واتكتب راسها بس عشان تفتح — ٢٩ ديسمبر ٢٠٢٦).
   */
  reason: "shorter" | "threw" | "allowed-shrink" | "merge-shorter" | "items" | "header-only";
  before?: number;
  after?: number;
  detail?: string;
}

export const MIRROR_LOG_KEY = "mirror-log-v1";
const MAX_EVENTS = 60;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readMirrorLog(): MirrorEvent[] {
  try {
    const raw = store()?.getItem(MIRROR_LOG_KEY);
    const parsed = raw ? (JSON.parse(raw) as MirrorEvent[]) : [];
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e.at === "number" && typeof e.name === "string") : [];
  } catch {
    return [];
  }
}

export function noteMirrorEvent(event: Omit<MirrorEvent, "at"> & { at?: number }): void {
  const s = store();
  if (!s) return;
  try {
    const next = [...readMirrorLog(), { ...event, at: event.at ?? Date.now() }];
    s.setItem(MIRROR_LOG_KEY, JSON.stringify(next.slice(-MAX_EVENTS)));
  } catch {
    return;
  }
}

/** عدد صفوف القايمة لو الحقل مصفوفة — للأرقام اللي بتتسجل قبل/بعد. */
export function rowCountOf(data: unknown): number | undefined {
  return Array.isArray(data) ? data.length : undefined;
}
