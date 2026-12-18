import { normalizeArabicName } from "./party-search";

/**
 * A name the way the database compares it: trimmed, spaces collapsed, case ignored, and the Arabic
 * letters unified (أ/إ/آ→ا، ى→ي، ة→ه، التشكيل والتطويل مشيلين).
 *
 * **كان بيسيب الحروف زي ما هي**: «أحمد محمود» و«احمد محمود» كانوا اسمين مختلفين عند الحفظ،
 * ونفس الاسمين بيتطابقوا في البحث — يعني عميل مكرر مسموح (١٨ ديسمبر ٢٠٢٦).
 */
export const normName = (s: string | null | undefined): string => normalizeArabicName(s ?? "");

/**
 * Whether another row already carries this name. Asked on the device, at the moment he taps save,
 * so a duplicate is refused before anything is written and he can fix it while he is still there.
 */
export function nameTaken(rows: Array<{ id: string; name: string }>, name: string, exceptId?: string | null): boolean {
  const n = normName(name);
  if (!n) return false;
  return rows.some((r) => r.id !== exceptId && normName(r.name) === n);
}
