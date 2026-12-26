import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Product } from "./types";
import { isLowStock } from "./types";
import { inventoryRowsFor } from "./inventory-source";
import { stockAlertCounts } from "./stock-alert";
import type { BranchView } from "./branch-scope";

/**
 * **بند ٢٧: العدّاد والشاشة من رقم واحد** (٢٦ ديسمبر ٢٠٢٦).
 *
 * اللي كان بيحصل على جهاز مينا: الرئيسية تقول «١ صنف مخزونه سالب · ٦٥ صنف خلص»، وشاشة المخزون
 * تقول «٥ سالب» و«٧٣». السبب إن كل شاشة كانت بتبني قايمة المخزون بنفسها وتعرض عدّاد مختلف.
 */

const view = (filtering: boolean): BranchView =>
  ({ branchId: filtering ? "b1" : null, branches: [{ id: "b1", name: "الرئيسي", is_default: true }], filtering, scoped: false, note: null, multi: true }) as unknown as BranchView;

const item = (id: string, qty: number, min_qty = 0, cost_price = 10, extra: Partial<Product> = {}): Product =>
  ({ id, name: id, qty, min_qty, cost_price, sale_price: cost_price * 2, ...extra }) as unknown as Product;

describe("قايمة المخزون: مصدر واحد", () => {
  it("أرصدة الفروع مش على الجهاز: مفيش قايمة ومفيش عدّاد — مش كل صنف صفر", () => {
    const products = [item("a", 5), item("b", 3)];
    const figures = new Map([["a", { qty: 0 }]]);
    const out = inventoryRowsFor(products, figures, view(true), true);
    expect(out.stockUnknown).toBe(true);
    expect(out.rows).toEqual([]);
  });

  it("مع فلتر فرع والأرصدة على الجهاز: الكمية كمية الفرع", () => {
    const products = [item("a", 5), item("b", 3)];
    const figures = new Map([
      ["a", { qty: -38 }],
      ["b", { qty: 0 }],
    ]);
    const out = inventoryRowsFor(products, figures, view(true), false);
    expect(out.stockUnknown).toBe(false);
    expect(out.rows.map((p) => p.qty)).toEqual([-38, 0]);
  });

  it("من غير فلتر فرع: كمية الشركة زي ما هي", () => {
    const products = [item("a", 5)];
    expect(inventoryRowsFor(products, new Map([["a", { qty: 0 }]]), view(false), true).rows).toEqual(products);
  });
});

describe("عدّاد المخزون: سالب < ٠ · خلص = ٠ بالظبط", () => {
  const rows = [
    item("neg", -38), //        سالب
    item("zero", 0), //         خلص
    item("low", 2, 5), //       وصل حد الطلب
    item("ok", 9, 5), //        تمام
    item("unrecorded", 0, 0, 0, { qty_recorded: false } as Partial<Product>), // مش متسجل
    item("stopped", 0, 5, 10, { stopped_at: "2026-12-01" } as Partial<Product>), // متوقف: بره العدّاد
  ];

  it("كل حالة في عدّادها، والسالب مش «خلص»", () => {
    expect(stockAlertCounts(rows)).toEqual({
      negative: 1,
      out: 1,
      low: 1,
      unrecorded: 1,
      attention: 4,
      total: rows.length,
    });
  });

  it("عدد «أصناف منخفضة» = عدد صفوف القايمة اللي بتظهر عند الدوس عليه", () => {
    const counts = stockAlertCounts(rows);
    expect(counts.attention).toBe(rows.filter((p) => isLowStock(p)).length);
  });

  it("نفس القايمة بتدي نفس العدّاد في الشاشتين (مفيش عدّاد بيتحسب من قايمة تانية)", () => {
    const products = [item("neg", -306), item("zero", 0), item("ok", 4)];
    const figures = new Map([
      ["neg", { qty: -306 }],
      ["zero", { qty: 0 }],
      ["ok", { qty: 4 }],
    ]);
    const home = inventoryRowsFor(products, figures, view(true), false).rows;
    const inventory = inventoryRowsFor(products, figures, view(true), false).rows;
    expect(stockAlertCounts(home)).toEqual(stockAlertCounts(inventory));
    expect(stockAlertCounts(home).negative).toBe(1);
    expect(stockAlertCounts(home).out).toBe(1);
  });
});

describe("الشاشتين بتقرا من نفس الدالة (مفيش نسخة تانية من الحساب)", () => {
  const home = readFileSync(new URL("../routes/_authenticated/index.tsx", import.meta.url), "utf8");
  const inventory = readFileSync(new URL("../routes/_authenticated/inventory.tsx", import.meta.url), "utf8");

  it("الرئيسية بتاخد العدّاد من useInventoryRows", () => {
    expect(home).toContain("useInventoryRows(branchView)");
    expect(home).not.toContain("homeStockSource");
    expect(home).not.toContain("stockAlertCounts(");
  });

  it("شاشة المخزون بتاخد القايمة والعدّاد من useInventoryRows", () => {
    expect(inventory).toContain("useInventoryRows(shownView)");
    expect(inventory).not.toContain("stockAlertCounts(");
  });
});
