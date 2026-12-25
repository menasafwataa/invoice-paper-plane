/**
 * **مجموع كميات الفاتورة** (٢٥ ديسمبر ٢٠٢٦، vc281 — طلب مينا: «رقم مسلسل وتحت ورقم عدد الأصناف»).
 *
 * تعريف مينا بالحرف: «صنف ١٠ قطع وصنف ٥ قطع يبقى الإجمالي تحت ١٥» — **مجموع الكميات**، مش عدد
 * السطور. والجمع بين وحدات مختلفة (كرتونة + قطعة) مش رقم، فبيرجّع `null` بدل رقم غلط — نفس قاعدة
 * الورق (`totalQtyText` في `share.ts`).
 */
export function totalQtyLabel(items: ReadonlyArray<{ qty?: unknown; unit?: string | null }>): string | null {
  if (!items.length) return null;
  const units = new Set(items.map((it) => String(it.unit ?? "").trim() || "—"));
  if (units.size > 1) return null;
  const total = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  // نفس تنسيق الورق بالحرف (`qtyPaper` في share.ts): ٦ خانات، والأصفار الزايدة بتتشال.
  return String(Number(total.toFixed(6)));
}
