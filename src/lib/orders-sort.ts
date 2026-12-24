import type { Order } from "./types";

/**
 * **حالة الطلبية وترتيب قايمتها** (٢٤ ديسمبر ٢٠٢٦، طلب مينا: «اللي خلصت بلون واللي لسه بلون واللي
 * اتلغت بلون… وتبقى من فوق»).
 *
 * القاعدة: **الحالة بتحكم الأول** — اللي لسه فوق، وبعده اللي خلص، وفي الآخر اللي اتلغى — وجوه كل
 * مجموعة الترتيب اللي اختاره هو. الدالة هنا نقيّة عشان تتختبر لوحدها بدل ما تتقيس من الشاشة.
 */
export type OrderState = "open" | "done" | "canceled";

/** Done is what conversion produces; cancelled is its own state, never counted as still waiting. */
export const orderState = (o: Order): OrderState =>
  o.status === "canceled" ? "canceled" : o.invoice_id || o.status === "done" ? "done" : "open";

const STATE_RANK: Record<OrderState, number> = { open: 0, done: 1, canceled: 2 };

export type OrderSort = "newest" | "oldest" | "amountDesc" | "amountAsc" | "name";

/** What the order is worth: the sum of its own lines, the figure the row shows. */
export const orderAmount = (o: Order) => (o.items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0);

export function sortOrders(rows: Order[], sort: OrderSort): Order[] {
  const byName = (a: Order, b: Order) => (a.customer_name ?? "").localeCompare(b.customer_name ?? "", "ar");
  const compare = (a: Order, b: Order): number => {
    if (sort === "oldest") return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
    if (sort === "amountDesc") return orderAmount(b) - orderAmount(a) || byName(a, b);
    if (sort === "amountAsc") return orderAmount(a) - orderAmount(b) || byName(a, b);
    if (sort === "name") return byName(a, b);
    return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
  };
  return [...rows].sort((a, b) => STATE_RANK[orderState(a)] - STATE_RANK[orderState(b)] || compare(a, b));
}
