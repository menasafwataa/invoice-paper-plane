import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * **سعر الشراء في الجرد والتصدير من نفس مصدر الشاشة** (٢٩ ديسمبر ٢٠٢٦، مراجع المخزون).
 *
 * `inventory.tsx` كان بيقرا `p.cost_price` الخام في «قيمته مش محسوبة» وفي ملخص ما قبل الاعتماد،
 * والإجمالي فوقهم بياخد آخر سعر شراء من فاتورة الشراء (`shownPurchaseCost`). فالصنف اللي
 * `cost_price = 0` وليه فاتورة شراء: قيمته **محسوبة** في الإجمالي، والشاشة تقول «قيمته مش محسوبة»،
 * والورق يطبع ٠ — والمندوب يعدّ ويشوف فرق من غير فلوس. ونفس العمود في `products.tsx` بيصدّر رقمًا
 * ناقصًا للمحاسب.
 *
 * حارس على المصدر: التلات شاشات بتاخد القيمة من `shownPurchaseCost(...).value`، ومفيش `cost_price`
 * خام في مسار القيمة.
 */
const inventory = readFileSync("src/routes/_authenticated/inventory.tsx", "utf8");
const products = readFileSync("src/routes/_authenticated/products.tsx", "utf8");

describe("سعر الشراء — مصدر واحد", () => {
  it("الجرد بيستخدم shownPurchaseCost في القيمة", () => {
    expect(inventory).toContain("shownPurchaseCost");
    expect(inventory).toMatch(/shownPurchaseCost\(p, invoiceCosts\.data\)\.value/);
  });

  it("تصدير الأصناف بياخد نفس القيمة مش cost_price الخام", () => {
    expect(products).toContain("shownPurchaseCost(p, invoiceCosts.data).value");
    expect(products).not.toMatch(/\[p\.name, p\.code \?\? "", p\.unit, Number\(p\.cost_price\)/);
  });

  it("نافذة «الصنف فيه بضاعة» بتقيّم بنفس المصدر", () => {
    expect(products).toMatch(/shownPurchaseCost\(stockedDelete, invoiceCosts\.data\)\.value/);
  });
});
