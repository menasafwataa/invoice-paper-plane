import { describe, expect, it } from "vitest";
import { invoiceFromQueued } from "./data";
import { pendingAsInvoices } from "./pending";
import type { QueuedInvoice } from "./offline-queue";

/**
 * **المسار الكامل للحفظ** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦).
 *
 * الحوار بيحسب المدفوع صح، والحفظ بيكتبه صح في الطابور (`paid_amount: 10`)، وبعد كده الفاتورة
 * بتتعرض «مدفوع ٢٤» لأن طبقة القراءة من الطابور كانت بتحوّل كل نقدي لـ«مدفوع = الإجمالي».
 * التست ده بيبدأ من صف الطابور نفسه — اللي الحفظ بيكتبه — وبيوصل للصف اللي الشاشة والورق
 * والخزنة بيقروا منه، للتلات حالات: نقدي كامل · نقدي جزئي · آجل.
 */
const queued = (input: {
  type: "cash_sale" | "credit_sale";
  total: number;
  paid: number;
}): QueuedInvoice =>
  ({
    localId: "L-1",
    createdAt: 1700000000000,
    attempts: 0,
    local: true,
    branchId: "b1",
    companyId: "c1",
    invoice: {
      invoice_type: input.type,
      party_id: null,
      party_name: "",
      subtotal: input.total,
      discount: 0,
      total: input.total,
      paid_amount: input.paid,
      notes: null,
      ref_invoice_id: null,
      created_at: new Date(1700000000000).toISOString(),
    },
    items: [
      {
        product_id: "p1",
        product_name: "صنف",
        unit: "قطعة",
        qty: 1,
        price: input.total,
        total: input.total,
        unit_factor: 1,
        unit_cost: null,
      },
    ],
  }) as unknown as QueuedInvoice;

describe("المدفوع بعد الحفظ على الجهاز", () => {
  it("نقدي كامل: ٢٤ من ٢٤", () => {
    const inv = invoiceFromQueued(queued({ type: "cash_sale", total: 24, paid: 24 }));
    expect(inv.paid_amount).toBe(24);
    expect(24 - Number(inv.paid_amount)).toBe(0);
  });

  it("نقدي جزئي: ١٠ من ٢٤ — الباقي ١٤", () => {
    const inv = invoiceFromQueued(queued({ type: "cash_sale", total: 24, paid: 10 }));
    expect(inv.paid_amount).toBe(10);
    expect(24 - Number(inv.paid_amount)).toBe(14);
  });

  it("آجل: مدفوع ٠ والباقي الإجمالي", () => {
    const inv = invoiceFromQueued(queued({ type: "credit_sale", total: 24, paid: 0 }));
    expect(inv.paid_amount).toBe(0);
    expect(24 - Number(inv.paid_amount)).toBe(24);
  });

  it("نفس الأرقام من مسار `pendingAsInvoices` اللي القوايم والكشف بيقروا منه", () => {
    const rows = pendingAsInvoices([queued({ type: "cash_sale", total: 24, paid: 10 })]);
    expect(Number(rows[0]?.paid_amount)).toBe(10);
    const credit = pendingAsInvoices([queued({ type: "credit_sale", total: 24, paid: 0 })]);
    expect(Number(credit[0]?.paid_amount)).toBe(0);
  });

  it("مدفوع سالب أو مش رقم بيتحسب صفر، مش الإجمالي", () => {
    const inv = invoiceFromQueued(queued({ type: "cash_sale", total: 24, paid: -5 }));
    expect(inv.paid_amount).toBe(0);
  });
});
