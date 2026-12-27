import { useQuery } from "@tanstack/react-query";
import { purchaseCostsFromLines, purchaseLinesFromDevice } from "./purchase-cost-backfill";

/**
 * سعر الشراء اللي الكارت بيعرضه.
 *
 * **«الشراء: من غير سعر» بعد فاتورة شراء** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧): الكارت كان بيقرا
 * `products.cost_price` بس. السعر بيتكتب على الصنف وقت حفظ فاتورة الشراء، لكن فيه حالات السعر فيها
 * موجود في الفاتورة والصنف لسه صفر: فاتورة مستوردة، أو كتابة الصنف وقعت/اتأجلت، أو فاتورة اتحفظت قبل
 * ما القاعدة دي تتضاف. القاعدة اللي مينا طالبها: **الكارت يقرا آخر سعر شراء من الفواتير** — نفس قاعدة
 * التصليح (`purchase-cost-backfill`): الأحدث بيكسب، صافي بعد خصم السطر، على الوحدة الأساسية، وصفر
 * مش سعر.
 *
 * السعر اللي على الصنف نفسه بيفضل الأول (هو اللي اتكتب من آخر فاتورة، وبيتعدّل بإيد المستخدم)؛
 * الفواتير بتيجي بديل لما يكون الصنف من غير سعر.
 */

export interface ShownPurchaseCost {
  /** السعر المعروض بالوحدة الأساسية؛ صفر معناها «مفيش سعر مسجّل». */
  value: number;
  /** السعر جه من فواتير الشراء مش من كارت الصنف. */
  fromInvoices: boolean;
}

export function shownPurchaseCost(
  product: { id: string; cost_price?: number | string | null },
  fromInvoices?: Map<string, number> | null,
): ShownPurchaseCost {
  const own = Number(product.cost_price) || 0;
  if (own > 0) return { value: own, fromInvoices: false };
  const fromLines = fromInvoices?.get(product.id) ?? 0;
  if (fromLines > 0) return { value: fromLines, fromInvoices: true };
  return { value: 0, fromInvoices: false };
}

/**
 * آخر سعر شراء لكل صنف من فواتير الشراء اللي **على الجهاز** (مش من السيرفر): الشاشة لازم تشتغل
 * أوفلاين، والفواتير ببنودها موجودة على الجهاز أصلًا.
 */
export async function devicePurchaseCosts(): Promise<Map<string, number> | null> {
  const lines = await purchaseLinesFromDevice();
  if (!lines) return null;
  return purchaseCostsFromLines(lines);
}

/** الكاش واحد للشاشة كلها؛ الفواتير ما بتتغيّرش كل ثانية، وإعادة القراءة بعد كل تعديل مش مطلوبة. */
export function useInvoicePurchaseCosts(enabled: boolean) {
  return useQuery({
    queryKey: ["purchase-costs-from-invoices"],
    queryFn: devicePurchaseCosts,
    enabled,
    staleTime: 60_000,
  });
}
