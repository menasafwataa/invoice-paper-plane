import { normalizeArabicName } from "./party-search";

/**
 * **الطلب أو العرض ممكن ييجي بالاسم بس** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع): سطور الطلبية في الطابور
 * متخزّنة `product_name` من غير `product_id`، والعميل `customer_id: null` مع `customer_name`. أي
 * تحويل بيدوّر بالمعرّف بس بيرجع فاضي — فالبنود بتتلاقى بالاسم المنضّف زي بحث الأصناف.
 */
export function productByName<T extends { id: string; name?: string | null }>(
  products: T[],
  name: string | null | undefined,
): T | undefined {
  const want = normalizeArabicName(String(name ?? ""));
  if (!want) return undefined;
  return products.find((p) => normalizeArabicName(String(p.name ?? "")) === want);
}
