import { describe, expect, it } from "vitest";
import { formatStockQty, unitText } from "./types";

/**
 * **`undefined` على الشاشة** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): صنف في ملف استيراد من غير `unit`
 * كان بيتعرض «المتوفر: 3 undefined».
 */
describe("وحدة الصنف", () => {
  it("الفاضي أو undefined بيبقى «قطعة»", () => {
    expect(unitText(undefined)).toBe("قطعة");
    expect(unitText(null)).toBe("قطعة");
    expect(unitText("")).toBe("قطعة");
    expect(unitText("  ")).toBe("قطعة");
    expect(unitText("undefined")).toBe("قطعة");
    expect(unitText("كرتونة")).toBe("كرتونة");
  });

  it("سطر المخزون ما فيهوش undefined", () => {
    const p = { id: "p1", name: "صنف", qty: 3, unit: undefined } as never;
    const text = formatStockQty(p);
    expect(text).not.toContain("undefined");
    expect(text).toBe("3 قطعة");
  });
});
