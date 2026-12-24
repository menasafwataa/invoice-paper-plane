import type { Product } from "@/lib/types";
import { stockAlert } from "@/lib/types";

/** How many items ran out, and how many only reached their reorder limit. */
export interface StockAlertCounts {
  out: number;
  low: number;
  /**
   * أصناف مخزونها **سالب** (اتباع أكتر من اللي موجود).
   *
   * القرار (٢٠ ديسمبر ٢٠٢٦): البيع يعدّي عادي — البيع الأوفلاين ما يتوقفش — والصنف **يتعلّم**
   * ويظهر، ومايتحطّش CHECK على `product_stock` لأنه هيكسر الطابور. فالتعليم هنا هو الحارس.
   */
  negative: number;
}

export function stockAlertCounts(
  products: Array<Pick<Product, "qty" | "min_qty" | "cost_price">>,
): StockAlertCounts {
  const counts: StockAlertCounts = { out: 0, low: 0, negative: 0 };
  for (const p of products) {
    // **الصنف السالب مش «خلص» كمان** (٢٢ ديسمبر ٢٠٢٦): كان بيتعدّ في الاتنين، فالسطر يقول
    // «١ سالب · ١ خلص» وهو صنف واحد. السالب ليه عدّاده، والخلص والمنخفض ليهم عدّادهم.
    if ((Number(p.qty) || 0) < 0) {
      counts.negative += 1;
      continue;
    }
    const alert = stockAlert(p);
    if (alert === "out") counts.out += 1;
    else if (alert === "low") counts.low += 1;
    // «الرصيد مش متسجل» مش «خلص»: ما بيتعدّش في التنبيه. الصنف اللي مش متتابع ما يستاهلش تحذير.
  }
  return counts;
}

export const stockAlertTotal = (counts: StockAlertCounts): number => counts.out + counts.low;

/** الصنف اللي رصيده تحت الصفر: شارة على الصنف نفسه، مش رقم في سطر بس. */
export function isNegativeStock(p: { qty?: number | null }): boolean {
  return (Number(p.qty) || 0) < 0;
}

/** What is written next to the item itself: «خلص من المخزون» or «وصل حد الطلب». */
export const stockAlertLabel = (alert: "out" | "low" | "unrecorded"): string =>
  alert === "out" ? "خلص من المخزون" : alert === "unrecorded" ? "الرصيد مش متسجل" : "وصل حد الطلب";

/**
 * The line above the list: only the part that has a number, and both parts when both happened.
 * «1 صنف خلص من المخزون · 2 صنف وصل حد الطلب».
 */
export function stockAlertSentence(
  counts: StockAlertCounts,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const parts: string[] = [];
  if (counts.negative > 0) parts.push(t("{n} صنف مخزونه سالب", { n: counts.negative }));
  if (counts.out > 0) parts.push(t("{n} صنف خلص من المخزون", { n: counts.out }));
  if (counts.low > 0) parts.push(t("{n} صنف وصل حد الطلب", { n: counts.low }));
  return parts.join(" · ");
}
