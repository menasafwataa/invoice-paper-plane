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
 */
export function mergeAddedLine<T extends Row>(items: T[], line: T): T[] {
  const same = sameLine(items, line);
  if (!same) return [...items, line];
  const qty = round2(Number(same.qty) + Number(line.qty));
  return items.map((it) =>
    it === same ? { ...it, qty, total: lineTotal(qty, Number(it.price), Number(it.discount) || 0) } : it,
  );
}
