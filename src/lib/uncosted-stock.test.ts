import { describe, expect, it } from "vitest";
import { uncostedItems } from "./accounting";
import type { Invoice, Product } from "./types";

/**
 * **صنف في المخزن بسعر شراء صفر لازم يظهر** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: صنف له رصيد وسعره صفر
 * ومبيعش خالص مش ظاهر في `/uncosted`، لأن الشاشة كانت بتعدّ بنود الفواتير بس).
 */
const product = (id: string, name: string, cost: number, qty: number) =>
  ({ id, name, cost_price: cost, qty, sale_price: 10 } as unknown as Product);

const invoice = (id: string, type: string, items: Array<{ product_id: string; qty: number; total: number }>) =>
  ({
    id,
    invoice_type: type,
    created_at: new Date().toISOString(),
    total: items.reduce((s, i) => s + i.total, 0),
    invoice_items: items.map((i) => ({ ...i, product_name: "صنف", unit_factor: 1 })),
  } as unknown as Invoice);

describe("أصناف في المخزن بدون تكلفة", () => {
  it("بتظهر حتى لو ما اتباعتش", () => {
    const rows = uncostedItems([], [product("p1", "صنف راكد", 0, 12)], "all");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId: "p1", name: "صنف راكد", lines: 0, qty: 12, stockOnly: true });
  });

  it("الصنف اللي له سعر شراء ما بيظهرش", () => {
    expect(uncostedItems([], [product("p2", "صنف متسعّر", 40, 5)], "all")).toHaveLength(0);
  });

  it("الصنف اللي رصيده صفر ما بيظهرش", () => {
    expect(uncostedItems([], [product("p3", "خلص", 0, 0)], "all")).toHaveLength(0);
  });

  it("الصنف اللي له بنود فاتورة ما بيتكررش كصف مخزون", () => {
    const rows = uncostedItems([invoice("i1", "cash_sale", [{ product_id: "p1", qty: 2, total: 20 }])], [product("p1", "صنف", 0, 10)], "all");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.lines).toBe(1);
    expect(rows[0]?.stockOnly).toBeUndefined();
  });
});
