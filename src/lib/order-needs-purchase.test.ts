import { describe, expect, it } from "vitest";
import { waitingOnStock } from "@/routes/_authenticated/orders";

/**
 * **«محتاج شراء» على صنف متوفر** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع): طلبية ٢ قطعة وصنف مخزونه ٢٠
 * طلعت «محتاج شراء» لأن الصنف كان في الطابور مش في المرآة. بعد ما القايمة بقت `useProductsWithPending`
 * السطر بيقارن بالمخزون الحقيقي.
 */
const line = { id: "l1", product_id: "p1", product_name: "صنف ف", qty: 2, price: 30 } as never;
const product = { id: "p1", name: "صنف ف", qty: 20 } as never;

describe("محتاج شراء", () => {
  it("صنف موجود ومخزونه ٢٠ وسطر ٢ → مش محتاج شراء", () => {
    const byId = new Map([["p1", product]]);
    const byName = new Map([["صنف ف", product]]);
    expect(waitingOnStock(line, byId, byName)).toBe(false);
  });

  it("الصنف مش موجود خالص → محتاج شراء", () => {
    expect(waitingOnStock(line, new Map(), new Map())).toBe(true);
  });

  it("مخزون أقل من السطر → محتاج شراء", () => {
    const low = { id: "p1", name: "صنف ف", qty: 1 } as never;
    expect(waitingOnStock(line, new Map([["p1", low]]), new Map())).toBe(true);
  });
});
