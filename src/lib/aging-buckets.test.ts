import { describe, expect, it } from "vitest";
import { agingBuckets } from "./accounting";
import type { Invoice } from "./types";

/**
 * كل خانة في أعمار الديون بتاخد الدين اللي عمره في مداها، والمدى بيتقاس من **تاريخ الفاتورة**.
 *
 * الخانة كانت بتتحسب على الشاشة من غير اختبار بيحدد الحدود: ٣٠/٣١ و٦٠/٦١ و٩٠/٩١. الاختبار ده
 * بيثبت الحدود بالأرقام، وبيثبت إن المدفوع الجزئي بيسيب الباقي بتاريخ الفاتورة القديم — يعني التأخير
 * بيتحسب من أول يوم في الفاتورة، مش من آخر دفعة.
 */
const DAY = 86_400_000;
const now = new Date("2026-12-17T09:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY).toISOString();

const inv = (id: string, days: number, total: number, paid = 0): Invoice =>
  ({
    id,
    number: null,
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "عميل",
    party_phone: null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: paid,
    notes: null,
    stock_applied: true,
    created_at: daysAgo(days),
    invoice_items: [],
  }) as unknown as Invoice;

describe("خانات أعمار الديون", () => {
  it("كل عمر بيدخل خانته بالظبط على الحدود", () => {
    const invoices = [
      inv("i30", 30, 100),
      inv("i31", 31, 200),
      inv("i60", 60, 300),
      inv("i61", 61, 400),
      inv("i90", 90, 500),
      inv("i91", 91, 600),
    ];
    const a = agingBuckets("c1", 0, invoices, [], "customer", now);
    expect(a.d0_30).toBe(100);
    expect(a.d31_60).toBe(200 + 300);
    expect(a.d61_90).toBe(400 + 500);
    expect(a.over90).toBe(600);
    expect(a.owed).toBe(2100);
    expect(a.oldestDays).toBe(91);
  });

  it("الدفع الجزئي بيسيب الباقي بتاريخ الفاتورة، مش بتاريخ النهارده", () => {
    const a = agingBuckets("c1", 0, [inv("i", 75, 1000, 400)], [], "customer", now);
    expect(a.d61_90).toBe(600);
    expect(a.d0_30).toBe(0);
    expect(a.owed).toBe(600);
  });

  it("الرصيد الافتتاحي أقدم دين: بيروح في +90", () => {
    const a = agingBuckets("c1", 250, [], [], "customer", now);
    expect(a.over90).toBe(250);
    // عمر الافتتاحي مش معروف: «٩١ يوم» كان رقم مخترع.
    expect(a.oldestDays).toBeNull();
  });
});
