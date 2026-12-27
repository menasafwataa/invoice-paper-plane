import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { devicePurchaseCosts, shownPurchaseCost } from "./last-purchase-cost";

/**
 * **كارت الصنف «الشراء: من غير سعر» بعد فاتورة شراء** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «عملت فاتورة
 * شراء للصنف بسعر شراء، رجعت لـ/products — الكارت لسه بيقول من غير سعر»).
 *
 * الكارت كان بيقرا `products.cost_price` بس، والسعر ممكن يكون في الفاتورة والصنف لسه صفر. القاعدة:
 * آخر سعر شراء من الفواتير، صافي بعد خصم السطر، على الوحدة الأساسية، وصفر مش سعر.
 */
let invoices: Array<Record<string, unknown>> = [];

vi.mock("./read-all", () => ({ readAll: vi.fn(async () => invoices) }));

const purchase = (id: string, createdAt: string, items: Array<Record<string, unknown>>) => ({
  id,
  invoice_type: "purchase",
  created_at: createdAt,
  invoice_items: items,
});

beforeEach(() => {
  invoices = [];
});

describe("آخر سعر شراء من الفواتير", () => {
  it("بياخد السعر من بند فاتورة الشراء اللي على الجهاز", async () => {
    invoices = [
      purchase("i1", "2026-12-20T10:00:00Z", [
        { product_id: "p1", price: 600, unit_factor: 20, discount: 10 },
      ]),
    ];
    const costs = await devicePurchaseCosts();
    // 600 × 0.9 ÷ 20 = 27 للوحدة الأساسية
    expect(costs?.get("p1")).toBe(27);
  });

  it("الأحدث بيكسب، مش الأعلى ولا الأول", async () => {
    invoices = [
      purchase("i1", "2026-12-01T10:00:00Z", [{ product_id: "p1", price: 900, unit_factor: 1 }]),
      purchase("i2", "2026-12-20T10:00:00Z", [{ product_id: "p1", price: 500, unit_factor: 1 }]),
    ];
    const costs = await devicePurchaseCosts();
    expect(costs?.get("p1")).toBe(500);
  });

  it("مرتجع الشراء مش سعر شراء، والبند بسعر صفر مش سعر", async () => {
    invoices = [
      purchase("i1", "2026-12-20T10:00:00Z", [{ product_id: "p1", price: 400, unit_factor: 1 }]),
      {
        id: "i2",
        invoice_type: "purchase_return",
        created_at: "2026-12-25T10:00:00Z",
        invoice_items: [{ product_id: "p1", price: 900, unit_factor: 1 }],
      },
      purchase("i3", "2026-12-26T10:00:00Z", [{ product_id: "p1", price: 0, unit_factor: 1 }]),
    ];
    const costs = await devicePurchaseCosts();
    expect(costs?.get("p1")).toBe(400);
  });

  it("فواتير البيع ما بتسجّلش سعر شراء", async () => {
    invoices = [
      {
        id: "s1",
        invoice_type: "sale",
        created_at: "2026-12-20T10:00:00Z",
        invoice_items: [{ product_id: "p1", price: 100 }],
      },
    ];
    const costs = await devicePurchaseCosts();
    expect(costs?.get("p1")).toBeUndefined();
  });
});

describe("السعر اللي الكارت بيعرضه", () => {
  const fromInvoices = new Map([["p1", 27]]);

  it("سعر الكارت هو الأول لما يكون مسجّل", () => {
    expect(shownPurchaseCost({ id: "p1", cost_price: 40 }, fromInvoices)).toEqual({
      value: 40,
      fromInvoices: false,
    });
  });

  it("صنف من غير سعر: بياخد سعر آخر فاتورة شراء ويقول مصدره", () => {
    expect(shownPurchaseCost({ id: "p1", cost_price: 0 }, fromInvoices)).toEqual({
      value: 27,
      fromInvoices: true,
    });
  });

  it("من غير فاتورة ولا سعر: «مش مسجّل»", () => {
    expect(shownPurchaseCost({ id: "p9", cost_price: 0 }, fromInvoices)).toEqual({
      value: 0,
      fromInvoices: false,
    });
    expect(shownPurchaseCost({ id: "p9", cost_price: null }, null)).toEqual({
      value: 0,
      fromInvoices: false,
    });
  });
});

/** الشاشة نفسها لازم تستخدم القاعدة دي، مش تقرا `cost_price` لوحدها. */
describe("شاشة الأصناف بتقرا الفواتير (من الكود)", () => {
  const SRC = readFileSync(
    resolve(process.cwd(), "src/routes/_authenticated/products.tsx"),
    "utf8",
  );

  it("بتستخدم السعر المعروض من الفواتير", () => {
    expect(SRC).toContain("useInvoicePurchaseCosts(");
    expect(SRC).toContain("shownPurchaseCost(p, invoiceCosts.data)");
  });

  it("الكارت ما بقاش بيقرا cost_price لوحده", () => {
    expect(SRC).not.toContain("Number(p.cost_price) > 0 ? <Money value={p.cost_price}");
  });
});
