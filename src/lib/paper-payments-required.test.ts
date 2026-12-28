import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import { paperAccountFor, paperPaymentsFor } from "./paper-account";
import type { Invoice, Payment } from "./types";

/**
 * الورق مينفعش يطبع رصيد من الفواتير لوحدها.
 *
 * فاتورة 10685 للعميل «محمود فؤاد» طلعت «الحساب السابق 18,934.76» وقاعدة البيانات بتقول 1,000.02،
 * لأن الورق جمع الفواتير وساب 57 سند دفع بـ 17,934.74 (مني، 14 ديسمبر 2026). الاختبارات دي بتمنع
 * نفس الصنف: أي رصيد على الورق لازم يبقى من الفواتير **والسندات** مع بعض، ولو السندات مش على الجهاز
 * يبقى «غير متاح» مش رقم.
 */

const customer = "c-mahmoud";

const invoice = (over: Partial<Invoice> = {}) =>
  ({
    id: "inv-10685",
    number: "10685",
    invoice_type: "credit_sale",
    party_id: customer,
    party_name: "محمود فؤاد",
    subtotal: 780.02,
    discount: 0,
    total: 780.02,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-14T09:00:00Z",
    ...over,
  }) as unknown as Invoice;

/** 57 سند دفع = 17,934.74 بالظبط: 56 × 300 + 1,134.74 */
const vouchers = (partyId = customer): Payment[] => {
  const rows: Payment[] = [];
  for (let i = 0; i < 56; i++) {
    rows.push({
      id: `p-${i}`,
      party_id: partyId,
      party_type: "customer",
      direction: "in",
      amount: 300,
      created_at: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z`,
    } as unknown as Payment);
  }
  rows.push({
    id: "p-56",
    party_id: partyId,
    party_type: "customer",
    direction: "in",
    amount: 1134.74,
    created_at: "2026-11-29T10:00:00Z",
  } as unknown as Payment);
  return rows;
};

/** فواتير قديمة = 18,934.76، ولا واحدة فيها مدفوعة. */
const olderInvoices = (partyId = customer): Invoice[] => [
  invoice({ id: "inv-old-1", number: "10400", party_id: partyId, total: 10000, subtotal: 10000, paid_amount: 0, created_at: "2026-10-01T10:00:00Z" }),
  invoice({ id: "inv-old-2", number: "10500", party_id: partyId, total: 8934.76, subtotal: 8934.76, paid_amount: 0, created_at: "2026-10-20T10:00:00Z" }),
];

describe("الورق: الرصيد لازم يشمل سندات الدفع", () => {
  it("الحساب السابق = 1,000.02 مش 18,934.76 (فاتورة 10685)", () => {
    const bal = paperAccountFor({
      invoice: invoice(),
      partyType: "customer",
      openingBalance: 0,
      invoices: [...olderInvoices(), invoice()],
      payments: vouchers(),
    });
    expect(bal).not.toBeNull();
    expect(Math.round(bal!.previous * 100) / 100).toBe(1000.02);
    // والرصيد الحالي = 1,000.02 + 780.02
    expect(Math.round(bal!.current * 100) / 100).toBe(1780.04);
  });

  it("نفس الأرقام من غير السندات بتطلع 18,934.76 — ده الباج نفسه، متسيبوش يرجع", () => {
    const invoicesOnly = invoiceBalance(invoice(), 0, [...olderInvoices(), invoice()], [], "customer");
    expect(Math.round(invoicesOnly.previous * 100) / 100).toBe(18934.76);
    const withVouchers = paperAccountFor({
      invoice: invoice(),
      partyType: "customer",
      openingBalance: 0,
      invoices: [...olderInvoices(), invoice()],
      payments: vouchers(),
    });
    expect(withVouchers!.previous).not.toBe(invoicesOnly.previous);
  });

  it("السندات مش على الجهاز ⇒ «غير متاح» (null) مش رقم غلط", () => {
    expect(
      paperAccountFor({
        invoice: invoice(),
        partyType: "customer",
        openingBalance: 0,
        invoices: [...olderInvoices(), invoice()],
        payments: null,
      }),
    ).toBeNull();
  });

  it("سندات عميل تاني متأثرش على رصيده", () => {
    const bal = paperAccountFor({
      invoice: invoice(),
      partyType: "customer",
      openingBalance: 0,
      invoices: [...olderInvoices(), invoice()],
      payments: [...vouchers(), ...vouchers("c-other")],
    });
    expect(Math.round(bal!.previous * 100) / 100).toBe(1000.02);
  });
});

describe("من فين الورق بياخد السندات", () => {
  it("قراءة العميل رجعت فاضية والقائمة الكبيرة مش على الجهاز ⇒ null مش []", () => {
    // ده بالظبط اللي طبع 18,934.76: `partyPaymentsRead.data ?? []` كان بيرجّع [] ويحسب الفواتير لوحدها.
    expect(paperPaymentsFor([], [], false)).toBeNull();
    expect(paperPaymentsFor(undefined, [], false)).toBeNull();
    expect(paperPaymentsFor(null, null, false)).toBeNull();
  });

  it("القائمة الكبيرة على الجهاز بترد مكان قراءة العميل", () => {
    const rows = paperPaymentsFor([], vouchers(), true);
    expect(rows).toHaveLength(57);
    const bal = paperAccountFor({
      invoice: invoice(),
      partyType: "customer",
      openingBalance: 0,
      invoices: [...olderInvoices(), invoice()],
      payments: rows,
    });
    expect(Math.round(bal!.previous * 100) / 100).toBe(1000.02);
  });

  /**
   * **سنداته هو الأولوية — بالصف مش بالمصفوفة** (٢٨ ديسمبر ٢٠٢٦): الدالة بقت بتضمّ القايمتين
   * بالمعرّف والنسخة الأحدث تكسب (عشان الكشف والورق ما يقولوش رقمين لنفس السند). فالنتيجة مصفوفة
   * جديدة، لكن **كل صف من سنداته بيفضل هو** لما نفس المعرّف يجي من القايمة العامة.
   */
  it("سنداته هو الأولوية لما تكون موجودة", () => {
    const own = vouchers();
    const merged = paperPaymentsFor(own, vouchers("c-other"), true)!;
    expect(merged).toHaveLength(own.length);
    for (const row of own) expect(merged.find((r) => r.id === row.id)).toBe(row);
  });
});

/**
 * الرصيد = رصيد افتتاحي + Σ(total − paid) + Σ(أثر السندات) — بالقرش، من غير أي تصحيح.
 *
 * مينا أكد (14 ديسمبر 2026) إن `paid > total` طريقة برنامجه القديم مش غلطة: فاتورة إجماليها 200
 * ومدفوعها 1,200 معناها 1,000 راحت على الرصيد القديم، مش «خطأ بيانات» يتصلّح أو يتطنّش.
 */
describe("الزيادة في المدفوع بتقلل الرصيد زي ما هي", () => {
  /** الرصيد اللي بيحسبه التطبيق لكل طرف من المستندات — نفس قواعد `party_balances()`. */
  const deviceBalance = (invoices: Invoice[], payments: Payment[]) =>
    devicePartyBalances({
      customers: [{ id: customer, opening_balance: 0 }],
      suppliers: [],
      invoices,
      payments,
    }).get(`customer:${customer}`)!;

  it("فاتورة 200 ومدفوعها 1,200: الزيادة 1,000 بتقلل الرصيد", () => {
    const overpaid = invoice({
      id: "inv-over",
      number: "10501",
      total: 200,
      subtotal: 200,
      paid_amount: 1200,
      created_at: "2026-11-05T10:00:00Z",
    });
    const bal = paperAccountFor({
      invoice: invoice({ total: 300, subtotal: 300, paid_amount: 0 }),
      partyType: "customer",
      openingBalance: 0,
      invoices: [overpaid, invoice({ total: 300, subtotal: 300, paid_amount: 0 })],
      payments: [],
    });
    expect(Math.round(bal!.previous * 100) / 100).toBe(-1000);
    expect(Math.round(bal!.current * 100) / 100).toBe(-700);
  });

  it("زيادة + سندات مع بعض: الورق = رصيد الجهاز بالقرش", () => {
    const overpaid = invoice({ id: "inv-over", number: "10501", total: 200, subtotal: 200, paid_amount: 1200, created_at: "2026-11-05T10:00:00Z" });
    const plain = invoice({ id: "inv-plain", number: "10502", total: 500, subtotal: 500, paid_amount: 0, created_at: "2026-11-06T10:00:00Z" });
    const last = invoice({ total: 300, subtotal: 300, paid_amount: 0 });
    const pays = vouchers();
    const bal = paperAccountFor({
      invoice: last,
      partyType: "customer",
      openingBalance: 0,
      invoices: [overpaid, plain, last],
      payments: pays,
    });
    // -1000 + 500 - 17,934.74 = -18,434.74 سابقًا، وزائد 300 حاليًا.
    expect(Math.round(bal!.previous * 100) / 100).toBe(-18434.74);
    expect(Math.round(bal!.current * 100) / 100).toBe(-18134.74);
    // نفس رقم رصيد الجهاز (اللي بيقارن برقم السيرفر) بعد آخر فاتورة.
    expect(Math.round(bal!.current * 100) / 100).toBe(Math.round(deviceBalance([overpaid, plain, last], pays) * 100) / 100);
  });

  it("الزيادة لوحدها من غير سندات: الورق = رصيد الجهاز بالقرش", () => {
    const overpaid = invoice({ id: "inv-over", number: "10501", total: 200, subtotal: 200, paid_amount: 1200, created_at: "2026-11-05T10:00:00Z" });
    const last = invoice({ total: 300, subtotal: 300, paid_amount: 0 });
    const bal = paperAccountFor({ invoice: last, partyType: "customer", openingBalance: 0, invoices: [overpaid, last], payments: [] });
    expect(Math.round(bal!.current * 100) / 100).toBe(Math.round(deviceBalance([overpaid, last], []) * 100) / 100);
  });
});
