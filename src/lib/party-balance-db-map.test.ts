import { describe, expect, it } from "vitest";
import { partyBalanceMapOf } from "./pending";

/**
 * **الخريطة اختصار مش مصدر رقم** (٢٧ ديسمبر ٢٠٢٦، وتغيّرت القاعدة ٣١ ديسمبر ٢٠٢٦).
 *
 * الشاشة (العملاء والرئيسية) بتبني خريطتها بـ`partyBalanceMapOf`. رقم القاعدة يُستخدم **بس** لما
 * يطابق المحسوب من المستندات بالقرش؛ أي فرق ⇒ المحسوب هو الرقم (نفس دالة الكشف)، والفرق يتسجّل في
 * عدّاد التشخيص. الحالات اللي الخريطة مش بتقبل فيها رقم القاعدة:
 *  - رقم مختلف عن المحسوب، أو طرف ناقص من الخريطة،
 *  - الطابور مش فاضي (مستند لسه مش في القاعدة)، أو
 *  - القاعدة مش معتمدة/مش جاهزة (`null`).
 */
const party = { id: "c1", name: "عميل", opening_balance: 0 } as never;
const inv = {
  id: "inv-1",
  number: "00001",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  total: 30,
  paid_amount: 0,
  created_at: "2026-12-24T09:00:00.000Z",
  invoice_items: [],
} as never;
const queued = (id: string, number: string) =>
  ({ localId: id, invoice: { ...(inv as object), id, number }, items: [], createdAt: Date.parse("2026-12-24T09:00:00.000Z") }) as never;

const view = (over: Record<string, unknown>) =>
  partyBalanceMapOf({
    server: { rows: [] } as never,
    serverInvoices: [],
    serverPayments: [],
    customers: [party],
    suppliers: [],
    counts: null,
    queue: [],
    writes: [],
    localPayments: [],
    ...over,
  } as never);

describe("خريطة الأرصدة من قاعدة الجهاز", () => {
  it("القاعدة مطابقة للمحسوب ⇒ تُستخدم كاختصار (نفس الرقم)", () => {
    const db = new Map([["customer:c1", 30]]);
    const v = view({ dbBalances: db, serverInvoices: [inv] });
    expect(v.map.get("customer:c1")).toBe(30);
    expect(v.source).toBe("db");
  });

  it("القاعدة مختلفة عن المحسوب ⇒ المحسوب هو الرقم (مايتعرضش رقم مخزّن قديم)", () => {
    const db = new Map([["customer:c1", 1234.5]]);
    const v = view({ dbBalances: db });
    expect(v.map.get("customer:c1")).toBe(0);
    expect(v.source).toBe("documents");
  });

  it("الطابور مش فاضي ⇒ رقم القاعدة بيتجاهل والحساب العادي بيلعب", () => {
    const db = new Map([["customer:c1", 9999]]);
    const v = view({ dbBalances: db, serverInvoices: [inv], queue: [queued("local-9", "00001")] });
    expect(v.map.get("customer:c1")).toBe(30);
  });

  it("القاعدة مش جاهزة (null) ⇒ الحساب العادي زي الأول", () => {
    const v = view({ dbBalances: null, serverInvoices: [inv], queue: [] });
    expect(v.map.get("customer:c1")).toBe(30);
  });
});
