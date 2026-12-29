import { describe, expect, it } from "vitest";
import {
  ORPHAN_VOUCHER_MARK,
  deleteImpact,
  orphanNote,
  overReturnLine,
  refundVoucherOf,
  refundVoucherSummary,
} from "./invoice-delete-text";

const money = (n: number) => `${n.toFixed(2)} ج.م`;

describe("delete dialog says what happens to the money", () => {
  it("مرتجع ١٥٠ على فاتورة ١٠٠٠: القيمة والعدد في الكلام", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 1, returnsTotal: 150, paidTotal: 0, money });
    expect(r.returnsLine).toContain("150.00");
    expect(r.returnsLine).toContain("1");
    expect(r.returnsLine).toContain("هيتحذفوا معاها");
    expect(r.overReturn).toBe(false);
  });

  it("سند مسجّل على الفاتورة: مبلغه بيتقال", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 0, returnsTotal: 0, paidTotal: 400, money });
    expect(r.paidLine).toContain("400.00");
    expect(r.returnsLine).toBe("");
  });

  it("بدون سندات: نفس السطر القديم (ما يتغيرش لو مفيش رقم)", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 0, returnsTotal: 0, paidTotal: 0, money });
    expect(r.paidLine).toContain("هيفضل زي ما هو");
    expect(r.paidLine).not.toContain("0.00");
  });

  it("مرتجعات أكبر من الفاتورة: بيتحذّر بالفرق", () => {
    const r = deleteImpact({ total: 100, returnsCount: 2, returnsTotal: 250, paidTotal: 0, money });
    expect(r.overReturn).toBe(true);
    expect(overReturnLine(150, money)).toContain("150.00");
  });
});

/**
 * **سند الصرف بتاع المرتجع الكاش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): السند يفضل، والحوار يقوله بالرقم
 * والتاريخ، والسند يتعلّم إن مستنده اتمسح. التلاتة دول اللي الحارس بيمسكهم.
 */
describe("حذف مرتجع كاش: سند الصرف بيفضل ومبيتسيبش صامت", () => {
  const ret = { number: "SR-10795", invoice_type: "sale_return" };
  const voucher = {
    id: "pay-1",
    amount: -150,
    notes: "إرجاع كاش مرتجع SR-10795",
    created_at: "2026-12-30T10:15:00.000Z",
  };

  it("بيلاقي السند بملاحظته ورقم المرتجع", () => {
    const v = refundVoucherOf(ret, [voucher, { id: "pay-2", amount: 500, notes: "تحصيل" }]);
    expect(v).toEqual({ id: "pay-1", amount: 150, date: voucher.created_at });
  });

  it("مرتجع رقمه مش في الملاحظة ما بيخدش سند غيره", () => {
    expect(refundVoucherOf({ number: "SR-99999", invoice_type: "sale_return" }, [voucher])).toBeNull();
  });

  it("فاتورة بيع مش مرتجع: مفيش سند صرف ليها", () => {
    expect(refundVoucherOf({ number: "SR-10795", invoice_type: "cash_sale" }, [voucher])).toBeNull();
  });

  it("الحوار بيقول المبلغ والتاريخ", () => {
    const r = deleteImpact({
      total: 200,
      returnsCount: 1,
      returnsTotal: 200,
      paidTotal: 0,
      refundVoucher: { id: "pay-1", amount: 150, date: voucher.created_at },
      money,
    });
    expect(r.refundLine).toContain("150.00");
    expect(r.refundLine).toContain("هيفضل في التحصيلات");
    expect(r.refundLine).not.toContain("SR-");
    expect(r.refundLine).toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
  });

  it("من غير سند: السطر فاضي — مفيش كلام زيادة", () => {
    const r = deleteImpact({ total: 200, returnsCount: 1, returnsTotal: 200, paidTotal: 0, money });
    expect(r.refundLine).toBe("");
  });

  it("العلامة بتتكتب مرة واحدة وبتحافظ على الملاحظة الأصلية", () => {
    const once = orphanNote(voucher.notes);
    expect(once).toContain("إرجاع كاش مرتجع SR-10795");
    expect(once).toContain(ORPHAN_VOUCHER_MARK);
    expect(orphanNote(once)).toBe(once);
  });
});

describe("أكتر من سند صرف: الحوار بيجمعهم في سطر واحد", () => {
  it("سندين ١٥٠ و ٥٠: المبلغ ٢٠٠ والعدد ٢", () => {
    const sum = refundVoucherSummary([
      { id: "a", amount: 150, date: "2026-12-30T10:00:00.000Z" },
      { id: "b", amount: 50, date: "2026-12-28T09:00:00.000Z" },
    ]);
    expect(sum?.amount).toBe(200);
    expect(sum?.count).toBe(2);
    const r = deleteImpact({
      total: 400,
      returnsCount: 2,
      returnsTotal: 400,
      paidTotal: 0,
      refundVoucher: sum,
      money,
    });
    expect(r.refundLine).toContain("200.00");
    expect(r.refundLine).toContain("2");
    expect(r.refundLine).toContain("هيفضلوا في التحصيلات");
  });

  it("قايمة فاضية: مفيش سطر", () => {
    expect(refundVoucherSummary([])).toBeNull();
  });
});
