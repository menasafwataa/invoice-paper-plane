import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";
import { stockAllocation } from "./warehouse-stock";

/**
 * **رقم واحد لسعر الشراء على كل شاشة** (٢٩ ديسمبر ٢٠٢٦، مراجعة المخزون والجرد).
 *
 * `shownPurchaseCost` بترجّع آخر سعر شراء من فاتورة الشراء لما `cost_price` على الصنف يبقى صفر
 * (٢٨٢ صنف عند مينا كده). أي مكان بيقرا `cost_price` الخام بيتناقض مع الإجمالي اللي جنبه على نفس
 * الشاشة: الشاشة تقول «قيمته مش محسوبة» والقيمة محسوبة، أو الورق يطبع ٠٫٠٠ والسطر في الشاشة ٤٠.
 *
 * التستات دي بتقرا المصدر (زي `quote-save-not-stock.test.ts`) عشان تمنع رجوع المسار التاني.
 */
const read = (path: string) => stripComments(readFileSync(resolve(process.cwd(), path), "utf8"));

const INVENTORY = read("src/routes/_authenticated/inventory.tsx");
const PRODUCTS = read("src/routes/_authenticated/products.tsx");
const WAREHOUSES = read("src/routes/_authenticated/warehouses.tsx");
const REPRICE = read("src/lib/invoice-reprice.ts");
const NEW_INVOICE = read("src/routes/_authenticated/new-invoice.tsx");

describe("سعر الشراء من مصدر واحد", () => {
  it("شاشة المخزون: العدّاد والورق يقراوا shownPurchaseCost مش cost_price", () => {
    expect(INVENTORY).toContain("shownPurchaseCost(p, invoiceCosts.data).value");
    expect(INVENTORY).not.toContain("Number(p.qty) > 0 && !(Number(p.cost_price) > 0)");
    expect(INVENTORY).not.toContain("cost: Number(p.cost_price)");
  });

  it("كارت الصنف في المخزون بيعرض نفس التكلفة", () => {
    expect(INVENTORY).not.toContain("<Money value={p.cost_price}");
  });

  it("إكسل المخزون بيصدّر نفس السعر", () => {
    expect(INVENTORY).not.toContain("Number(p.qty) * Number(p.cost_price)");
  });

  it("شاشة الجرد: قيمة الفرق بتقرا نفس المصدر", () => {
    expect(INVENTORY).not.toContain("costPrice: Number(p.cost_price)");
  });

  it("الأصناف: الإكسل ونافذة «فيه بضاعة» بيصدّروا نفس السعر", () => {
    expect(PRODUCTS).not.toContain("Number(p.cost_price), Number(p.sale_price)");
    expect(PRODUCTS).not.toContain("qty * Number(p.cost_price)");
  });

  it("الأصناف: سطر «من غير سعر شراء» بيظهر بس لو مفيش سعر في أي مصدر", () => {
    expect(PRODUCTS).not.toContain("list.some((p) => !(Number(p.cost_price) > 0))");
  });

  it("الأصناف: خانة السعر بتقول الوحدة (قطعة/كرتونة) عشان التكلفة ما تتكتبش بوحدة غلط", () => {
    expect(PRODUCTS).toContain('t("لكل {u}"');
  });

  it("المخازن: قيمة «غير مخصّص لمخزن» بنفس سعر الكروت", () => {
    expect(WAREHOUSES).not.toContain("Math.abs(allocation.value)");
    expect(WAREHOUSES).toContain("allocationValue");
  });
});

describe("التحويل بيقيس على رقم الشاشة", () => {
  it("شاشة المخازن بتقرا نفس مصدر الرصيد اللي شاشة المخزون بتقرا منه", () => {
    expect(WAREHOUSES).toContain("useProductsWithPending()");
    expect(WAREHOUSES).not.toContain("const { data: products = [] } = useQuery(productsQuery());");
  });
});

describe("سطر الكرتونة بيتسعّر بسعر وحدته", () => {
  it("إعادة التسعير بتاخد السطر مع الصنف", () => {
    expect(REPRICE).toContain("next: (productId: string, item: T)");
    expect(REPRICE).toContain("next(it.product_id, it)");
    expect(NEW_INVOICE).toMatch(/autoUnitPrice\(p( as never)?,/);
  });
});

describe("تعديل الكمية بيسيب سطر في السجل", () => {
  it("حفظ الصنف بيكتب حركة «تعديل كمية» لما الكمية تتغيّر", () => {
    expect(PRODUCTS).toContain('op: "stock_movement"');
    expect(PRODUCTS).toContain('kind: "manual"');
  });
});

describe("stockAllocation: الكميات", () => {
  const products = [
    { id: "p1", qty: 90, cost_price: 0 },
    { id: "p2", qty: 0, cost_price: 5 },
  ];
  it("الفرق = الحقيقة − اللي في المخازن، وبيتقال لوحده", () => {
    const out = stockAllocation(products, [
      { product_id: "p1", qty: 58 },
      { product_id: "p1", qty: 42 },
    ]);
    expect(out.lines).toEqual([{ product_id: "p1", qty: -10 }]);
    expect(out.over).toBe(true);
    expect(out.truthQty).toBe(90);
    expect(out.allocatedQty).toBe(100);
  });

  it("المخازن أقل من الحقيقة ⇒ سطر موجب، ومفيش over", () => {
    const out = stockAllocation(products, [{ product_id: "p1", qty: 80 }]);
    expect(out.lines).toEqual([{ product_id: "p1", qty: 10 }]);
    expect(out.over).toBe(false);
  });
});
