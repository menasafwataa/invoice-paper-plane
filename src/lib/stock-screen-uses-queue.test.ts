import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { invoiceStockMovements } from "./local-ledger";
import { applyPendingStock } from "./pending";
import { stockSign } from "./accounting";
import type { Product } from "./types";

/**
 * كمية الصنف على الشاشة لازم تكون واحدة في كل الشاشات، وشاملة اللي في الطابور.
 *
 * شاشة المخزون وشاشة حركة الصنف كانت بتقرا `productsQuery()` الخام — رقم السيرفر — بينما الرئيسية
 * والبيع بيقروا `useProductsWithPending` (اللي بيضيف أثر الفواتير والتحويلات اللي لسه ما اترفعتش).
 * يعني صنف اتباع أوفلاين كان يبان في المخزون أكبر من الحقيقة لحد ما الفاتورة تترفع: رقمين لنفس
 * الصنف في شاشتين (مراجعة حركة المخزون، 16 ديسمبر 2026).
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const product = (id: string, qty: number) => ({ id, name: id, qty, min_qty: 0, unit: "قطعة" }) as unknown as Product;

describe("حركة المخزون: كل الشاشات من نفس المصدر", () => {
  it("شاشة المخزون وشاشة الحركة بيقروا الأصناف شاملة الطابور", () => {
    expect(read("src/routes/_authenticated/inventory.tsx")).toMatch(/useProductsWithPending\(\)/);
    expect(read("src/routes/_authenticated/product-movement.tsx")).toMatch(/useProductsWithPending\(\)/);
  });

  it("إشارات الأنواع الخمسة زي السيرفر", () => {
    expect(stockSign("purchase")).toBe(1);
    expect(stockSign("sale_return")).toBe(1);
    expect(stockSign("cash_sale")).toBe(-1);
    expect(stockSign("credit_sale")).toBe(-1);
    expect(stockSign("purchase_return")).toBe(-1);
  });

  it("فاتورة بيع في الطابور بتنقّص كمية الصنف على الجهاز", () => {
    const pending = [
      {
        id: "i-1",
        invoice_type: "credit_sale",
        warehouse_id: "w1",
        party_id: "c1",
        invoice_items: [{ product_id: "p1", qty: 3, unit_factor: 12 }],
      },
    ] as never;
    const [after] = applyPendingStock([product("p1", 100)], pending as never, []);
    // ٣ كراتين × ١٢ = ٣٦ وحدة
    expect(after!.qty).toBe(64);
    const [m] = invoiceStockMovements({ invoice_type: "credit_sale", warehouse_id: "w1" }, [{ product_id: "p1", qty: 3, unit_factor: 12 }] as never);
    expect(m!.qty).toBe(-36);
  });

  it("مرتجع بيع في الطابور بيرجّع الكمية", () => {
    const pending = [
      { id: "r-1", invoice_type: "sale_return", warehouse_id: "w1", party_id: "c1", invoice_items: [{ product_id: "p1", qty: 2, unit_factor: 1 }] },
    ] as never;
    const [after] = applyPendingStock([product("p1", 10)], pending as never, []);
    expect(after!.qty).toBe(12);
  });
});
