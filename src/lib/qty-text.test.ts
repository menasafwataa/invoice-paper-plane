import { describe, expect, it } from "vitest";
import { qtyText } from "./stocktake";

/**
 * **ممنوع `NaN` في سجل الجرد** (٢١ ديسمبر ٢٠٢٦). السجل الحقيقي عند مينا طبع:
 *   «st:after · اتكتب 0 · الاصيل تشكيلة ٢ج: NaN»
 * بعد فشل القراءة الراجعة. الرقم اللي بيتطبع لازم يكون رقم أو «—».
 */
describe("qtyText", () => {
  it("رقم حقيقي بيطلع زي ما هو", () => {
    expect(qtyText(0)).toBe("0");
    expect(qtyText(-12)).toBe("-12");
    expect(qtyText("61")).toBe("61");
    expect(qtyText(3.5)).toBe("3.5");
  });

  it("قيمة ناقصة أو مش رقم ⇒ «—» مش NaN", () => {
    for (const bad of [undefined, null, "", "abc", Number.NaN, Infinity, -Infinity, {}]) {
      expect(qtyText(bad)).toBe("—");
    }
  });
});
