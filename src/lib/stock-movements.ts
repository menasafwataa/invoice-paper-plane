/**
 * The line a stock change leaves behind.
 *
 * A count and a hand-typed quantity change the number on the item without leaving anything anywhere,
 * so «حركة الصنف» had to guess the opening balance from the current quantity minus the movements it
 * knows about - and any manual change showed up as a difference with no reason written next to it.
 *
 * One row per change, written where the change is written. The row is built here so the two places
 * that write it cannot drift apart, and so the rule that its own numbers add up is testable.
 */
export type StockMovementKind = "count" | "manual" | "opening" | "import";

export interface StockMovementRow {
  product_id: string;
  qty_before: number;
  qty_after: number;
  delta: number;
  kind: StockMovementKind;
  note: string | null;
  reference: string | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** A row for a change, or null when the quantity did not move: a log full of zeroes is noise. */
export function movementRow(input: {
  productId: string;
  before: number;
  after: number;
  kind: StockMovementKind;
  note?: string | null;
  reference?: string | null;
}): StockMovementRow | null {
  const before = round3(Number(input.before) || 0);
  const after = round3(Number(input.after) || 0);
  if (before === after) return null;
  return {
    product_id: input.productId,
    qty_before: before,
    qty_after: after,
    // The difference is the two numbers, always: the database refuses a row where it is not.
    delta: round3(after - before),
    kind: input.kind,
    note: input.note ?? null,
    reference: input.reference ?? null,
  };
}

/** The rows a count leaves: one per item whose counted quantity differs from what it was. */
export function countRows(
  changes: Array<{ productId: string; before: number; after: number }>,
  reference: string | null,
): StockMovementRow[] {
  return changes
    .map((c) => movementRow({ productId: c.productId, before: c.before, after: c.after, kind: "count", reference }))
    .filter((r): r is StockMovementRow => r !== null);
}

/**
 * The part of a difference the log explains, and the part it does not.
 *
 * The screen used to show one vague line - «تسوية / تعديل يدوي / رصيد أول المدة» - for everything
 * that no invoice or transfer accounted for. With a log, each of those changes is its own line, and
 * the vague line shrinks to what is still unexplained: nothing, on a device that logged it all, and
 * the old line unchanged for history recorded before the log existed.
 */
export function loggedDelta(rows: Array<{ delta: number }>): number {
  return round3(rows.reduce((sum, r) => sum + (Number(r.delta) || 0), 0));
}

export function adjustmentAfterLog(unexplained: number, rows: Array<{ delta: number }>): number {
  return round3(round3(unexplained) - loggedDelta(rows));
}
