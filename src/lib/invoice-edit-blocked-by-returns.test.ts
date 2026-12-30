import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { returnsOfInvoice, returnsOfInvoiceRows } from "./invoice-edit-save";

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

/**
 * **السطور نفسها، مش العدد بس** (٣٠ ديسمبر ٢٠٢٦): الشاشة محتاجة المرتجعات نفسها — بتطبع سندات
 * الاسترداد بتاعتها، وبتمسحها مع الفاتورة، وبتحسب «المرتجع بزيادة». العدد لوحده كان بيغطي الحارس بس.
 */
describe("returnsOfInvoiceRows: السطور اللي بترجع للفاتورة", () => {
  const rows = [
    { id: "inv-1", ref_invoice_id: null, total: 100 },
    { id: "ret-1", ref_invoice_id: "inv-1", total: 40 },
    { id: "ret-2", ref_invoice_id: "inv-1", total: 60 },
    { id: "inv-2", ref_invoice_id: null, total: 10 },
  ];

  it("بيرجّع المرتجعين بمعرّفاتهم", () => {
    expect(returnsOfInvoiceRows(rows, "inv-1").map((r) => r.id)).toEqual(["ret-1", "ret-2"]);
  });

  it("ما بيرجّعش الفاتورة نفسها", () => {
    expect(returnsOfInvoiceRows(rows, "ret-1")).toEqual([]);
  });

  it("بدون معرّف: قايمة فاضية", () => {
    expect(returnsOfInvoiceRows(rows, null)).toEqual([]);
    expect(returnsOfInvoiceRows(rows, undefined)).toEqual([]);
  });

  it("العدد والسطور من نفس الدالة", () => {
    expect(returnsOfInvoice(rows, "inv-1")).toBe(returnsOfInvoiceRows(rows, "inv-1").length);
  });
});

/**
 * **الحارس مربوط ببيانات الجهاز في الشاشة** (٣٠ ديسمبر ٢٠٢٦): العيب اللي اتقاس على ١٫٩٫٤٦٦ كان في
 * التوصيل، مش في الدالة — الاستعلام مقفول في الوضع المحلي فالشاشة بتقرا `[]`. التست ده بيثبّت
 * التوصيل: `returns` بتاخد سطور الجهاز لما الجهاز هو المصدر.
 */
describe("شاشة الفاتورة: المرتجعات من الجهاز", () => {
  const source = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
  const lines = source.split("\n");
  const at = (needle: string) => lines.findIndex((l) => l.includes(needle));

  it("بتبني سطور المرتجعات من مستندات الجهاز", () => {
    const i = at("returnsOfInvoiceRows(deviceAllInvoices");
    expect(i).toBeGreaterThan(-1);
  });

  it("`returns` بتاخد الجهاز لما الجهاز هو المصدر", () => {
    const i = at("const returns = device ? deviceReturns : serverReturns;");
    expect(i).toBeGreaterThan(-1);
  });

  it("استعلام السيرفر لسه مقفول في الوضع المحلي (ما بنعملش طلب لسيرفر مش موجود)", () => {
    const i = at("invoiceReturnsQuery(id)");
    expect(i).toBeGreaterThan(-1);
    expect(lines[i]).toContain("enabled: !isLocal && !device");
  });
});
