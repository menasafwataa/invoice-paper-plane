import { describe, expect, it } from "vitest";
import { invoiceBalance } from './accounting';
import { partyBalance } from './party-balance-reference';
import { accountLines } from "./share";
import type { Invoice } from "./types";

/**
 * مثال مينا بالحرف: العميل عليه ١٠٠٠٠، اتورّدله بـ٥٠٠٠، دفع ٧٠٠٠.
 * الأرقام على الفاتورة والورق: الحساب السابق ١٠٠٠٠، إجمالي الفاتورة ٥٠٠٠، **الإجمالي ١٥٠٠٠**،
 * المدفوع ٧٠٠٠، الباقي ٨٠٠٠. (سطر «الإجمالي» = السابق + الفاتورة، قرار مينا ١٩ ديسمبر ٢٠٢٦.)
 * والباقي = ١٠٠٠٠ + ٥٠٠٠ − ٧٠٠٠ = ٨٠٠٠.
 */
const money = (n: number | string | null | undefined) => String(Number(n) || 0);
const side = (amount: number) => (amount < 0 ? "(لهم)" : "(عليهم)");

const inv = (patch: Partial<Invoice> = {}): Invoice =>
  ({
    id: "A1",
    invoice_type: "credit_sale",
    party_id: "cust-a",
    party_name: "عميل أ",
    subtotal: 5000,
    total: 5000,
    paid_amount: 7000,
    discount: 0,
    created_at: "2026-12-12T10:00:00Z",
    ...patch,
  }) as unknown as Invoice;

describe("الفاتورة بأربعة أرقام — مثال مينا", () => {
  const invoice = inv();
  const bal = invoiceBalance(invoice, 10000, [invoice], [], "customer");

  it("١) الورق/المشاركة بيحملوا الستة بنفس الترتيب", () => {
    const lines = accountLines(invoice, bal, money, side).map((l) => [l.label, l.value]);
    /**
     * **ستة سطور** (قرار مينا، ٢٤ ديسمبر ٢٠٢٦): الرقم اللي كان اسمه «الباقي» بيتلخبط مع «باقي
     * الفاتورة»، فبقى الورق يطبع الرقمين كل واحد باسمه: سابق · فاتورة · إجمالي · مدفوع ·
     * الباقي من الفاتورة (إجمالي الفاتورة − المدفوع) · رصيد الحساب بعد الفاتورة.
     */
    expect(lines).toEqual([
      ["الحساب السابق (عليهم)", "10000"],
      ["إجمالي الفاتورة", "5000"],
      ["الإجمالي", "15000"],
      ["المدفوع", "7000"],
      ["الباقي من الفاتورة", "0"],
      ["رصيد الحساب بعد الفاتورة (عليهم)", "8000"],
    ]);
  });

  it("٢) الباقي = الحساب السابق + الإجمالي − المدفوع = ٨٠٠٠", () => {
    expect(bal.previous + Number(invoice.total) - Number(invoice.paid_amount)).toBe(8000);
    expect(bal.current).toBe(8000);
  });

  it("٣) الدفع أكبر من الفاتورة مش خطأ ومش باقي سالب: الباقي ٠ والزيادة ٢٠٠٠", () => {
    expect(bal.remaining).toBe(0);
    expect(bal.overpaid).toBe(2000);
    expect(bal.effect).toBe(-2000); // الأثر على الحساب بإشارته
  });

  it("٤) رصيد العميل بعد الفاتورة = الباقي (٨٠٠٠) مش الإجمالي ناقص المدفوع", () => {
    expect(partyBalance("cust-a", 10000, [invoice], [], "customer")).toBe(8000);
    expect(partyBalance("cust-a", 10000, [invoice], [], "customer")).toBe(bal.current);
  });

  it("٥) فاتورة مدفوعة بالكامل: الباقي ٠ ومفيش زيادة", () => {
    const paid = inv({ paid_amount: 5000 });
    const b = invoiceBalance(paid, 10000, [paid], [], "customer");
    expect(b.remaining).toBe(0);
    expect(b.overpaid ?? 0).toBe(0);
    expect(b.current).toBe(10000);
  });
});
