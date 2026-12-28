import { describe, expect, it } from "vitest";
import { emptyBackfillState, runBackfill, statementOrder, uniqueDocuments, type BackfillState } from "./balance-backfill";
import type { Invoice, Payment } from "./types";

/**
 * **الترحيل مرة واحدة** (٢٨ ديسمبر ٢٠٢٦): بيكتب بلوك الحساب على الفواتير القديمة ورصيد كل طرف،
 * وبيوقف ويكمّل لو اتقطع، والتشغيل التاني **ما بيغيّرش حاجة**.
 */

const inv = (id: string, day: string, total: number, over: Partial<Invoice> = {}): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "محمود",
    party_phone: null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: day,
    ...over,
  }) as unknown as Invoice;

const invoices = [
  inv("1001", "2026-12-01T10:00:00+00:00", 1000),
  inv("1002", "2026-12-05T10:00:00+00:00", 500),
  inv("1003", "2026-12-06T10:00:00+00:00", 200),
  // فاتورة مكرّرة بنفس النوع والرقم: مستند واحد، ما تتكتبش مرتين.
  inv("1003dup", "2026-12-06T10:00:00+00:00", 200, { number: "1003" }),
  // فاتورة بلا طرف: بتفضل لحظية وما بتتكتبش.
  inv("2001", "2026-12-07T10:00:00+00:00", 300, { party_id: null }),
];

const payments = [
  { id: "v1", party_id: "p1", party_type: "customer", amount: 200, direction: "in", created_at: "2026-12-04T10:00:00+00:00" },
] as unknown as Payment[];

function harness(state: BackfillState, opts: { chunk?: number; cancelAfter?: number } = {}) {
  const rows = new Map<string, Invoice>();
  const balances = new Map<string, number>();
  let writes = 0;
  let saved = { ...state };
  const deps = {
    invoices,
    payments,
    opening: new Map([["p1", 0]]),
    writeInvoice: async (row: Invoice) => {
      writes += 1;
      rows.set(row.id, row);
    },
    writeBalance: (partyId: string, balance: number) => balances.set(partyId, balance),
    state,
    saveState: (next: BackfillState) => {
      saved = { ...next };
    },
    chunk: opts.chunk ?? 200,
    yieldToUi: async () => undefined,
    // `exactOptionalPropertyTypes`: الخاصية الاختيارية ما تتكتبش بـ`undefined`، تتشال.
    ...(opts.cancelAfter ? { cancelled: () => writes >= (opts.cancelAfter as number) } : {}),
  };
  return { deps, rows, balances, writes: () => writes, saved: () => saved };
}

describe("الترحيل", () => {
  it("بيكتب بلوك كل فاتورة ليها طرف، وبيسيب اللي بلا طرف، والمكرر مرة واحدة", async () => {
    const h = harness(emptyBackfillState());
    const done = await runBackfill(h.deps);
    expect(done.done).toBe(true);
    expect(done.written).toBe(3);
    expect(done.parties).toBe(1);
    expect([...h.rows.keys()].sort()).toEqual(["1001", "1002", "1003"]);
    expect(h.rows.get("1001")!.balance_block).toMatchObject({ previous: 0, grand: 1000, current: 1000 });
    expect(h.rows.get("1002")!.balance_block).toMatchObject({ previous: 1000, grand: 1500, current: 1500 });
    expect(h.rows.get("1003")!.balance_block).toMatchObject({ previous: 1500, grand: 1700, current: 1700 });
    // الرصيد = ١٠٠٠ + ٥٠٠ + ٢٠٠ − سند ٢٠٠
    expect(h.balances.get("p1")).toBe(1500);
  });

  it("التشغيل التاني ما بيكتبش ولا صف ولا بيغيّر رقم", async () => {
    const h = harness(emptyBackfillState());
    const first = await runBackfill(h.deps);
    const writesAfterFirst = h.writes();
    const before = new Map([...h.rows].map(([id, row]) => [id, JSON.stringify(row)]));
    const second = await runBackfill({ ...h.deps, state: first });
    expect(second.written).toBe(first.written);
    expect(h.writes()).toBe(writesAfterFirst);
    expect(new Map([...h.rows].map(([id, row]) => [id, JSON.stringify(row)]))).toEqual(before);
  });

  it("لو اتقطع في النص بيكمل من مكانه، ومفيش صف بيتكتب مرتين", async () => {
    const h = harness(emptyBackfillState(), { chunk: 1, cancelAfter: 2 });
    const partial = await runBackfill(h.deps);
    expect(partial.done).toBe(false);
    expect(partial.written).toBe(2);
    const resumed = harness(partial, { chunk: 1 });
    const done = await runBackfill(resumed.deps);
    expect(done.done).toBe(true);
    expect(done.written).toBe(3);
    expect([...resumed.rows.keys()]).toEqual(["1003"]);
    expect(resumed.rows.get("1003")!.balance_block).toMatchObject({ previous: 1500 });
  });

  it("ترتيب الكشف والمستند الواحد", () => {
    const sorted = [...invoices].sort(statementOrder).map((i) => i.id);
    expect(sorted[0]).toBe("1001");
    expect(uniqueDocuments(invoices).map((i) => i.id)).toEqual(["1001", "1002", "1003", "2001"]);
  });
});
