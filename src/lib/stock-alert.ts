import type { Product } from "@/lib/types";
import { stockAlert } from "@/lib/types";

/**
 * **عدّادات المخزون — تعريف واحد للرئيسية والمخزون والتقارير** (٢٦ ديسمبر ٢٠٢٦، بند ٢٧).
 *
 * كان فيه أكتر من عدّاد لنفس الأصناف، وكل واحد بيعدّ حاجة تانية:
 *  - «صنف مخزونه سالب» = الكمية **أقل من صفر**.
 *  - «صنف خلص» = الكمية **صفر بالظبط** — مش «أقل من أو يساوي».
 *  - «وصل حد الطلب» = فيه كمية أكبر من صفر وواقفة عند حد الطلب أو تحته.
 *  - «الرصيد مش متسجل» = صفر على صنف عمره ما اتسجل له رصيد: مش «خلص»، لأنه مش بيتتابع.
 *
 * التعريفات دي كلها في `stockAlert` في `types.ts` — العدّاد هنا بيجمعها بس. أي شاشة بتعرض رقم
 * مخزون بتقرا من هنا (عن طريق `useInventoryRows` في `inventory-source.ts`)، فمستحيل رقمين يختلفوا.
 */
export interface StockAlertCounts {
  /** أصناف مخزونها **سالب** (اتباع أكتر من اللي موجود). */
  negative: number;
  /** أصناف خلصت: الكمية صفر بالظبط. */
  out: number;
  /** أصناف وصلت حد الطلب. */
  low: number;
  /** صفر على صنف عمره ما اتسجل له رصيد — مش «خلص». */
  unrecorded: number;
  /** كل اللي محتاج متابعة = السالب + اللي خلص + حد الطلب + مش متسجل. ده اللي قايمة `?low=1` بتعرضه. */
  attention: number;
  /** عدد الصفوف اللي اتعدّت (بعد استثناء المتوقف وغير المسعّر اللي مالوش رصيد). */
  total: number;
}

export function stockAlertCounts(
  products: Array<Pick<Product, "qty" | "min_qty" | "cost_price"> & { stopped_at?: string | null; qty_recorded?: boolean }>,
): StockAlertCounts {
  const counts: StockAlertCounts = { negative: 0, out: 0, low: 0, unrecorded: 0, attention: 0, total: products.length };
  for (const p of products) {
    const alert = stockAlert(p);
    if (alert === null) continue;
    counts[alert] += 1;
    counts.attention += 1;
  }
  return counts;
}

/** فيه حاجة تستاهل تنبيه؟ (السالب لوحده كفاية — قبل كده البانر ما كانش يظهر لو مفيش «خلص».) */
export const stockAlertTotal = (counts: StockAlertCounts): number => counts.attention;

/** الصنف اللي رصيده تحت الصفر: شارة على الصنف نفسه، مش رقم في سطر بس. */
export function isNegativeStock(p: { qty?: number | null }): boolean {
  return (Number(p.qty) || 0) < 0;
}

/** What is written next to the item itself: «مخزونه سالب», «خلص من المخزون» or «وصل حد الطلب». */
export const stockAlertLabel = (alert: Exclude<ReturnType<typeof stockAlert>, null>): string =>
  alert === "negative"
    ? "مخزونه سالب"
    : alert === "out"
      ? "خلص من المخزون"
      : alert === "unrecorded"
        ? "الرصيد مش متسجل"
        : "وصل حد الطلب";

/**
 * The line above the list: only the part that has a number, and every part when several happened.
 * «1 صنف مخزونه سالب · 1 صنف خلص من المخزون · 2 صنف وصل حد الطلب».
 */
export function stockAlertSentence(
  counts: StockAlertCounts,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const parts: string[] = [];
  if (counts.negative > 0) parts.push(t("{n} صنف مخزونه سالب", { n: counts.negative }));
  if (counts.out > 0) parts.push(t("{n} صنف خلص من المخزون", { n: counts.out }));
  if (counts.low > 0) parts.push(t("{n} صنف وصل حد الطلب", { n: counts.low }));
  if (counts.unrecorded > 0) parts.push(t("{n} صنف رصيده مش متسجل", { n: counts.unrecorded }));
  return parts.join(" · ");
}
