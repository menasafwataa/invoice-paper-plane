import { lineTotal } from "@/lib/data";
import { round2 } from "@/lib/format";

/**
 * Adding a line to a draft invoice.
 *
 * Two ways reach the table: tapping the item he typed (one line, quantity 1, the price the item
 * opens on) and «اضف» after he typed quantity and price himself. Both land here, so the two paths
 * cannot drift — the same product still adds to its own line instead of making a second one.
 */

type Row = {
  product_id: string | null;
  product_name: string;
  qty: number;
  price: number;
  discount?: number | null;
};

/** The row already in the draft that this line belongs to, if any. */
function sameLine<T extends Row>(items: T[], line: Row): T | undefined {
  if (line.product_id) return items.find((it) => it.product_id === line.product_id);
  const name = line.product_name.trim().toLowerCase();
  return items.find((it) => !it.product_id && it.product_name.trim().toLowerCase() === name);
}

/**
 * The draft with this line in it. A product already on the invoice takes the extra quantity at the
 * price that line already carries; a new one arrives as its own row.
 *
 * `cap` is the most this line may carry, in the line's own unit. On a return it is what is still
 * returnable of the original sale, so tapping «اضف» twice for the same item cannot hand back more
 * than the customer bought — the line stops at the cap instead of doubling the return.
 */
export function mergeAddedLine<T extends Row>(items: T[], line: T, cap?: number): T[] {
  /**
   * **سطر بصفر قطعة مش سطر** (٢٥ ديسمبر ٢٠٢٦، القياس: دوسة واحدة على «ضيف» طلعت «القطع ٠»).
   *
   * أي مسار بيوصل هنا بكمية صفر أو سالبة (خانة فاضية، حالة React لسه ما اتزامنتش، معامل وحدة
   * ناقص) بيتحوّل لسطر بكمية ١ — نفس اللي بيحصل لما تكون الخانة فاضية. الحاجز في مكان واحد: كل
   * السطور بتدخل الجدول من هنا، فالضمان مش مشروط بمسار معيّن.
   */
  const askedQty = Number(line.qty);
  if (!(askedQty > 0)) line = { ...line, qty: 1, total: lineTotal(1, Number(line.price), Number(line.discount) || 0) };
  const same = sameLine(items, line);
  if (!same) {
    if (cap === undefined) return [...items, line];
    const capped = round2(Math.min(Number(line.qty), cap));
    if (capped === Number(line.qty)) return [...items, line];
    return [
      {
        ...line,
        qty: capped,
        total: lineTotal(capped, Number(line.price), Number(line.discount) || 0),
      },
    ];
  }
  const wanted = round2(Number(same.qty) + Number(line.qty));
  const qty = cap === undefined ? wanted : round2(Math.min(wanted, cap));
  return items.map((it) =>
    it === same ? { ...it, qty, total: lineTotal(qty, Number(it.price), Number(it.discount) || 0) } : it,
  );
}
