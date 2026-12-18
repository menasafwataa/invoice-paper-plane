import { describe, expect, it } from "vitest";
import { agingBuckets, owedTotal } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * أعمار الديون بقت تتحسب على الجهاز، بنفس `agingBuckets` بس على فهرس (كل طرف ومستنداته).
 *
 * الشاشة بتبني الفهرس مرة واحدة وتنادي الدالة لكل طرف بمستنداته هو، عشان ما تمشيش على كل فواتير
 * الشركة لكل طرف (٢٠٤ طرف × ٩٣٠٠ فاتورة). الاختبار ده بيثبت إن الرقم اللي بيطلع من الفهرس هو نفسه
 * اللي بيطلع من القوائم الكاملة بالحرف — يعني التحسين ما غيّرش ولا قرش.
 */

const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const invoice = (o: Partial<Invoice> & { id: string; party_id: string; total: number }): Invoice =>
  ({
    number: null,
    invoice_type: "credit_sale",
    party_name: "طرف",
    party_phone: null,
    subtotal: o.total,
    discount: 0,
    extra_total: 0,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: at(5),
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

const payment = (o: Partial<Payment> & { party_id: string; amount: number }): Payment =>
  ({
    id: `p-${o.party_id}-${o.amount}-${Math.random().toString(36).slice(2, 7)}`,
    party_type: "customer",
    party_name: "طرف",
    direction: "in",
    created_at: at(2),
    ...o,
  }) as unknown as Payment;

const parties = [
  { id: "c1", opening_balance: 500 },
  { id: "c2", opening_balance: 0 },
  { id: "c3", opening_balance: -150 },
];

const invoices: Invoice[] = [
  invoice({ id: "i1", party_id: "c1", total: 1000, created_at: at(95) }),
  invoice({ id: "i2", party_id: "c1", total: 300, created_at: at(20), paid_amount: 100 }),
  invoice({ id: "i3", party_id: "c2", total: 700, created_at: at(40) }),
  invoice({ id: "i4", party_id: "c2", invoice_type: "sale_return", total: 200, created_at: at(10) }),
  invoice({ id: "i5", party_id: "c3", total: 400, created_at: at(61) }),
  // A document with no party touches nobody's bucket.
  invoice({ id: "i6", party_id: "", total: 9000, created_at: at(5) }),
];

const payments: Payment[] = [
  payment({ party_id: "c1", amount: 400 }),
  payment({ party_id: "c2", amount: 50 }),
  payment({ party_id: "c3", amount: 100, party_type: "customer" }),
];

describe("فهرس الأطراف بيدي نفس رقم القوايم الكاملة", () => {
  const index = () => {
    const invByParty = new Map<string, Invoice[]>();
    for (const inv of invoices) {
      if (!inv.party_id) continue;
      const list = invByParty.get(inv.party_id);
      if (list) list.push(inv);
      else invByParty.set(inv.party_id, [inv]);
    }
    const payByParty = new Map<string, Payment[]>();
    for (const pay of payments) {
      if (!pay.party_id) continue;
      const list = payByParty.get(pay.party_id);
      if (list) list.push(pay);
      else payByParty.set(pay.party_id, [pay]);
    }
    return { invByParty, payByParty };
  };

  it("كل طرف: نفس الخانات ونفس المستحق من الفهرس ومن القوايم الكاملة", () => {
    const { invByParty, payByParty } = index();
    for (const p of parties) {
      const fromIndex = agingBuckets(p.id, p.opening_balance, invByParty.get(p.id) ?? [], payByParty.get(p.id) ?? [], "customer");
      const fromFullLists = agingBuckets(p.id, p.opening_balance, invoices, payments, "customer");
      expect(fromIndex).toEqual(fromFullLists);
    }
  });

  it("«آجل مستحق» على الجهاز = مجموع مستحق كل طرف", () => {
    const total = owedTotal({
      parties,
      rows: [],
      invoices,
      payments,
      partyType: "customer",
      serverAvailable: false,
    });
    const sum = parties.reduce(
      (s, p) => s + agingBuckets(p.id, p.opening_balance, invoices, payments, "customer").owed,
      0,
    );
    expect(total).toBeCloseTo(sum, 6);
  });
});
