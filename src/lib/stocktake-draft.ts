/**
 * مسودة الجرد اللي على الشاشة.
 *
 * الجرد بيتعمل في المحل، والواحد بيسيب الشاشة يجيب حاجة أو يبص على صنف تاني — ولما يرجع كان
 * بيلاقي كل اللي كتبه ضاع (الشاشة بترجع لوضعها العادي من غير تحذير). المسودة بتتحفظ على الجهاز
 * لكل مستخدم، وبتترجع لما يفتح الشاشة تاني، وبتتمسح بس لما يعتمد الجرد.
 */
export interface StocktakeDraft {
  counts: Record<string, number>;
  bases: Record<string, number>;
  /**
   * الوحدة اللي كل صنف اتعدّ بيها. من غيرها المسودة كانت بترجع الكميات وتحسبها بالوحدة الأساسية:
   * اللي عدّ ٣ كراتين (٣٦ قطعة) يلاقي الخانة مكتوب فيها ٣٦ وهو شايف «قطعة»، ولو عدّل الرقم بيتحسب
   * قطع مش كراتين (١٩ ديسمبر ٢٠٢٦).
   */
  units: Record<string, CountUnit>;
  at: number;
}

import type { CountUnit } from "./stocktake";

const key = (userId: string) => `stocktake-draft-v1:${userId}`;

export function saveStocktakeDraft(
  userId: string,
  counts: Record<string, number>,
  bases: Record<string, number>,
  units: Record<string, CountUnit> = {},
): void {
  if (!userId) return;
  try {
    if (Object.keys(counts).length === 0) {
      localStorage.removeItem(key(userId));
      return;
    }
    const draft: StocktakeDraft = { counts, bases, units, at: Date.now() };
    localStorage.setItem(key(userId), JSON.stringify(draft));
  } catch {
    /* التخزين رفض: الجرد بيكمل على الشاشة زي ما هو */
  }
}

export function readStocktakeDraft(userId: string): StocktakeDraft | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return null;
    const d = JSON.parse(raw) as StocktakeDraft;
    if (!d || typeof d !== "object" || !d.counts || typeof d.counts !== "object") return null;
    // مسودة قديمة (قبل ما الوحدة تتخزن): الكميات كلها بالوحدة الأساسية زي ما كانت.
    return { ...d, units: d.units && typeof d.units === "object" ? d.units : {} };
  } catch {
    return null;
  }
}

export function clearStocktakeDraft(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(key(userId));
  } catch {
    /* مفيش حاجة تتمسح */
  }
}
