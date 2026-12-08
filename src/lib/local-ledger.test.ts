import { describe, expect, it } from "vitest";
import {
  invoiceStockMovements,
  productDeltas,
  reverseStockMovements,
  transferStockMovements,
  warehouseDeltas,
} from "./local-ledger";
import type { InvoiceItem } from "./types";

const line = (qty: number, factor = 1) => ({ product_id: "p1", qty, unit_factor: factor }) as unknown as InvoiceItem;

/**
 * The signs are the whole point: the same sale must come out of the shelf on every screen, and a
 * delete must put it back. These are the rules the invoice screens, the warehouses screen and the
 * delete share, so they are checked here once.
 */
describe("the device's stock ledger", () => {
  it("takes a sale out of stock and brings a purchase in", () => {
    const sale = invoiceStockMovements({ invoice_type: "cash_sale", warehouse_id: "w1" }, [line(3, 12)]);
    expect(productDeltas(sale).get("p1")).toBe(-36);
    const purchase = invoiceStockMovements({ invoice_type: "purchase", warehouse_id: "w1" }, [line(5)]);
    expect(productDeltas(purchase).get("p1")).toBe(5);
  });

  it("turns a delete into the same movement backwards", () => {
    const sale = invoiceStockMovements({ invoice_type: "credit_sale", warehouse_id: "w1" }, [line(2)]);
    expect(productDeltas(reverseStockMovements(sale)).get("p1")).toBe(2);
  });

  it("moves a transfer out of one warehouse and into the other, and moves nothing overall", () => {
    const movements = transferStockMovements("w1", "w2", "p1", 4);
    const byWarehouse = warehouseDeltas(movements);
    expect(byWarehouse.get("w1:p1")).toBe(-4);
    expect(byWarehouse.get("w2:p1")).toBe(4);
    expect(productDeltas(movements).get("p1")).toBe(0);
  });

  it("leaves an invoice whose warehouse the device does not know out of the per-warehouse figures", () => {
    const movements = invoiceStockMovements({ invoice_type: "cash_sale" }, [line(1)]);
    expect(warehouseDeltas(movements).size).toBe(0);
    expect(productDeltas(movements).get("p1")).toBe(-1);
  });
});
