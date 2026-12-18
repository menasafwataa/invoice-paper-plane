import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { QueuedInvoice } from "./offline-queue";
import { applyQueuedInvoiceWrites } from "./pending";
import type { Invoice } from "./types";

/**
 * فاتورة اتعدلت أوفلاين لازم تظهر برقمها الجديد في كل قايمة — مش بقيمة السيرفر القديمة.
 *
 * شاشة الفاتورة كانت بتقول 900 وقايمة الفواتير 1,000 لنفس الفاتورة (مني، 15 ديسمبر 2026).
 */

const saved = (total: number) =>
  ({
    id: "i-1", number: "10601", invoice_type: "credit_sale", party_id: "cust-a", party_name: "عميل أ",
    party_phone: null, subtotal: total, discount: 0, total, paid_amount: 200, notes: null, stock_applied: true,
    created_at: "2026-12-13T09:00:00Z", invoice_items: [],
  }) as unknown as Invoice;

const queuedEdit = (total: number) =>
  ({
    localId: "q-1",
    kind: "update",
    invoiceId: "i-1",
    createdAt: Date.now(),
    branchId: null,
    invoice: {
      invoice_type: "credit_sale", party_id: "cust-a", party_name: "عميل أ", subtotal: total, discount: 0,
      total, paid_amount: 200, notes: null, extra_charges: [], ref_invoice_id: null, refund_kind: null,
      refund_cash: null, warehouse_id: null, created_at: "2026-12-13T09:00:00Z", paid_parts: [],
    },
  }) as unknown as QueuedInvoice;

describe("التعديل المحلي بيظهر في القوايم", () => {
  it("القايمة بتاخد إجمالي التعديل (900) مش إجمالي السيرفر (1000)", () => {
    const rows = applyQueuedInvoiceWrites([saved(1000)], [queuedEdit(900)], []);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.total)).toBe(900);
  });

  it("كل شاشة بتعرض قايمة فواتير بتمر على نفس المسار", () => {
    for (const f of [
      "src/routes/_authenticated/invoices.tsx",
      "src/routes/_authenticated/reports.tsx",
      "src/routes/_authenticated/collections.tsx",
      "src/routes/_authenticated/statement.$kind.$id.tsx",
    ]) {
      expect(readFileSync(f, "utf8"), f).toContain("applyQueuedInvoiceWrites(");
    }
  });
});
