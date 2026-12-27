import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inventoryValue } from "./inventory-source";
import { shownPurchaseCost } from "./last-purchase-cost";
import type { Product } from "./types";

/**
 * **سعر الشراء من مصدر واحد** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد: «مسارين لنفس الرقم = عيب مستني يحصل»).
 *
 * كارت الصنف وقيمة المخزون وقيمة المخزن والترتيب «القيمة الأكثر» كلهم بياخدوا السعر من
 * `shownPurchaseCost`: سعر الصنف لو موجود، وإلا آخر سعر شراء من فواتير الشراء. قبل كده القيمة
 * كانت بتقرا `cost_price` خام، فالصنف اللي الكارت بيقول عليه سعر كان بيتقيّم صفر في القيمة.
 */
const p = (o: Record<string, unknown>) => ({ id: "x", name: "صنف", qty: 0, cost_price: 0, sale_price: 0, ...o }) as unknown as Product;

describe("سعر الشراء من مصدر واحد", () => {
  it("صنف سعره صفر وليه فاتورة شراء ⇒ بيتقيّم بسعر الفاتورة، مش صفر", () => {
    const rows = [p({ id: "a", qty: 5, cost_price: 0 })];
    const fromInvoices = new Map([["a", 12]]);
    const v = inventoryValue(rows, fromInvoices);
    expect(v.cost).toBe(60);
    expect(v.uncosted).toBe(0);
    expect(v.uncostedQty).toBe(0);
  });

  it("سعر الصنف نفسه بيكسب على الفاتورة", () => {
    const rows = [p({ id: "a", qty: 2, cost_price: 10 })];
    expect(inventoryValue(rows, new Map([["a", 12]])).cost).toBe(20);
  });

  it("مفيش سعر في أي مصدر ⇒ «مش معروفة»، والعدد والوحدات معلومين", () => {
    const rows = [p({ id: "a", qty: 3, cost_price: 0 }), p({ id: "b", qty: 4, cost_price: 0 })];
    const v = inventoryValue(rows, new Map());
    expect(v.uncosted).toBe(2);
    expect(v.uncostedQty).toBe(7);
    expect(v.cost).toBe(0);
  });

  it("القيمة = الكمية × نفس السعر اللي الكارت بيقراه", () => {
    const rows = [p({ id: "a", qty: 3, cost_price: 0 }), p({ id: "b", qty: 2, cost_price: 7 })];
    const fromInvoices = new Map([["a", 5]]);
    const v = inventoryValue(rows, fromInvoices);
    const expected = rows.reduce((s, r) => s + (Number(r.qty) || 0) * shownPurchaseCost(r, fromInvoices).value, 0);
    expect(v.cost).toBe(expected);
  });

  it("مفيش شاشة بتحسب القيمة من `cost_price` خام لوحدها", () => {
    const files = [
      "src/lib/inventory-source.ts",
      "src/routes/_authenticated/inventory.tsx",
      "src/routes/_authenticated/products.tsx",
      "src/routes/_authenticated/warehouses.tsx",
    ];
    // من جذر المستودع (vitest بيشتغل منه)، مش من `import.meta.url`.
    const read = (f: string) => readFileSync(resolve(process.cwd(), f), "utf8");
    for (const f of files) {
      const src = read(f);
      expect(src, f).not.toMatch(/qty\)?\s*\*\s*\(Number\(\w+\.cost_price\)/);
    }
    expect(read("src/lib/inventory-source.ts")).toContain("shownPurchaseCost");
    expect(read("src/routes/_authenticated/products.tsx")).toContain("shownPurchaseCost(p, fromInvoices)");
    expect(read("src/routes/_authenticated/warehouses.tsx")).toContain("shownPurchaseCost(l.product");
  });
});
