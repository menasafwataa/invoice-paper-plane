import type { Product } from "@/lib/types";
import { stockAlert } from "@/lib/types";

/** How many items ran out, and how many only reached their reorder limit. */
export interface StockAlertCounts {
  out: number;
  low: number;
}

export function stockAlertCounts(
  products: Array<Pick<Product, "qty" | "min_qty" | "cost_price">>,
): StockAlertCounts {
  const counts: StockAlertCounts = { out: 0, low: 0 };
  for (const p of products) {
    const alert = stockAlert(p);
    if (alert === "out") counts.out += 1;
    else if (alert === "low") counts.low += 1;
  }
  return counts;
}

export const stockAlertTotal = (counts: StockAlertCounts): number => counts.out + counts.low;

/** What is written next to the item itself: «خلص من المخزون» or «وصل حد الطلب». */
export const stockAlertLabel = (alert: "out" | "low"): string =>
  alert === "out" ? "خلص من المخزون" : "وصل حد الطلب";

/**
 * The line above the list: only the part that has a number, and both parts when both happened.
 * «1 صنف خلص من المخزون · 2 صنف وصل حد الطلب».
 */
export function stockAlertSentence(
  counts: StockAlertCounts,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const parts: string[] = [];
  if (counts.out > 0) parts.push(t("{n} صنف خلص من المخزون", { n: counts.out }));
  if (counts.low > 0) parts.push(t("{n} صنف وصل حد الطلب", { n: counts.low }));
  return parts.join(" · ");
}
