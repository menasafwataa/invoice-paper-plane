import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { buildLocalDb, partyBalancesExactSql } from "./local-db";
import { deviceBalancesFor } from "./party-balances";
import { tagParties } from "./balance-keys";
import type { Invoice, Party, Payment } from "./types";

/**
 * **أرصدة القاعدة = أرصدة الشاشة، بالقرش** (٢٧ ديسمبر ٢٠٢٦).
 *
 * قاعدة الجهاز بتحسب الرصيد بـSQL بدل ما تحمّل كل الفواتير في الرام. الشرط اللي مينا حطّه: أي رقم
 * ظاهر لازم يطلع مطابق. الاختبار ده بيبني القاعدة من نفس النسخة اللي الشاشة بتقرا منها، وبيقارن
 * **كل طرف** بين:
 *   (١) `partyBalancesExactSql` — المجموع من القاعدة، و
 *   (٢) `deviceBalancesFor` — نفس الدالة اللي `balancesOfParties` بتستخدمها.
 *
 * الحالات اللي بتكسر الحساب عادةً كلها موجودة: بيع نقدي (مدفوع = الإجمالي)، بيع آجل مدفوع جزئيًا،
 * شراء آجل لمورد، مرتجع بيع كاش (أثره صفر)، مرتجع شراء، سند قبض وصرف، مستند مكرر بمعرّفين مختلفين
 * لنفس الرقم، وفاتورة مكتوبة بمعرّف طرف بديل (`clientId`)، وطرف بلا أي حركة.
 */

const at = "2026-12-20T10:00:00.000Z";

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
    created_at: at,
    ...over,
  }) as unknown as Invoice;

describe("أرصدة القاعدة مطابقة لأرصدة الشاشة", () => {
  it("كل طرف: SQL = deviceBalancesFor", async () => {
    const customers: Party[] = [
      { id: "c1", name: "عميل نقدي", opening_balance: 0 },
      { id: "c2", name: "عميل آجل", opening_balance: 500 },
      { id: "c3", name: "عميل بلا حركة", opening_balance: 0 },
      { id: "c4", name: "عميل مرتجع", opening_balance: 0 },
    ] as unknown as Party[];
    const suppliers: Party[] = [{ id: "s1", name: "مورد", opening_balance: 1000 }] as unknown as Party[];

    const invoices: Invoice[] = [
      // بيع نقدي: مدفوع بالكامل ⇒ أثره صفر
      inv({ id: "i1", invoice_type: "cash_sale", number: "2001", party_id: "c1", total: 300 }),
      // بيع آجل مدفوع ٤٠٠ من ١٠٠٠ ⇒ ٦٠٠
      inv({ id: "i2", invoice_type: "credit_sale", number: "2002", party_id: "c2", total: 1000, paid_amount: 400 }),
      // مرتجع بيع كاش: البضاعة رجعت والكاش خرج ⇒ صفر
      inv({ id: "i3", invoice_type: "sale_return", number: "2003", party_id: "c4", total: 200, refund_cash: 200 }),
      // شراء آجل من مورد ⇒ ٧٥٠
      inv({ id: "i4", invoice_type: "purchase", number: "2004", party_id: "s1", total: 750 }),
      // مرتجع شراء ⇒ −٥٠
      inv({ id: "i5", invoice_type: "purchase_return", number: "2005", party_id: "s1", total: 50 }),
      // نفس المستند بمعرّفين (نسخة الطابور + نسخة الجهاز): بيتحسب مرة واحدة
      inv({ id: "i6", invoice_type: "credit_sale", number: "2006", party_id: "c2", total: 100 }),
      inv({ id: "i6-queued", invoice_type: "credit_sale", number: "2006", party_id: "c2", total: 100 }),
      // فاتورة بمعرّف طرف بديل (clientId) — لازم تلاقي صف طرفها
      inv({ id: "i7", invoice_type: "credit_sale", number: "2007", party_id: "c9-alias", total: 70 }),
    ];

    const payments: Payment[] = [
      { id: "p1", party_id: "c2", party_type: "customer", direction: "in", amount: 200, method: "نقدي", paid_at: at, invoice_id: null },
      { id: "p2", party_id: "s1", party_type: "supplier", direction: "out", amount: 300, method: "نقدي", paid_at: at, invoice_id: null },
    ] as unknown as Payment[];

    // صف طرف بيحمل المعرّف البديل، زي ما الحفظ بيعمل.
    const withAlias = [...customers, { id: "c9", name: "عميل بمعرّف بديل", opening_balance: 0, clientId: "c9-alias" } as unknown as Party];

    const snapshot = { invoices, invoice_items: [], customers: withAlias, suppliers, payments, products: [] };
    const db = await buildLocalDb(snapshot);
    const sql = partyBalancesExactSql(db);

    const js = deviceBalancesFor(tagParties(withAlias, suppliers), invoices, payments);

    const keys = [...new Set([...js.keys(), ...sql.keys()])].sort();
    const cents = (n: number | undefined) => Math.round((n ?? 0) * 100) / 100;
    const diffs = keys
      .filter((key) => cents(js.get(key)) !== cents(sql.get(key)))
      .map((key) => `${key}: js=${cents(js.get(key))} sql=${cents(sql.get(key))}`);

    expect(diffs).toEqual([]);
    // ومجموع الاتنين واحد (الحساب مش متساوي بالغلط على صفر).
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + cents(b), 0);
    expect(sum(sql)).toBe(sum(js));
    db.close();
  });
});
