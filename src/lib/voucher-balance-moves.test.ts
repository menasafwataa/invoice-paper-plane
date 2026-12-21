import { beforeEach, describe, expect, it } from "vitest";
import type { Invoice, Party, Payment } from "./types";
import { partyBalanceMapOf } from "./pending";

/**
 * **السند بيغيّر الرصيد فعلًا** (٢١ ديسمبر ٢٠٢٦، مينا: «كل اما اعمل سند تدوس حفظ ما حفظش»).
 *
 * الحارس ده بيقيس النتيجة مش الزرار: فاتورة آجلة على العميل، وبعدها سند قبض ⇒ الرصيد ينقص بقيمة
 * السند. وسند صرف لمورد ⇒ اللي علينا ينقص. ولو السند مش في المصدر، الرصيد يفضل زي ما هو (يعني
 * «اتحفظ» من غير ما يتغير حاجة تبقى كذبة).
 */
const invoice = (id: string, type: string, partyId: string, total: number, paid = 0): Invoice =>
  ({
    id,
    number: Number(id.replace(/\D/g, "")) || 1,
    invoice_type: type,
    party_id: partyId,
    party_name: partyId,
    total,
    paid_amount: paid,
    created_at: "2026-12-20T10:00:00Z",
    stock_applied: false,
    invoice_items: [],
  }) as unknown as Invoice;

const voucher = (id: string, partyId: string, amount: number, direction: "in" | "out", partyType: "customer" | "supplier"): Payment =>
  ({
    id,
    party_type: partyType,
    party_id: partyId,
    party_name: partyId,
    amount,
    direction,
    created_at: "2026-12-21T10:00:00Z",
    notes: null,
    method: "نقدي",
    reference: null,
    branch_id: null,
  }) as unknown as Payment;

const base = (invoices: Invoice[], payments: Payment[], customers: Party[], suppliers: Party[]) => ({
  server: { rows: [], withOpening: true } as never,
  serverInvoices: invoices,
  serverPayments: payments,
  customers,
  suppliers,
  counts: null,
  queue: [],
  writes: [],
});

const customer = [{ id: "c1", name: "عميل", opening_balance: 0 } as unknown as Party];
const supplier = [{ id: "s1", name: "مورد", opening_balance: 0 } as unknown as Party];

beforeEach(() => localStorage.clear());

describe("السند بيغيّر رصيد الطرف", () => {
  it("فاتورة آجلة ١٠٠٠ على العميل ⇒ رصيده ١٠٠٠", () => {
    const view = partyBalanceMapOf(base([invoice("i1", "credit_sale", "c1", 1000)], [], customer, []) as never);
    expect(view.map.get("customer:c1")).toBe(1000);
  });

  it("سند قبض ٤٠٠ من نفس العميل ⇒ الرصيد ٦٠٠", () => {
    const view = partyBalanceMapOf(
      base([invoice("i1", "credit_sale", "c1", 1000)], [voucher("p1", "c1", 400, "in", "customer")], customer, []) as never,
    );
    expect(view.map.get("customer:c1")).toBe(600);
  });

  it("فاتورة شراء ٥٠٠ على المورد ⇒ ٥٠٠ (اللي علينا) · وسند صرف ٢٠٠ ⇒ ٣٠٠", () => {
    const before = partyBalanceMapOf(base([invoice("i2", "purchase", "s1", 500)], [], [], supplier) as never);
    expect(before.map.get("supplier:s1")).toBe(500);
    const after = partyBalanceMapOf(
      base([invoice("i2", "purchase", "s1", 500)], [voucher("p2", "s1", 200, "out", "supplier")], [], supplier) as never,
    );
    expect(after.map.get("supplier:s1")).toBe(300);
  });

  it("سند مش موجود في المصدر: الرصيد ما بيتغيّرش (يعني «اتحفظ» من غيره كذبة)", () => {
    const view = partyBalanceMapOf(base([invoice("i1", "credit_sale", "c1", 1000)], [], customer, []) as never);
    expect(view.map.get("customer:c1")).toBe(1000);
  });
});
