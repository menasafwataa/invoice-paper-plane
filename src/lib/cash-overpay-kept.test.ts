import { describe, expect, it } from "vitest";
import { paidFromInput } from "./paid-parts";

/**
 * **الدفع الزايد ما يتقصّش في صمت** (٢٥ ديسمبر ٢٠٢٦).
 *
 * فاتورة بيع ١٠ ج.م وعميل رصيده ٤٠٠ كتب في «المدفوع» ٥٠٠: كان بيتحفظ ١٠، والـ٤٩٠ تختفي من كل
 * حساب. قرار مينا (١٠ ديسمبر ٢٠٢٦، ٢:٢١ م «ايوة»): المدفوع هو اللي اتحصّل، والزيادة تنزل على الرصيد.
 */
describe("المدفوع أكبر من الإجمالي", () => {
  it("بيتحفظ زي ما اتكتب مش مقصوص على الإجمالي", () => {
    expect(paidFromInput({ cashMode: true, total: 10, partsTotal: 0, typed: 500, touched: true })).toBe(500);
  });

  it("النقدي اللي ما اتلمسش لسه مدفوع بالكامل", () => {
    expect(paidFromInput({ cashMode: true, total: 10, partsTotal: 0, typed: 0, touched: false })).toBe(10);
  });

  it("الأقل من الإجمالي بيتحفظ زي ما هو", () => {
    expect(paidFromInput({ cashMode: true, total: 10, partsTotal: 0, typed: 4, touched: true })).toBe(4);
  });
});
