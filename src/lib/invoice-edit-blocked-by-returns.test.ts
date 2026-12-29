import { describe, expect, it } from "vitest";
import { returnsOfInvoice } from "./invoice-edit-save";

/**
 * **فاتورة عليها مرتجع ما تتعدلش — من الجهاز كمان** (٣٠ ديسمبر ٢٠٢٦).
 *
 * السيرفر بيرفض التعديل، وزر «تعديل» بيتخفي لما الشاشة تعرف. اللي كان ناقص: الشاشة بتعرف من
 * قايمة المرتجعات، وأوفلاين القايمة ممكن تكون ناقصة — فالتعديل يتحفظ محليًا ويترفض بعدين ويضيع.
 */
describe("حارس التعديل: الفاتورة اللي عليها مرتجع", () => {
  const rows = [
    { id: "inv-1", ref_invoice_id: null },
    { id: "ret-1", ref_invoice_id: "inv-1" },
    { id: "ret-2", ref_invoice_id: "inv-1" },
    { id: "inv-2", ref_invoice_id: null },
  ];

  it("فاتورة عليها مرتجعين: بيعدّهم", () => {
    expect(returnsOfInvoice(rows, "inv-1")).toBe(2);
  });

  it("فاتورة بدون مرتجع: صفر", () => {
    expect(returnsOfInvoice(rows, "inv-2")).toBe(0);
  });

  it("المرتجع نفسه ما بيعدّش نفسه", () => {
    expect(returnsOfInvoice(rows, "ret-1")).toBe(0);
  });

  it("مرتجع لسه في الطابور (بلا معرّف سيرفر) بيتحسب", () => {
    expect(returnsOfInvoice([{ id: "local-9", ref_invoice_id: "inv-3" }], "inv-3")).toBe(1);
  });

  it("بدون معرّف: صفر مش استثناء", () => {
    expect(returnsOfInvoice(rows, null)).toBe(0);
  });
});
