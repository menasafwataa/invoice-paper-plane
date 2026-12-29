import { describe, expect, it } from "vitest";
import { AUDIT_LABELS, auditBooks } from "./balance-audit";
import type { Invoice } from "./types";

/**
 * **فحص الأرصدة: قاعدة «مدفوع مسجّل وصفر»** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس).
 *
 * ٨ مستندات (٣٣٬٣٨٧) عليها `payment_recorded = true` و`paid_amount = 0`. القراءة بتاخد الصفر على
 * إنه «مادفعش» (مش «مش مسجّل»)، فالفاتورة بتزيد رصيد طرفها بالكامل.
 */
const inv = (o: Record<string, unknown>) =>
  ({ id: "i1", invoice_type: "credit_sale", total: 1000, paid_amount: 0, payment_recorded: true, invoice_items: [], ...o }) as unknown as Invoice;

describe("قاعدة مدفوع مسجّل وصفر", () => {
  it("الفحص بيعرفها وليها اسم عربي", () => {
    expect(AUDIT_LABELS["paid-recorded-zero"]).toBe("مدفوع مسجّل وصفر");
  });

  it("بتطلع على فاتورة مسجّلة بمدفوع صفر", () => {
    const res = auditBooks({ invoices: [inv({})], products: [], parties: [] } as never);
    expect(res.issues.some((i) => i.kind === "paid-recorded-zero")).toBe(true);
  });

  it("وما بتطلعش على فاتورة مش مسجّلة أو مدفوعة", () => {
    const notRecorded = auditBooks({ invoices: [inv({ payment_recorded: false })], products: [], parties: [] } as never);
    expect(notRecorded.issues.some((i) => i.kind === "paid-recorded-zero")).toBe(false);
    const paid = auditBooks({ invoices: [inv({ paid_amount: 500 })], products: [], parties: [] } as never);
    expect(paid.issues.some((i) => i.kind === "paid-recorded-zero")).toBe(false);
  });
});
