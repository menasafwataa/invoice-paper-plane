/**
 * The device's own record of what it has done that the server has not seen yet.
 *
 * An invoice saved with no signal, a transfer between two warehouses, and a delete all move the same
 * things: how much of an item is on a shelf, and what a customer or a supplier owes. When every
 * screen worked that out for itself, the same sale could be counted on one screen and not on
 * another — the defect he hates most. Everything that needs those numbers asks this file, so the
 * answer is the same everywhere and in the same direction.
 *
 * Nothing here talks to the server, and nothing here is a second set of rules: the sign of a
 * movement comes from the same `stockSign` the invoice screens use. The queue is the input; the
 * server is told afterwards.
 */
import { stockSign } from "./accounting";
import type { InvoiceItem, InvoiceType } from "./types";
import type { QueuedWrite } from "./write-queue";

/** What made a movement, so a screen can say why a quantity changed. */
export type StockSource = "invoice" | "transfer" | "invoice_delete";

export interface StockMovement {
  productId: string;
  /** The warehouse it happened in, or null when the device does not know which one. */
  warehouseId: string | null;
  /** In base units: positive brings stock in, negative takes it out. */
  qty: number;
  source: StockSource;
}

const key = (warehouse: string, product: string) => `${warehouse}:${product}`;

/** The stock an invoice moved, signed the way the server signs it. */
export function invoiceStockMovements(
  invoice: { invoice_type: InvoiceType; warehouse_id?: string | null },
  items: InvoiceItem[],
): StockMovement[] {
  const sign = stockSign(invoice.invoice_type);
  const warehouseId = invoice.warehouse_id ?? null;
  return items
    .filter((it) => !!it.product_id)
    .map((it) => ({
      productId: it.product_id as string,
      warehouseId,
      qty: sign * Number(it.qty) * (Number(it.unit_factor) || 1),
      source: "invoice" as const,
    }));
}

/** The same invoice's stock, taken back out again: a delete is the movement with the sign flipped. */
export function reverseStockMovements(movements: StockMovement[]): StockMovement[] {
  return movements.map((m) => ({ ...m, qty: -m.qty, source: "invoice_delete" as const }));
}

/** Both halves of a transfer: out of the source warehouse, into the target. */
export function transferStockMovements(from: string, to: string, productId: string, qty: number): StockMovement[] {
  return [
    { productId, warehouseId: from, qty: -Math.abs(qty), source: "transfer" },
    { productId, warehouseId: to, qty: Math.abs(qty), source: "transfer" },
  ];
}

/** The transfers in the write queue, oldest first, as the movements they already are. */
export function queuedTransferMovements(writes: QueuedWrite[]): StockMovement[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer")
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((w) => transferStockMovements(w.args.from, w.args.to, w.args.productId, w.args.qty));
}

/** The stock reversals of the invoices deleted on the device and not yet removed on the server. */
export function queuedDeleteMovements(writes: QueuedWrite[]): StockMovement[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "invoice_delete" }> => w.op === "invoice_delete")
    .flatMap((w) => w.args.stock ?? []);
}

/** Every movement added up per item, across all warehouses. */
export function productDeltas(movements: StockMovement[]): Map<string, number> {
  const delta = new Map<string, number>();
  for (const m of movements) delta.set(m.productId, (delta.get(m.productId) ?? 0) + m.qty);
  return delta;
}

/** Every movement added up per warehouse and item, keyed `warehouse:product`. */
export function warehouseDeltas(movements: StockMovement[]): Map<string, number> {
  const delta = new Map<string, number>();
  for (const m of movements) {
    if (!m.warehouseId) continue;
    const k = key(m.warehouseId, m.productId);
    delta.set(k, (delta.get(k) ?? 0) + m.qty);
  }
  return delta;
}

/** The key the warehouse map uses, for a screen that needs to look one figure up. */
export const warehouseStockKey = key;
