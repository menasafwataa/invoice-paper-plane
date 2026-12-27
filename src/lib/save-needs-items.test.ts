import { describe, expect, it } from "vitest";
import { InvoiceWithoutItemsError, assertInvoiceHasItems } from "./offline-queue";

/**
 * **فاتورة بلا بنود مش بتتحفظ** (٢٧ ديسمبر ٢٠٢٦، مينا: «مش عاوز الكلام ده يحصل تاني»).
 *
 * من نسخته: `L-CS-16726` في الطابور بـ`invoice_items: []` وإجمالي ١٠١٥، و٦٨ من ٨٧ صف `pending`
 * بلا بنود. الحارس ده عند نقطة الكتابة، فمفيش مسار يكتب رأسًا بلا بنود.
 */
describe("الحفظ ذرّي: الرأس والبنود مع بعض", () => {
  it("إجمالي ١٠١٥ وبنود فاضية ⇒ مرفوض", () => {
    expect(() => assertInvoiceHasItems({ total: 1015 }, [])).toThrow(InvoiceWithoutItemsError);
  });

  it("إجمالي ١٠١٥ وبنود موجودة ⇒ بيعدّي", () => {
    expect(() => assertInvoiceHasItems({ total: 1015 }, [{ id: "i1" }])).not.toThrow();
  });

  it("إجمالي صفر وبنود فاضية (مسودة/فاتورة فاضية) ⇒ بيعدّي", () => {
    expect(() => assertInvoiceHasItems({ total: 0 }, [])).not.toThrow();
  });

  it("بنود null مع إجمالي ⇒ مرفوض", () => {
    expect(() => assertInvoiceHasItems({ total: 50 }, null)).toThrow(InvoiceWithoutItemsError);
  });
});
