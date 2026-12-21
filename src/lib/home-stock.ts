/**
 * **مصدر كارت المخزون في الرئيسية** (٢١ ديسمبر ٢٠٢٦).
 *
 * الرئيسية كانت بتعدّ الأصناف على كمية الشركة كلها، وشاشة المخزون بتعدّ على الفرع المختار — فكارت
 * فوق يقول «٣ أصناف خلصت» والقايمة تحته ما فيها ولا واحد. الدالة دي بتخلي الاتنين من نفس المصدر.
 *
 * **والأرصدة اللي لسه ما نزلتش مش صفر**: لو الفلتر شغال وأرصدة الفروع مش على الجهاز، بترجع قايمة
 * فاضية (يعني مفيش تنبيه) بدل ما تقول «كل الأصناف خلصت» — نفس قاعدة شاشة المخزون.
 */
export function homeStockSource<P extends { id: string; qty?: number | string | null }>(
  products: P[],
  figures: Map<string, { qty: number }> | null,
  opts: { narrowed: boolean; figuresMissing: boolean },
): P[] {
  if (!opts.narrowed || !figures) return products;
  if (opts.figuresMissing) return [];
  return products.map((p) => ({ ...p, qty: figures.get(p.id)?.qty ?? 0 }));
}
