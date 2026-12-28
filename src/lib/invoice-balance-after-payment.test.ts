import { describe, expect, it } from "vitest";
import { invoiceBalance, statementRows } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **رقم الورق = رقم الكشف** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * بوابة البناء وقعت على `accounting.test.ts` «الشيك اللي بنفس الظهر»: `invoiceBalance.current` طلع
 * ٦٠٠ وسطر الفاتورة في الكشف ١٠٠٠، لأن بلوك `after` (من `b36aaa80`) جمع سند بنفس لحظة الفاتورة،
 * و`statementRows` بيحط السند بعد الفاتورة في نفس اللحظة.
 *
 * القاعدة اللي التستين دول بيحرسوها:
 * ١. سند **بنفس لحظة** الفاتورة ⇒ الورق = سطر الفاتورة في الكشف (السند مش «بعدها»).
 * ٢. سند **بتوقيت لاحق** ⇒ الورق = رصيد الحساب دلوقتي (إصلاح `b36aaa80` لسه شغال).
 */
const at = "2026-12-01T10:00:00.000Z";

const invoice = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: "a",
    company_id: "co",
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "عميل",
    total: 1000,
    paid_amount: 0,
    discount: 0,
    subtotal: 1000,
    created_at: at,
    ...over,
  }) as unknown as Invoice;

const payment = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: "v1",
    party_type: "customer",
    party_id: "c1",
    party_name: "عميل",
    amount: 400,
    direction: null,
    notes: null,
    created_at: at,
    ...over,
  }) as unknown as Payment;

describe("الرصيد بعد الفاتورة: نفس اللحظة مقابل وقت لاحق", () => {
  it("سند بنفس لحظة الفاتورة: رقم الورق = سطر الكشف (مش بيتخصم مرتين ولا بيقع في النص)", () => {
    const a = invoice();
    const cheque = payment();
    const rows = statementRows("c1", 0, [a], [cheque], "customer");
    const row = rows.find((r) => r.invoiceId === "a")!;
    const bal = invoiceBalance(a, 0, [a], [cheque], "customer");
    expect(bal.previous).toBe(0);
    /**
     * **الورق = سطر الفاتورة في الكشف، مش آخر سطر** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد مراجعة
     * مستقلة). الكشف بيحط الفواتير قبل السندات في نفس اللحظة، فسطر الفاتورة ١٠٠٠ — والورق لازم
     * يقول ١٠٠٠ كمان. اللي كان بيخلي الورق ٦٠٠ إن `after` في `invoiceBalance` بيجمع السند اللي بنفس
     * اللحظة، والكشف ما بيجمعهوش في سطر الفاتورة. رقمين لنفس الحاجة = العيب اللي مينا رافضه.
     */
    expect(row.balance).toBe(1000);
    expect(bal.current).toBe(row.balance);
  });

  it("سند بعد الفاتورة بوقت: رقم الورق = رصيد الحساب الحالي", () => {
    const a = invoice();
    const later = payment({ id: "v2", amount: 200, created_at: "2026-12-02T10:00:00.000Z" });
    const rows = statementRows("c1", 0, [a], [later], "customer");
    const bal = invoiceBalance(a, 0, [a], [later], "customer");
    expect(bal.previous).toBe(0);
    expect(bal.current).toBe(800);
    expect(bal.current).toBe(rows.at(-1)!.balance);
  });
});
