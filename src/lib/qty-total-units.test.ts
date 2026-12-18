import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * كرتونة + قطعة + كيس مش رقم. السطر كان بيجمع الكميات من وحدات مختلفة ويطبع «٧» على فاتورة
 * ٢ كرتونة + ٥ قطع. القاعدة: المجموع بس لو كل البنود بنفس الوحدة، غير كده «—».
 */
describe("مجموع الكميات", () => {
  const src = readFileSync("src/lib/share.ts", "utf8");

  it("دالة واحدة بتحسبه، وبترجّع شرطة للوحدات المختلفة", () => {
    expect(src).toMatch(/function totalQtyText/);
    expect(src).toMatch(/units\.size > 1\) return "—"/);
  });

  it("مفيش جمع خام للكميات في أي مكان تاني في الملف", () => {
    expect(src).not.toMatch(/reduce\(\(s, it\) => s \+ \(Number\(it\.qty\) \|\| 0\), 0\)/);
  });
});
