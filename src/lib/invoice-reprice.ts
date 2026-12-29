import { lineTotal } from "@/lib/data";
import { round2 } from "@/lib/format";

// A customer's price reaching the lines he is about to sell to that customer.
//
// A line's price is filled in three situations: when the item is picked, when the customer is
// chosen, and when a draft is filled from an order (a customer's own order link carries no prices
// at all, so every line arrives at zero). In all three the rule is the same, and the one thing it
// must never do is overwrite a price a person typed.
//
// A price counts as "nobody chose it" when it is zero or exactly the item's own default. Anything
// else is a decision, and it stays.

type Row = {
  product_id: string | null;
  price: number;
  qty?: number;
  discount?: number | null;
};

/** Whether this price is the item's own default rather than a price somebody chose. */
export function isUntouchedPrice(price: number, ownDefault: number): boolean {
  const p = Number(price) || 0;
  if (!(p > 0)) return true;
  return Math.abs(p - (Number(ownDefault) || 0)) < 0.005;
}

/**
 * The same lines with the untouched ones priced at `next`, or the very same array when nothing
 * moves, so an effect that calls it can never loop.
 */
export function repriceUntouchedLines<T extends Row>(
  items: T[],
  /**
   * **السطر نفسه بيتبعت مع الصنف** (٢٩ ديسمبر ٢٠٢٦): السعر اللي بترجّعه `next` سعر **وحدة أساس**،
   * والسطر ممكن يكون مكتوب بالكرتونة (معامل ١٢). من غير السطر، سطر كرتونة سعره صفر (مسودة طلب، أو
   * صنف لسه مالوش سعر) كان بياخد سعر القطعة لما القايمة/العميل يوصلوا — ١٢ ضعف أقل.
   */
  next: (productId: string, item: T) => number | null | undefined,
  ownDefault: (productId: string) => number,
  chosen?: (item: T) => boolean,
  /**
   * **السعر اللي الشاشة نفسها حطّاه على السطر ده** (٢٤ ديسمبر ٢٠٢٦). من غيره، سطر اتسعّر من المورد
   * القديم كان بيتقرا «سعر اختاره هو» — لأن سعر المورد مش سعر كارت الصنف — فمش بيتحدّث لما المورد
   * يتغيّر، والتحسّن كان بيحصل بس لو الصنف اتضاف بعد اختيار المورد.
   */
  autoPrice?: (item: T) => number | null | undefined,
): T[] {
  let changed = false;
  const out = items.map((it) => {
    if (!it.product_id) return it;
    if (chosen?.(it)) return it;
    const auto = autoPrice?.(it);
    const untouched =
      isUntouchedPrice(Number(it.price) || 0, ownDefault(it.product_id)) ||
      (auto !== undefined && auto !== null && Math.abs((Number(it.price) || 0) - (Number(auto) || 0)) < 0.005);
    if (!untouched) return it;
    const price = round2(Number(next(it.product_id, it)) || 0);
    if (!(price > 0) || price === (Number(it.price) || 0)) return it;
    changed = true;
    return {
      ...it,
      price,
      total: lineTotal(Number(it.qty) || 0, price, Number(it.discount) || 0),
    };
  });
  return changed ? out : items;
}
