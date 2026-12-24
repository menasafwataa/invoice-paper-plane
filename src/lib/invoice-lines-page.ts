/**
 * **الفاتورة بتعرض أول ١٠٠ سطر، مش كل البنود** (٢٤ ديسمبر ٢٠٢٦، مينا: شاشة الفاتورة واقفة فاضية).
 *
 * شاشة الفاتورة كانت بترسم سطر لكل بند في الفاتورة. فاتورة مستوردة بآلاف البنود معناها آلاف
 * العناصر في الـDOM على موبايل بذاكرة صغيرة — الشاشة بتقفل أو تفضل فاضية. الرقم المعروض
 * (الإجمالي والخصم والرصيد) لسه محسوب من **كل** البنود؛ اللي بيتحدّد هو عدد السطور المرسومة بس.
 */
export const INVOICE_LINES_PAGE = 100;

/** أول `shown` بند، من غير أي نسخة من القايمة كلها. */
export function visibleLines<T>(items: readonly T[], shown: number): T[] {
  const n = Math.max(0, Math.floor(Number(shown) || 0));
  if (n >= items.length) return items as T[];
  return items.slice(0, n);
}

/** سطر «معروض ١٠٠ من ٤٨٠٠ — عرض الباقي»، أو null لما كل البنود معروضة. */
export function linesShownNote(total: number, shown: number): string | null {
  const all = Math.max(0, Math.floor(Number(total) || 0));
  const n = Math.min(Math.max(0, Math.floor(Number(shown) || 0)), all);
  if (all <= n) return null;
  return `معروض ${n} من ${all} — اعرض الباقي`;
}
