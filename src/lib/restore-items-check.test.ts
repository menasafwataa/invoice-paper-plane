import { describe, expect, it } from "vitest";
import { itemsCoverage, itemsCoverageLine } from "./restore-items-check";

/**
 * **فحص البنود قبل الاستعادة** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الأرقام هنا من ملف ١١ ديسمبر الحقيقي: ١٠٬٦٦٧ فاتورة، ٥٬٨٢٧ بند، و٩٬٦٨٦ فاتورة من غير بنود.
 */
const inv = (id: string) => ({ id });
const line = (invoice_id: string) => ({ invoice_id });

describe("itemsCoverage", () => {
  it("ملف ناقص البنود: الرقم الناقص والفواتير الفاضية", () => {
    const c = itemsCoverage({
      _meta: { items_expected: 6000 },
      invoices: [inv("a"), inv("b"), inv("c")],
      invoice_items: [line("a"), line("a"), line("a")],
    });
    expect(c.expected).toBe(6000);
    expect(c.inFile).toBe(3);
    expect(c.missing).toBe(5997);
    expect(c.invoices).toBe(3);
    expect(c.invoicesWithoutItems).toBe(2);
    expect(c.ok).toBe(false);
    expect(itemsCoverageLine(c)).toContain("5997");
    expect(itemsCoverageLine(c)).toContain("2");
  });

  it("ملف كامل: المتوقع = اللي في الملف وكل فاتورة ببنودها", () => {
    const c = itemsCoverage({
      _meta: { items_expected: 2 },
      invoices: [inv("a"), inv("b")],
      invoice_items: [line("a"), line("b")],
    });
    expect(c.ok).toBe(true);
    expect(c.missing).toBe(0);
    expect(itemsCoverageLine(c)).toContain("2");
  });

  it("ملف قديم مش بيقول المتوقع: الحكم من الفواتير اللي من غير بنود", () => {
    const c = itemsCoverage({
      invoices: [inv("a"), inv("b"), inv("c"), inv("d")],
      invoice_items: [line("a")],
    });
    expect(c.expected).toBeNull();
    expect(c.invoicesWithoutItems).toBe(3);
    expect(c.ok).toBe(false);
    const text = itemsCoverageLine(c);
    expect(text).toContain("3");
    expect(text).toContain("4");
  });

  it("المتوقع أقل من اللي في الملف مش «ناقص بالسالب»", () => {
    const c = itemsCoverage({
      _meta: { items_expected: 1 },
      invoices: [inv("a")],
      invoice_items: [line("a"), line("a")],
    });
    expect(c.missing).toBe(0);
    expect(c.ok).toBe(true);
  });

  it("ملف فاضي: مفيش فواتير يعني مفيش بنود ناقصة", () => {
    const c = itemsCoverage({});
    expect(c.inFile).toBe(0);
    expect(c.invoices).toBe(0);
    expect(c.ok).toBe(true);
  });
});
