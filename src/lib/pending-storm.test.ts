/**
 * حارس ضد رجوع التجميد: حدث الطابور ما يعيدش مسح تاريخ الفواتير كله.
 *
 * القياس (٢٠ ديسمبر ٢٠٢٦، بناء استاتيكي، ٣٨ ألف فاتورة، ٢٠ مستند في الطابور، الشبكة شغالة):
 *   قبل: كل حدث `oqueue-change` = ٤٥ مللي وسيط و٣٢١ مللي أطول تجميد، لأن
 *   `applyQueuedInvoiceWrites` كان بيبني مجموعتين (`id:`/`n:`) من كل فاتورة في كل نداء،
 *   و`partyBalanceMapOf` كان بيبني خريطة `id → فاتورة` من التاريخ كله في كل نداء.
 *   بعد: وسيط ٣٤ مللي وأطول تجميد ٥٩ مللي، والتكلفة بقت على قد الطابور مش على قد التاريخ.
 *
 * التست بيمنع الرجوع من ناحيتين:
 *   ١. نفس المرجع لما مفيش حاجة في الطابور (أي إعادة حساب مبنية على القايمة بتتوقف).
 *   ٢. سقف زمني واسع لتكرار النداء على ٣٨ ألف فاتورة — قبل الإصلاح كان بيتخطاه بمراحل.
 */
import { describe, expect, it } from "vitest";
import { applyQueuedInvoiceWrites } from "./pending";
import type { QueuedInvoice } from "./offline-queue";
import type { Invoice } from "./types";

const N = 38000;

const invoices: Invoice[] = Array.from({ length: N }, (_, i) => ({
  id: `i${i}`,
  number: 10000 + i,
  invoice_type: i % 3 === 0 ? "cash_sale" : "credit_sale",
  party_id: `c${i % 200}`,
  party_name: `عميل ${i % 200}`,
  subtotal: 100 + i,
  discount: 0,
  extra_total: 0,
  total: 100 + i,
  paid_amount: 0,
  created_at: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(),
  stock_applied: true,
})) as unknown as Invoice[];

const queued = (i: number, number?: number): QueuedInvoice =>
  ({
    localId: `q${i}`,
    createdAt: Date.now(),
    attempts: 0,
    invoice: {
      invoice_type: "credit_sale",
      party_id: `c${i}`,
      party_name: `عميل ${i}`,
      subtotal: 50,
      discount: 0,
      total: 50,
      paid_amount: 0,
      notes: null,
      ...(number ? { number } : {}),
    },
    items: [],
  }) as unknown as QueuedInvoice;

describe("حدث الطابور مش بيمسح تاريخ الفواتير", () => {
  it("طابور فاضي: نفس القايمة بالحرف (مفيش مصفوفة جديدة من ٣٨ ألف صف)", () => {
    const out = applyQueuedInvoiceWrites(invoices, [], []);
    expect(out).toBe(invoices);
  });

  it("٢٠ مستند في الطابور: ٥٠ نداء على ٣٨ ألف فاتورة في أقل من نص ثانية", () => {
    const queue = Array.from({ length: 20 }, (_, i) => queued(i));
    const t0 = performance.now();
    for (let i = 0; i < 50; i += 1) applyQueuedInvoiceWrites(invoices, queue, []);
    const ms = performance.now() - t0;
    // قبل الإصلاح: ٥٠ نداء × ~٤٥–٣٠٠ مللي = ثوانٍ. السقف هنا واسع عشان ما يبقاش تست متقلب.
    expect(ms).toBeLessThan(500);
  });

  it("الفاتورة اللي في الطابور ووصلت السيرفر ما تتعدش مرتين", () => {
    // فاتورة في الطابور برقم ١٠٠٠١، ونفس الرقم بقى موجود على السيرفر (الرد ضاع).
    const landed = invoices.slice(0, 5);
    const out = applyQueuedInvoiceWrites(landed, [queued(0, 10001)], []);
    expect(out.filter((i) => String(i.number) === "10001")).toHaveLength(1);
  });

  it("فاتورة جديدة في الطابور بتظهر الأول", () => {
    const out = applyQueuedInvoiceWrites(invoices.slice(0, 10), [queued(7)], []);
    expect(out).toHaveLength(11);
    expect((out[0] as unknown as { localId?: string })?.localId).toBe("q7");
  });
});
