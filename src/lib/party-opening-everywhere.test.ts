import { describe, expect, it } from "vitest";
import { partyBalanceMapOf, type PartyBalanceSources } from "./pending";
import type { Invoice, Party, Payment } from "./types";

/**
 * **الافتتاحي في كل مكان، من مصدره** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc249).
 *
 * كشف «أحمد علي» بيطبع ٤٥٢ (٥٠٠ افتتاحي + ٩٨ مدين − ١٤٦ دائن)، والقايمة والتحصيلات والكشف المجمّع
 * كانوا بيقولوا ٤٨ — الافتتاحي كان موجود في `pending-opening` على الجهاز، والقايمة بتقرا صف الطرف
 * اللي فيه صفر. القاعدة: نفس `openingForPaper` اللي الكشف بيستخدمها، قبل أي حساب.
 */
const party = (id: string, opening: number): Party => ({ id, name: `طرف ${id}`, opening_balance: opening } as unknown as Party);
const sale = (id: string, partyId: string, total: number, paid: number): Invoice =>
  ({ id, number: id, invoice_type: "credit_sale", party_id: partyId, party_name: "طرف", total, paid_amount: paid, created_at: "2026-12-24T09:00:00Z" }) as unknown as Invoice;
const receipt = (id: string, partyId: string, amount: number): Payment =>
  ({ id, party_id: partyId, party_type: "customer", direction: "in", amount, created_at: "2026-12-24T10:00:00Z" }) as unknown as Payment;

function sources(openings?: Map<string, number>): PartyBalanceSources {
  return {
    server: { rows: [], withOpening: true } as never,
    serverInvoices: [sale("i1", "c1", 98, 0)],
    serverPayments: [receipt("p1", "c1", 146)],
    customers: [party("c1", 0), party("c2", 200)],
    suppliers: [],
    counts: null,
    queue: [],
    writes: [],
    localPayments: [],
    openings,
  } as PartyBalanceSources;
}

describe("الافتتاحي من مخزنه في كل الحسابات", () => {
  it("طرف افتتاحي ٥٠٠ + مستندات (مدين ٩٨ · دائن ١٤٦) ← ٤٥٢", () => {
    const map = partyBalanceMapOf(sources(new Map([["c1", 500]]))).map;
    expect(map.get("customer:c1")).toBe(452);
  });

  it("طرف افتتاحي بس ← ٢٠٠", () => {
    const map = partyBalanceMapOf(sources(new Map([["c2", 200]]))).map;
    expect(map.get("customer:c2")).toBe(200);
  });

  it("من غير مخزن افتتاحي: صف الطرف هو المصدر (ما بيتغيّرش)", () => {
    const map = partyBalanceMapOf(sources()).map;
    expect(map.get("customer:c2")).toBe(200);
    expect(map.get("customer:c1")).toBe(-48);
  });
});
