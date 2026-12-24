import { describe, expect, it } from "vitest";
import { openingForPaper, paperAccountFor } from "./paper-account";

/**
 * **عيب ٣٤٧** (٢٤ ديسمبر ٢٠٢٦): عميل افتتاحي ٥٠٠، فاتورة آجل ٥٠ مدفوع ٢٠، وفاتورة آجل ٢٠ مدفوع ٠ —
 * الورق كان بيطبع «الحساب السابق ٣٠» والكشف «المستحق ٥٣٠». السبب إن الافتتاحي المحلي (اللي لسه ما
 * اتبعتش للسيرفر) مكانش بيتقرا في الورق خالص.
 */
const mk = (id: string, number: string, total: number, paid: number, at: string) =>
  ({ id, number, invoice_type: "credit_sale", party_id: "c1", party_name: "عميل", created_at: at, total, paid_amount: paid, invoice_items: [] }) as never;

const first = mk("i1", "1", 50, 20, "2026-12-24T10:00:00Z");
const second = mk("i2", "2", 20, 0, "2026-12-24T11:00:00Z");

describe("الافتتاحي في ورق الفاتورة", () => {
  it("الافتتاحي المحلي بيفضل على صف الطرف (اللي لسه صفر)", () => {
    expect(openingForPaper(0, 500)).toBe(500);
    expect(openingForPaper(500, undefined)).toBe(500);
    expect(openingForPaper("500", undefined)).toBe(500);
    expect(openingForPaper(undefined, undefined)).toBe(0);
  });

  it("الحساب السابق = ٥٠٠ + (٥٠−٢٠) = ٥٣٠، والحالي ٥٥٠", () => {
    const b = paperAccountFor({
      invoice: second,
      partyType: "customer",
      openingBalance: openingForPaper(0, 500),
      invoices: [first, second] as never,
      payments: [] as never,
    });
    expect(b?.previous).toBe(530);
    expect(b?.remaining).toBe(20);
    expect(b?.current).toBe(550);
  });

  it("ولو الافتتاحي مش معروف (صف مش موجود) الورق ما يخترعش رقم", () => {
    const b = paperAccountFor({
      invoice: second,
      partyType: "customer",
      openingBalance: null as never,
      invoices: [first, second] as never,
      payments: [] as never,
    });
    expect(b).toBeNull();
  });
});
