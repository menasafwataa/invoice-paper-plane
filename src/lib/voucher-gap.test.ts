import { describe, expect, it } from "vitest";
import { voucherRowsNotInList } from "./local-payments";
import { partyBalanceMapOf } from "./pending";
import type { Invoice, Party, Payment } from "./types";

/**
 * **السند ما يغيبش من الرصيد بين الإرسال ووصول القايمة** (٢٢ ديسمبر ٢٠٢٦، مينا: عميل عليه ١٠٠٠،
 * سند قبض ١٠٠٠، والرصيد فضل ١٠٠٠).
 *
 * الحالة اللي بتكسر: السند اتحفظ على الجهاز → الطابور بعته → السيرفر رجّعه (`sent`) → القايمة في
 * الذاكرة لسه ما اتحدّثتش. القاعدة القديمة كانت بتشيله من نسخة الجهاز بمجرد `sent`، فما كانش محسوب
 * في أي مكان.
 */
const customer = { id: "c1", name: "عميل", opening_balance: 0 } as unknown as Party;
/**
 * **`payment_recorded: true`** (٢٥ ديسمبر ٢٠٢٦): الفواتير الجديدة بتسجّل `paid_amount` صريح، فالصفر
 * معناه «مادفعش» — العميل مديون ١٠٠٠. الفواتير القديمة (بلا الحقل) بتفضل على قاعدة «النقدي مدفوع
 * بالكامل»، فما حدش رصيده بيتغيّر.
 */
const invoice = {
  id: "i1",
  party_id: "c1",
  invoice_type: "cash_sale",
  total: 1000,
  paid_amount: 0,
  payment_recorded: true,
  created_at: "2026-12-20T10:00:00Z",
} as unknown as Invoice;
const voucher = { id: "v1", party_type: "customer", party_id: "c1", party_name: "عميل", amount: 1000, direction: "in", created_at: "2026-12-22T10:00:00Z" } as unknown as Payment;

describe("سند قبض ١٠٠٠ على عميل عليه ١٠٠٠", () => {
  it("لو السند اترفع والقايمة لسه ما وصلتش، الرصيد لسه صفر", () => {
    const rows = voucherRowsNotInList([voucher], { v1: { sync: "sent", at: 1 } }, new Set());
    expect(rows.map((r) => r.id)).toEqual(["v1"]);
    const view = partyBalanceMapOf({
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [invoice],
      serverPayments: [],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: rows,
    });
    expect(view.map.get("customer:c1")).toBe(0);
  });

  it("لما القايمة توصل، السند يخرج من نسخة الجهاز — وما بيتحسبش مرتين", () => {
    const rows = voucherRowsNotInList([voucher], { v1: { sync: "sent", at: 1 } }, new Set(["v1"]));
    expect(rows).toEqual([]);
    const view = partyBalanceMapOf({
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [invoice],
      serverPayments: [voucher],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: rows,
    });
    expect(view.map.get("customer:c1")).toBe(0);
  });

  it("القاعدة القديمة (مش sent) كانت بتسيب الرصيد ١٠٠٠ — ده العيب اللي اتصلح", () => {
    const sync: Record<string, { sync: string; at: number }> = { v1: { sync: "sent", at: 1 } };
    const oldRows = [voucher].filter((p) => sync[p.id!] && sync[p.id!]!.sync !== "sent") as Payment[];
    expect(oldRows).toEqual([]);
    const view = partyBalanceMapOf({
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [invoice],
      serverPayments: [],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: oldRows,
    });
    expect(view.map.get("customer:c1")).toBe(1000);
  });

  it("سند ٥٠٠ من ١٠٠٠ يخلّي الباقي ٥٠٠", () => {
    const half = { ...voucher, id: "v2", amount: 500 } as Payment;
    const view = partyBalanceMapOf({
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [invoice],
      serverPayments: [],
      customers: [customer],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: [half],
    });
    expect(view.map.get("customer:c1")).toBe(500);
  });
});
