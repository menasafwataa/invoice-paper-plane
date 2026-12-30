import { describe, expect, it } from "vitest";
import { itemsCoverage, itemsCoverageLine } from "./restore-items-check";

/**
 * **عدّاد الاسترجاع ما يتناقضش مع نفسه** (٣٠ ديسمبر ٢٠٢٦، عيب ٣٠: «الملف ناقص **٠** بند: المتوقع
 * 65323 وفيه **65324**» — صفر ناقص وفرق ١ في نفس السطر).
 */
const file = (itemsExpected: number, lines: number, invoices = 3) => ({
  _meta: { items_expected: itemsExpected },
  invoices: Array.from({ length: invoices }, (_, i) => ({ id: `inv-${i}` })),
  invoice_items: Array.from({ length: lines }, (_, i) => ({ invoice_id: `inv-${i % invoices}` })),
});

describe("سطر عدّاد بنود الملف", () => {
  it("الملف فيه أكتر من المتوقع: بيقول زيادة، ومش بيقول «ناقص ٠»", () => {
    // نفس حالة مينا: العدد في الملف أكبر من المتوقع، وفيه فاتورة من غير بنود (فالملف مش «كامل»).
    const line = itemsCoverageLine(
      itemsCoverage({
        _meta: { items_expected: 65323 },
        invoices: [{ id: "a" }, { id: "b" }, { id: "c" }],
        invoice_items: [
          ...Array.from({ length: 65324 }, () => ({ invoice_id: "a" })),
        ],
      }),
    );
    expect(line).not.toContain("ناقص ٠");
    expect(line).toContain("65324");
    expect(line).toContain("65323");
    expect(line).toContain("زيادة");
  });

  it("ناقص فعلاً: بيقول الرقم الناقص", () => {
    const line = itemsCoverageLine(itemsCoverage(file(100, 90)));
    expect(line).toContain("ناقص 10");
  });

  it("العدد مطابق وفيه فاتورة من غير بنود: بيقولها من غير ما يدّعي نقص في العدد", () => {
    const c = itemsCoverage({ _meta: { items_expected: 3 }, invoices: [{ id: "a" }, { id: "b" }], invoice_items: [{ invoice_id: "a" }, { invoice_id: "a" }, { invoice_id: "a" }] });
    const line = itemsCoverageLine(c);
    expect(c.missing).toBe(0);
    expect(c.invoicesWithoutItems).toBe(1);
    expect(line).toContain("1 فاتورة");
    expect(line).not.toContain("ناقص 0");
  });

  it("كامل: الجملة بتقول كامل", () => {
    expect(itemsCoverageLine(itemsCoverage(file(3, 3)))).toContain("البنود كاملة");
  });
});
