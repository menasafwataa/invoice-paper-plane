/**
 * The price a line opens on, in one place, in the order Mena set:
 *
 *   1. the customer's list price, when it is above zero;
 *   2. what this customer last paid for this item;
 *   3. the item's own sale price.
 *
 * A zero in the first two means «not set», never «free». That is what made a zero in a price list
 * dangerous before: it either priced the item at nothing or was skipped without saying so. Selling
 * something for nothing stays an explicit act on the invoice line: type 0 in the price there.
 */
export function openingPrice(args: {
  /** The price this customer's list holds for the item, if any. */
  listPrice?: number | null | undefined;
  /** What this customer last paid for the item, if he ever bought it. */
  lastPaid?: number | null | undefined;
  /** The item's own sale price (or cost, on a purchase). */
  itemPrice?: number | null | undefined;
}): number {
  const above = (value: number | null | undefined): number | null => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return above(args.listPrice) ?? above(args.lastPaid) ?? (Number(args.itemPrice) || 0);
}

/**
 * An order line's opening price. An order is a price quote the customer reads on WhatsApp before
 * anything is invoiced, so it follows the invoice's chain exactly: the customer's list price, then
 * what he last paid for the item, then the item's own price. Two chains would let the quote and the
 * invoice disagree.
 */
export function orderPrice(args: {
  listPrice?: number | null | undefined;
  lastPaid?: number | null | undefined;
  salePrice?: number | null | undefined;
}): number {
  return openingPrice({ listPrice: args.listPrice, lastPaid: args.lastPaid, itemPrice: args.salePrice });
}
