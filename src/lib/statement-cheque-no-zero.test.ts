import { describe, expect, it } from "vitest";
import { statementHtml, statementPagesHtml } from "./share";
import { statementRows } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **«شيك تحت التحصيل» مش حركة، فرصيده مش ٠** (٣١ ديسمبر ٢٠٢٦).
 *
 * السطر بيتطبع في الكشف عشان العميل يشوف الشيك اللي لسه بيتحصّل، ورصيده مخزّن ٠ عشان ما يدخلش في
 * مجموع مدين/دائن. الورق كان بيطبع الـ٠ في خانة الرصيد، فالعميل يقرا «رصيد ٠» جنب شيك — والكشف
 * اللي بعده بأرقام حقيقية يبان كأنه اتغيّر من غير حركة. الخانة فاضية زي خانة الحركة.
 */

const customer = { id: "c1", name: "محمود" };
const invoices = [
  { id: "i1", number: "1", invoice_type: "credit_sale", party_id: "c1", total: 1000, paid_amount: 0, created_at: "2026-12-01T10:00:00+00:00" },
] as unknown as Invoice[];
const payments = [] as Payment[];
const cheques = [
  { id: "ch1", customer_id: "c1", status: "pending", amount: 500, due_date: "2027-01-05", cheque_number: "123" },
] as unknown as Parameters<typeof statementRows>[5];

describe("كشف الحساب: سطر الشيك", () => {
  const rows = statementRows("c1", 0, invoices, payments, "customer", cheques);
  const info = rows.filter((r) => r.info);

  it("السطر موجود كملاحظة ورصيده صفر في البيانات", () => {
    expect(info.length).toBe(1);
    expect(info[0]!.balance).toBe(0);
  });

  it("الورق ما يطبعش ٠ في خانة رصيده", () => {
    const html = statementHtml("كشف حساب", customer.name, rows, 1000, "ج.م");
    const chequeRow = html.slice(html.indexOf("شيك تحت التحصيل"));
    // الخانة اللي بعد الحركة الفاضية لازم تفضل فاضية، مش ٠.
    expect(chequeRow.slice(0, 400)).not.toMatch(/>0</);
  });

  it("نفس القاعدة في الكشف المقسم لصفحات", () => {
    const many = Array.from({ length: 20 }, () => rows).flat();
    const pages = statementPagesHtml("كشف حساب", customer.name, many, 1000, "ج.م");
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) {
      const at = p.indexOf("شيك تحت التحصيل");
      if (at < 0) continue;
      expect(p.slice(at, at + 400)).not.toMatch(/>0</);
    }
  });
});
