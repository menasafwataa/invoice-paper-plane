import { describe, expect, it } from "vitest";
import { seedReturnLines } from "./return-lines";
import { REQUIRE_RETURN_PRICE, firstLineMissingPrice, linesMissingPrice } from "./return-price-required";

/**
 * سطور المرتجع بتيجي من الفاتورة الأصلية — ونفس المنطق بيستخدمه التعبئة المتأخرة.
 */
const noCost = () => null;

describe("seedReturnLines", () => {
  it("بياخد السعر والخصم ومعامل الوحدة من السطر الأصلي", () => {
    const lines = seedReturnLines(
      {
        invoice_items: [
          { product_id: "p1", product_name: "سكر", unit: "كرتونة", qty: 2, price: 150, discount: 10, unit_factor: 12, unit_cost: 120 },
        ],
      },
      new Map([["p1", 24]]),
      noCost,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]!.price).toBe(150);
    expect(lines[0]!.discount).toBe(10);
    expect(lines[0]!.unit_factor).toBe(12);
    expect(lines[0]!.qty).toBe(2);
    // ٢ × ١٥٠ ناقص ١٠٪
    expect(lines[0]!.total).toBe(270);
  });

  it("الكمية ما تتعديش اللي فاضل للإرجاع", () => {
    const lines = seedReturnLines(
      { invoice_items: [{ product_id: "p1", product_name: "سكر", qty: 5, price: 100, unit_factor: 1 }] },
      new Map([["p1", 2]]),
      noCost,
    );
    expect(lines[0]!.qty).toBe(2);
  });

  it("سطر اترجع كله ما بيتضافش", () => {
    const lines = seedReturnLines(
      { invoice_items: [{ product_id: "p1", product_name: "سكر", qty: 5, price: 100 }] },
      new Map([["p1", 0]]),
      noCost,
    );
    expect(lines).toHaveLength(0);
  });

  it("التكلفة بتتاخد من السطر، ولو مفيش بتتجمد من الكارت", () => {
    const lines = seedReturnLines(
      {
        invoice_items: [
          { product_id: "p1", product_name: "أ", qty: 1, price: 10, unit_cost: 7 },
          { product_id: "p2", product_name: "ب", qty: 1, price: 10 },
        ],
      },
      new Map([["p1", 1], ["p2", 1]]),
      () => 4,
    );
    expect(lines[0]!.unit_cost).toBe(7);
    expect(lines[1]!.unit_cost).toBe(4);
  });

  it("فاتورة أصلية من غير سطور (مستوردة) ما بتعملش سطور", () => {
    expect(seedReturnLines({ invoice_items: [] }, new Map(), noCost)).toHaveLength(0);
    expect(seedReturnLines(null, new Map(), noCost)).toHaveLength(0);
  });
});

describe("سعر ناقص في مرتجع مستقل", () => {
  it("العلم متطفي، فالحفظ ما بيتوقفش", () => {
    expect(REQUIRE_RETURN_PRICE).toBe(false);
  });

  it("السطور اللي سعرها صفر بتتحدد", () => {
    const items = [
      { product_name: "سكر", price: 0 },
      { product_name: "شاي", price: 30 },
      { product_name: "هدية", price: 0, promo_kind: "bonus" },
    ];
    expect(linesMissingPrice(items)).toHaveLength(1);
    expect(firstLineMissingPrice(items)).toBe("سكر");
  });

  it("مفيش سطر ناقص → null", () => {
    expect(firstLineMissingPrice([{ product_name: "شاي", price: 12 }])).toBeNull();
  });
});
