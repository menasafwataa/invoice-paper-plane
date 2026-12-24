import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { balanceAfterEdit } from "./invoice-edit-save";
import type { Invoice, Payment } from "./types";

/**
 * **سطر «الرصيد الحالي / بعد الفاتورة» = رقم الكشف** (٢٤ ديسمبر ٢٠٢٦، vc263).
 *
 * قياس المراجع على جهاز نضيف: مورد افتتاحي ٢٠٬٩٧٩ ← فاتورة شراء ٥٠٠ آجل ← سند صرف ١٬٠٠٠ ←
 * مرتجع شراء ٢٠٠. الكشف ٢٠٬٢٧٩ ✓، والشاشة كانت ٧٠٠ (لنا) وبعد الفاتورة ٧٬٩٠٦ (علينا).
 * الصح بعد فاتورة ٨٬٦٠٦: ٢٠٬٢٧٩ + ٨٬٦٠٦ = ٢٨٬٨٨٥.
 */
const purchase = (id: string, total: number): Invoice =>
  ({ id, party_id: "s1", invoice_type: "purchase", total, paid_amount: 0, created_at: "2026-12-20T10:00:00Z" }) as unknown as Invoice;
const purchaseReturn = (id: string, total: number): Invoice =>
  ({ id, party_id: "s1", invoice_type: "purchase_return", total, paid_amount: 0, created_at: "2026-12-21T10:00:00Z" }) as unknown as Invoice;
const voucher = (id: string, amount: number): Payment =>
  ({ id, party_id: "s1", party_type: "supplier", direction: "out", amount, created_at: "2026-12-22T10:00:00Z" }) as unknown as Payment;

describe("رصيد المورد على شاشة فاتورة الشراء", () => {
  const invoices = [purchase("p1", 500), purchaseReturn("r1", 200)];
  const payments = [voucher("v1", 1000)];

  it("الرصيد الحالي = رقم الكشف: ٢٠٬٩٧٩ + ٥٠٠ − ١٬٠٠٠ − ٢٠٠ = ٢٠٬٢٧٩", () => {
    const rows = statementRows("s1", 20979, invoices, payments, "supplier", []);
    expect(rows[rows.length - 1]!.balance).toBe(20279);
  });

  it("بعد فاتورة شراء ٨٬٦٠٦ = ٢٨٬٨٨٥ (بيزوّد مش بيطرح)", () => {
    const rows = statementRows("s1", 20979, invoices, payments, "supplier", []);
    const balance = rows[rows.length - 1]!.balance;
    const after = balanceAfterEdit({
      balance,
      stored: { invoice_type: null, total: 0, paid_amount: 0 },
      next: { isReturn: false, total: 8606, paid: 0 },
    });
    expect(after).toBe(28885);
  });
});
