import { describe, expect, it } from "vitest";
import { inventoryValue } from "./inventory-source";
import type { Product } from "./types";

/**
 * **قيمة المخزون: «مش معروفة بالكامل» مش رقم قاطع** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * صنف عليه رصيد ومفيهوش سعر شراء بيقيّم بصفر — فالرقم يطلع أقل من الحقيقة بلا ما حد يعرف.
 * الرقم الجزئي مفيد، بس لازم يتقال إنه ناقص: كام صنف وكام وحدة.
 */
const p = (o: Record<string, unknown>) =>
  ({ id: "x", name: "صنف", qty: 0, cost_price: 0, sale_price: 0, ...o }) as unknown as Product;

describe("قيمة المخزون المجهولة", () => {
  it("كله مسعّر ⇒ رقم قاطع", () => {
    const v = inventoryValue([p({ id: "a", qty: 3, cost_price: 10, sale_price: 15 }), p({ id: "b", qty: 2, cost_price: 5, sale_price: 8 })]);
    expect(v.cost).toBe(40);
    expect(v.uncosted).toBe(0);
    expect(v.uncostedQty).toBe(0);
  });

  it("صنف عليه رصيد بلا تكلفة ⇒ الرقم ناقص، والعدد والكمية معلومين", () => {
    const v = inventoryValue([
      p({ id: "a", qty: 3, cost_price: 10, sale_price: 15 }),
      p({ id: "b", qty: 7, cost_price: 0, sale_price: 8 }),
      p({ id: "c", qty: 4, cost_price: 0, sale_price: 8 }),
    ]);
    expect(v.cost).toBe(30); // الجزئي المعروف
    expect(v.uncosted).toBe(2);
    expect(v.uncostedQty).toBe(11);
  });

  it("صنف بلا رصيد وبلا تكلفة مش «ناقص» — مفيش كمية تتقيّم", () => {
    const v = inventoryValue([p({ id: "a", qty: 3, cost_price: 10 }), p({ id: "z", qty: 0, cost_price: 0 })]);
    expect(v.uncosted).toBe(0);
    expect(v.uncostedQty).toBe(0);
  });
});
