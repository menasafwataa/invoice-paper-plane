import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";
import { balancesNeedRecompute } from "./data";
import type { Invoice, Party } from "./types";

/**
 * **الرصيد في الوضع المحلي بيتحسب من المستندات** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc254).
 *
 * قياس المراجع على vc254: عميل **جديد** = ٢٠٠ صح، عميل **قديم** = ٠ غلط وكشفه ٥٠٠، والكاش على
 * الجهاز فيه `party_balances = {rows: [], withOpening: false}`. يعني الشاشات كانت بتقرا صف أرصدة
 * محفوظ فاضي، والكشف (اللي بيحسب من المستندات) بيطلع الرقم الصح.
 */
describe("صف الأرصدة الفاضي في الوضع المحلي", () => {
  it("صف فاضي ⇒ يتعاد حسابه من المستندات", () => {
    expect(balancesNeedRecompute({ rows: [], withOpening: false }, true)).toBe(true);
  });

  it("صف فيه أرقام بس من غير افتتاحي ⇒ يتعاد حسابه", () => {
    expect(balancesNeedRecompute({ rows: [{ party_type: "customer", party_id: "c1", balance: 10 }], withOpening: false }, true)).toBe(true);
  });

  it("صف مخزّن بقيمة قديمة و`withOpening: true` ⇒ يتعاد حسابه برضه (الطرف القديم من 1.9.251)", () => {
    // ده بالحرف اللي كسّر أول محاولة: الصف مش فاضي، بس قيمته ٠ والكشف بيقول ٥٠٠.
    expect(balancesNeedRecompute({ rows: [{ party_type: "customer", party_id: "c1", balance: 0 }], withOpening: true }, true)).toBe(true);
  });

  it("صف كامل من الحساب المحلي ⇒ برضه من المستندات (مصدر واحد)", () => {
    expect(balancesNeedRecompute({ rows: [{ party_type: "customer", party_id: "c1", balance: 530 }], withOpening: true }, true)).toBe(true);
  });

  it("وضع المزامنة (مش محلي) ⇒ ما نتدخلش في رقم السيرفر", () => {
    expect(balancesNeedRecompute({ rows: [], withOpening: false }, false)).toBe(false);
  });
});

describe("الحالة اللي المراجع قاسها: طرف قديم + افتتاحي ٥٠٠ + فاتورة ٥٠ مدفوع ٢٠", () => {
  const customers = [{ id: "c1", name: "قديم", opening_balance: 500 } as unknown as Party];
  const invoices = [
    { id: "i1", party_id: "c1", invoice_type: "credit_sale", total: 50, paid_amount: 20, created_at: "2026-12-20T10:00:00Z" } as unknown as Invoice,
  ];
  const map = devicePartyBalances({ customers, suppliers: [], invoices, payments: [] });

  it("القايمة والرئيسية والتحصيلات بتاخد ٥٣٠ — نفس رقم الكشف", () => {
    expect(map.get("customer:c1")).toBe(530);
  });
});
