import { describe, expect, it, vi } from "vitest";
import { partyBalanceMapOf } from "./pending";
import type { Invoice } from "./types";

/**
 * **مرتجع كاش ما يزوّدش مديونية العميل** (٢٤ ديسمبر ٢٠٢٦، ٣٣٣).
 *
 * فاتورة ٣٠ مدفوعة ٣٠ → الرصيد صفر. مرتجع ١٥ بكاش ١٥: العميل رجّع بضاعة بـ١٥ وخد ١٥ كاش،
 * فبيننا وبينه صفر. الكاش كان بيتحسب مرتين (مرة في سطر المرتجع ومرة كسند)، فالشاشة كانت تقول ١٥.
 */
vi.mock("./data", () => ({ chequeDay: (d: string) => d }));

const cashSale = { id: "i1", number: "00001", invoice_type: "cash_sale", party_id: "c1", total: 30, paid_amount: 30, created_at: "2026-12-24T09:00:00.000Z", invoice_items: [] } as unknown as Invoice;

const pendingReturn = {
  localId: "L-1",
  createdAt: Date.now(),
  invoice: {
    invoice_type: "sale_return",
    party_id: "c1",
    subtotal: 15,
    discount: 0,
    total: 15,
    paid_amount: 0,
    refund_kind: "cash",
    refund_cash: 15,
    notes: null,
  },
  items: [],
} as never;

const build = (queue: unknown[]) =>
  partyBalanceMapOf({
    server: { rows: [] } as never,
    serverInvoices: [cashSale],
    serverPayments: [],
    customers: [{ id: "c1", opening_balance: 0 }] as never,
    suppliers: [] as never,
    counts: null,
    queue: queue as never,
    writes: [] as never,
    localPayments: [],
  });

describe("مرتجع كاش على الجهاز", () => {
  it("الرصيد يفضل صفر — الكاش ما يتحسبش مرتين", () => {
    const view = build([pendingReturn]);
    expect(Math.round((view.map.get("customer:c1") ?? 0) * 100) / 100).toBe(0);
  });
});
