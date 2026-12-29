import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildLocalDb, partyLastAtSql } from "./local-db";
import type { Invoice, Party, Payment } from "./types";

/**
 * **آخر حركة لكل طرف من القاعدة = آخر حركة من المستندات** (٢٩ ديسمبر ٢٠٢٦، Phase A).
 *
 * شاشة الأطراف كانت بتحمّل كل الفواتير وكل السندات في الرام عشان ترتّب «الأحدث» بس. القاعدة بقت
 * تجيب `MAX(created_at)` من الفواتير و`MAX(paid_at)` من السندات لكل طرف، والاختبار ده بيقارنها
 * بالحساب اللي الشاشة كانت بتعمله بالحرف على نفس المستندات: الأحدث بيكسب، والطرف اللي ملهوش حركة
 * ما بيطلعش في الخريطة خالص (الشاشة بتاخد تاريخ إنشائه).
 */

const inv = (over: Partial<Invoice> & Pick<Invoice, "id" | "invoice_type">): Invoice =>
  ({
    number: String(1000 + Math.floor(Math.random() * 1000)),
    party_id: null,
    party_name: null,
    subtotal: 0,
    discount: 0,
    discount_kind: "amount",
    discount_pct: 0,
    extra_total: 0,
    total: 0,
    paid_amount: 0,
    refund_kind: null,
    refund_cash: 0,
    notes: null,
    ref_invoice_id: null,
    stock_applied: true,
    warehouse_id: "w1",
    company_id: "co",
    created_by: "u1",
    branch_id: "b1",
    created_at: "2026-12-20T10:00:00.000Z",
    ...over,
  }) as unknown as Invoice;

describe("آخر حركة لكل طرف: SQL = المستندات", () => {
  it("الأحدث بيكسب، والسند بيغلب الفاتورة لو جاء بعده", async () => {
    const customers = [
      { id: "c1", name: "أ", opening_balance: 0 },
      { id: "c2", name: "ب", opening_balance: 0 },
      { id: "c3", name: "بلا حركة", opening_balance: 0 },
    ] as unknown as Party[];
    const invoices: Invoice[] = [
      inv({ id: "i1", invoice_type: "credit_sale", party_id: "c1", total: 100, created_at: "2026-12-01T09:00:00.000Z" }),
      inv({ id: "i2", invoice_type: "credit_sale", party_id: "c1", total: 50, created_at: "2026-12-05T09:00:00.000Z" }),
      inv({ id: "i3", invoice_type: "credit_sale", party_id: "c2", total: 70, created_at: "2026-12-03T09:00:00.000Z" }),
    ];
    const payments: Payment[] = [
      // سند على c2 بعد فاتورته ⇒ تاريخه هو الأحدث
      { id: "p1", party_id: "c2", party_type: "customer", direction: "in", amount: 20, method: "نقدي", created_at: "2026-12-09T08:00:00.000Z", invoice_id: null },
      // سند على c1 قبل آخر فاتورة ⇒ الفاتورة هي الأحدث
      { id: "p2", party_id: "c1", party_type: "customer", direction: "in", amount: 10, method: "نقدي", created_at: "2026-12-02T08:00:00.000Z", invoice_id: null },
    ] as unknown as Payment[];

    const db = await buildLocalDb({ invoices, invoice_items: [], customers, suppliers: [], payments, products: [] });
    const sql = partyLastAtSql(db);

    // نفس حساب الشاشة: الأحدث بين الفواتير والسندات لكل طرف.
    const js = new Map<string, number>();
    const note = (id: string | null | undefined, when: string) => {
      if (!id) return;
      const t = Date.parse(when);
      if (!Number.isFinite(t)) return;
      if ((js.get(id) ?? 0) < t) js.set(id, t);
    };
    for (const i of invoices) note(i.party_id, i.created_at);
    for (const p of payments) note(p.party_id, p.created_at);

    expect([...sql.keys()].sort()).toEqual([...js.keys()].sort());
    for (const [key, at] of js) expect(sql.get(key)).toBe(at);
    expect(sql.has("c3")).toBe(false);
    expect(sql.get("c1")).toBe(Date.parse("2026-12-05T09:00:00.000Z"));
    expect(sql.get("c2")).toBe(Date.parse("2026-12-09T08:00:00.000Z"));
  });
});
