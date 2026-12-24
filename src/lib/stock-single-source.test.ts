import { describe, expect, it } from "vitest";
import { stockOnHand } from "./stock-single-source";

/**
 * **مصدر واحد للرصيد** (٢٤ ديسمبر ٢٠٢٦، بموافقة مينا). الاختبار ده بيحدد القاعدة قبل التنفيذ:
 * صنف قديم مالهوش حركات → رقمه النهاردة زي ما هو، وحركة جديدة تتطبق مرة واحدة.
 */
const p = (qty: number) => ({ id: "p1", qty }) as never;

describe("الرصيد = أساس + الحركات المسجلة", () => {
  it("صنف مخزّن ٢٠ ومالوش حركات = ٢٠ (رقم النهاردة ما بيتغيّرش)", () => {
    expect(stockOnHand(p(20), [])).toBe(20);
  });

  it("وبعد بيع ٢ جديد = ١٨", () => {
    expect(stockOnHand(p(20), [{ productId: "p1", kind: "invoice", delta: -2 }])).toBe(18);
  });

  it("صنف مخزّن ٢٠ وله حركة افتتاحية ٢٠ = ٢٠ (الأساس مرة واحدة، مش ٤٠)", () => {
    expect(stockOnHand(p(20), [{ productId: "p1", kind: "opening", after: 20 }])).toBe(20);
  });

  it("ونفس الصنف بعد بيع ٢ = ١٨", () => {
    expect(stockOnHand(p(20), [{ productId: "p1", kind: "opening", after: 20 }, { productId: "p1", kind: "invoice", delta: -2 }])).toBe(18);
  });

  it("جرد ١٦ على صنف مالوش حركات = ١٦", () => {
    expect(stockOnHand(p(20), [{ productId: "p1", kind: "count", delta: -4 }])).toBe(16);
  });
});
