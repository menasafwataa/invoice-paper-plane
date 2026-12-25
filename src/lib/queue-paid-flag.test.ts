import { describe, expect, it } from "vitest";
import { invoiceEffect, pendingAsInvoices } from "./pending";
import { paidBoxBlank, paidFromInput } from "./paid-parts";
import type { QueuedInvoice } from "./offline-queue";

/**
 * **العلامة `payment_recorded` لازم تعدّي الطابور** (٢٥ ديسمبر ٢٠٢٦).
 *
 * المقاس على vc304: فاتورة نقدية ١٠٠٠ مدفوعة صفر.
 * - الشاشة قالت «مدفوع ٠» (بتقرا `paid_amount` خام).
 * - كشف الحساب قال «مدفوع مع الفاتورة −١٠٠٠» والرصيد ٠ (بيقرا عبر `paidOnInvoice`).
 *
 * السبب: الفاتورة بتتكتب في الطابور بـ`payment_recorded: true`، و`pendingAsInvoices` بتعيد بناء
 * الصف من الأول وترمي الحقل — فـ`paidOnInvoice` تشوفه فاضي وترجع للقاعدة القديمة (نقدي = مدفوع
 * بالكامل). رقمين لنفس الفاتورة، والغلط هو اللي بيوصل لكشف الحساب.
 */
function queued(over: Record<string, unknown>): QueuedInvoice {
  return {
    localId: "loc-1",
    createdAt: Date.now(),
    kind: "create",
    invoice: {
      invoice_type: "cash_sale",
      party_id: "c1",
      party_name: "عميل",
      subtotal: 1000,
      discount: 0,
      extra_charges: [],
      total: 1000,
      paid_amount: 0,
      notes: null,
      ref_invoice_id: null,
      refund_kind: null,
      refund_cash: null,
      warehouse_id: null,
      created_at: "2026-12-25T08:00:00Z",
      ...over,
    },
    items: [],
  } as unknown as QueuedInvoice;
}

describe("فاتورة نقدية ١٠٠٠ مدفوعة صفر، لسه في الطابور", () => {
  it("العلامة بتوصل للصف اللي الشاشات بتقرا منه", () => {
    const row = pendingAsInvoices([queued({ payment_recorded: true })])[0];
    expect(row.payment_recorded).toBe(true);
  });

  it("الرصيد ١٠٠٠ مش صفر — نفس رقم الشاشة", () => {
    const row = pendingAsInvoices([queued({ payment_recorded: true })])[0];
    expect(invoiceEffect(row)?.amount).toBe(1000);
  });

  it("الفاتورة القديمة بلا علامة تفضل على القاعدة القديمة (مدفوعة بالكامل) — أرصدة قديمة ما تتغيّرش", () => {
    const row = pendingAsInvoices([queued({})])[0];
    expect(row.payment_recorded ?? null).toBeNull();
    expect(invoiceEffect(row)?.amount).toBe(0);
  });
});

/**
 * **الاختبار اللي بيمنع تكرار العيب**: أي حقل على الفاتورة لازم يفضل موجود بعد ما تعدّي الطابور.
 * مش `payment_recorded` بس — ده كان أول واحد بس.
 */
describe("مفاتيح الفاتورة قبل الطابور وبعده", () => {
  it("مفيش مفتاح بيضيع", () => {
    const payload = {
      invoice_type: "credit_sale",
      party_id: "c1",
      party_name: "عميل",
      subtotal: 1000,
      discount: 0,
      extra_charges: [],
      total: 1000,
      paid_amount: 200,
      payment_recorded: true,
      notes: "ملاحظة",
      ref_invoice_id: null,
      refund_kind: null,
      refund_cash: null,
      warehouse_id: null,
      branch_id: "b1",
      created_at: "2026-12-25T08:00:00Z",
    };
    const row = pendingAsInvoices([queued(payload)])[0] as unknown as Record<string, unknown>;
    const missing = Object.keys(payload).filter((k) => !(k in row));
    expect(missing).toEqual([]);
    // والقيم نفسها، مش المفاتيح بس
    expect(row.payment_recorded).toBe(true);
    expect(row.branch_id).toBe("b1");
    expect(row.notes).toBe("ملاحظة");
  });
});

/**
 * **«مدفوع ٠» على فاتورة نقدية** (٢٥ ديسمبر ٢٠٢٦، مقاس على vc304): الشاشة كانت بتقرا أي صفر في
 * خانة «المدفوع» كأن الخانة فاضية، فترجّع الإجمالي وتتحفظ مدفوع ١٠٠٠. القرار كله في
 * `paidBoxBlank` + `paidFromInput` — وده اللي الشاشة بتعمله بالحرف.
 */
describe("خانة «المدفوع» في النقدي", () => {
  const save = (typed: string | number) => {
    const touched = !paidBoxBlank(typed);
    return paidFromInput({ cashMode: true, total: 1000, partsTotal: 0, typed: Number(typed) || 0, touched });
  };
  it("صفر مكتوب بيتحفظ صفر — والعميل عليه ١٠٠٠", () => {
    expect(paidBoxBlank("0")).toBe(false);
    expect(save("0")).toBe(0);
  });
  it("خانة فاضية في النقدي = مدفوع بالكامل (زي الأول)", () => {
    expect(paidBoxBlank("")).toBe(true);
    expect(save("")).toBe(1000);
  });
  it("جزء مدفوع أقل من الإجمالي بيتحفظ زي ما هو", () => {
    expect(save("10")).toBe(10);
  });
});
