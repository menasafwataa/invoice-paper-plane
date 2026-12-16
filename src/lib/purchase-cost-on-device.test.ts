import { describe, expect, it } from "vitest";
import { applyPendingStock, pendingPurchaseCosts } from "./pending";
import type { Product } from "./types";

/**
 * سعر الشراء على كارت الصنف لازم يتغيّر مع فاتورة الشراء — على الجهاز، مش على السيرفر بس.
 *
 * مينا، ١٦ ديسمبر: «فواتير الشراء ليه مش بتسمع في سعر الشراء في الأصناف وبتبين انها بدون سعر أو سعر
 * قديم مكتوب» — صنف «بطاطس فارم ٢.٥» عليه فاتورة شراء اتحفظت الصبح، وكارت الصنف لسه بسعره القديم.
 *
 * السبب: كل فاتورة جديدة بتتحفظ على الجهاز الأول (new-invoice.tsx:2122)، والجهاز كان بيطبّق من
 * الفاتورة المعلّقة **الكمية بس** (applyPendingStock) ومش بيلمس `cost_price`. فالكارت يفضل قديم لحد ما
 * ليستة الأصناف تترجع من السيرفر بنجاح — ولو الفاتورة لسه في الطابور يفضل قديم لأجل غير مسمى.
 *
 * القاعدة اللي بنمشي عليها هي قاعدة السيرفر بالحرف (`_write_invoice_items`): نوع `purchase` وسعر بند
 * فوق الصفر → `cost_price = price / unit_factor`. مرتجع الشراء ما بيغيّرش التكلفة.
 */

const product = (id: string, cost: number, qty = 0) =>
  ({ id, name: id, code: null, unit: "قطعة", cost_price: cost, sale_price: 0, qty, min_qty: 0, created_at: "" }) as Product;

const purchase = (created: string, items: Array<{ product_id: string; qty: number; price: number; unit_factor?: number }>) =>
  ({ invoice_type: "purchase", created_at: created, invoice_items: items.map((i) => ({ ...i, unit_factor: i.unit_factor ?? 1, total: i.qty * i.price })) }) as never;

const purchaseReturn = (created: string, items: Array<{ product_id: string; qty: number; price: number }>) =>
  ({ invoice_type: "purchase_return", created_at: created, invoice_items: items.map((i) => ({ ...i, unit_factor: 1, total: i.qty * i.price })) }) as never;

describe("فاتورة الشراء المعلّقة بتحدّث سعر الصنف على الجهاز", () => {
  it("صنف بسعر قديم + فاتورة شراء بسعر جديد → الكارت بياخد الجديد فوراً", () => {
    const [after] = applyPendingStock([product("p1", 100, 10)], [purchase("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 5, price: 120 }])]);
    expect(after!.cost_price).toBe(120);
    // والكمية زي ما هي بتتطبّق كمان
    expect(after!.qty).toBe(15);
  });

  it("بند بالكرتونة: التكلفة للوحدة الأساسية (سعر ÷ معامل الوحدة)", () => {
    const [after] = applyPendingStock([product("p1", 100)], [purchase("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 2, price: 300, unit_factor: 12 }])]);
    expect(after!.cost_price).toBe(25);
  });

  it("فواتير شراء كتير في الطابور: آخر سعر هو اللي يظهر", () => {
    const [after] = applyPendingStock(
      [product("p1", 100)],
      [
        purchase("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 1, price: 110 }]),
        purchase("2026-12-16T11:00:00Z", [{ product_id: "p1", qty: 1, price: 130 }]),
      ],
    );
    expect(after!.cost_price).toBe(130);
  });

  it("بند بسعر صفر ما بيمسحش السعر القديم", () => {
    const [after] = applyPendingStock([product("p1", 100)], [purchase("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 5, price: 0 }])]);
    expect(after!.cost_price).toBe(100);
  });

  it("مرتجع الشراء ما بيغيّرش التكلفة", () => {
    const [after] = applyPendingStock([product("p1", 100, 4)], [purchaseReturn("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 1, price: 500 }])]);
    expect(after!.cost_price).toBe(100);
    expect(after!.qty).toBe(3);
  });

  it("صنف تاني في نفس الفاتورة ما بيتأثرش", () => {
    const rows = applyPendingStock(
      [product("p1", 100), product("p2", 50)],
      [purchase("2026-12-16T08:00:00Z", [{ product_id: "p1", qty: 1, price: 120 }])],
    );
    expect(rows.find((p) => p.id === "p1")!.cost_price).toBe(120);
    expect(rows.find((p) => p.id === "p2")!.cost_price).toBe(50);
  });

  it("السطور من غير فاتورة شراء ما بتغيّرش حاجة", () => {
    expect(pendingPurchaseCosts([]).size).toBe(0);
    const rows = applyPendingStock([product("p1", 100)], []);
    expect(rows[0]!.cost_price).toBe(100);
  });
});
