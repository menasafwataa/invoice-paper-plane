import { describe, expect, it } from "vitest";
import { partyBalanceOf } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, Party, Payment } from "./types";

/**
 * الكارت والكشف بيقولوا نفس الرقم — من نفس الدالة.
 *
 * سيناريو مينا: عميل عليه ١٠٠٠، اتحصّل ١٤٠٠، وبعدها ١٠٠٠. أي رقمين مختلفين على نفس الشاشة عيب.
 */
const customer = { id: "c1", name: "اسلام", opening_balance: 0 } as unknown as Party;
const inv = (id: string, total: number): Invoice =>
  ({ id, party_id: "c1", invoice_type: "credit_sale", total, paid_amount: 0, created_at: "2026-12-01T10:00:00Z" }) as unknown as Invoice;
const pay = (id: string, amount: number, day: string): Payment =>
  ({ id, party_type: "customer", party_id: "c1", party_name: "اسلام", amount, direction: "in", created_at: `${day}T10:00:00Z` }) as unknown as Payment;

describe("رقم واحد للرصيد", () => {
  it("الرصيد من الدالة = مجموع القايمة لما كل المستندات موجودة في الاتنين", () => {
    const invoices = [inv("i1", 2400)];
    const payments = [pay("p1", 1400, "2026-12-20"), pay("p2", 1000, "2026-12-16")];
    const fromFunction = partyBalanceOf({ partyId: "c1", partyType: "customer", opening: 0, invoices, payments });
    const fromMap = devicePartyBalances({ customers: [customer], suppliers: [], invoices, payments }).get("customer:c1");
    expect(fromFunction).toBe(0);
    expect(fromMap).toBe(fromFunction);
  });

  it("سند أكبر من الرصيد يخلّي الرصيد سالب (دائن) — مش صفر", () => {
    const invoices = [inv("i1", 1000)];
    const payments = [pay("p1", 1400, "2026-12-20")];
    expect(partyBalanceOf({ partyId: "c1", partyType: "customer", opening: 0, invoices, payments })).toBe(-400);
  });

  it("من غير مستندات الرصيد هو الافتتاحي", () => {
    expect(partyBalanceOf({ partyId: "c1", partyType: "customer", opening: 250, invoices: [], payments: [] })).toBe(250);
  });
});
