import { describe, expect, it } from "vitest";
import {
  agingBuckets, balanceFromMap, documentProfit, buildReport, invoiceBalance,
  movementWindow, partyBalance, partyBalanceMap, statementRows, voucherEffect,
} from "./accounting";
import { lineTotal } from "./data";
import { round2 } from "./format";
import type { Invoice, InvoiceItem, Payment } from "./types";

const iso = (d: number) => new Date(2026, 10, d, 12, 0, 0).toISOString();

function inv(p: Partial<Invoice> & { id: string }): Invoice {
  return {
    id: p.id, number: p.number ?? p.id, invoice_type: p.invoice_type ?? "credit_sale",
    party_id: p.party_id ?? "c1", party_name: "c", party_phone: null,
    subtotal: p.subtotal ?? 0, discount: p.discount ?? 0, total: p.total ?? 0,
    paid_amount: p.paid_amount ?? 0, notes: null, stock_applied: true,
    created_at: p.created_at ?? iso(1), invoice_items: p.invoice_items ?? [],
    extra_total: p.extra_total ?? 0, extra_charges: p.extra_charges ?? null,
  } as Invoice;
}
function pay(p: Partial<Payment> & { id: string }): Payment {
  return {
    id: p.id, party_type: p.party_type ?? "customer", party_id: p.party_id ?? "c1",
    party_name: "c", amount: p.amount ?? 0, notes: null, created_at: p.created_at ?? iso(1),
    direction: p.direction, group_id: p.group_id, method: p.method ?? null, reference: p.reference ?? null,
  } as Payment;
}
function line(p: Partial<InvoiceItem>): InvoiceItem {
  return {
    product_id: p.product_id ?? "p1", product_name: "x", unit: "قطعة",
    qty: p.qty ?? 1, price: p.price ?? 0, total: p.total ?? 0,
    discount: p.discount ?? 0, unit_factor: 1, unit_cost: p.unit_cost ?? 0,
  } as InvoiceItem;
}

const table: string[] = [];
function check(label: string, expected: unknown, actual: unknown) {
  const ok = JSON.stringify(expected) === JSON.stringify(actual);
  table.push(`${ok ? "PASS" : "FAIL"} ${label} | expected ${JSON.stringify(expected)} | actual ${JSON.stringify(actual)}`);
  expect(actual, label).toEqual(expected);
}

describe("audit: statement of account", () => {
  const invoices = [
    inv({ id: "i1", total: 1000, paid_amount: 300, created_at: iso(1) }),
    inv({ id: "i2", invoice_type: "sale_return", total: 200, created_at: iso(2) }),
    inv({ id: "i3", total: 500, paid_amount: 2000, created_at: iso(3) }),
  ];
  const payments = [
    pay({ id: "p1", amount: 100, created_at: iso(4) }),
    pay({ id: "p2", amount: 50, direction: "out", created_at: iso(5) }),
  ];
  it("running balance", () => {
    const rows = statementRows("c1", 500, invoices, payments, "customer");
    check("balances", [500, 1200, 1000, -500, -600, -550], rows.map((r) => round2(r.balance)));
    check("last row = party balance", -550, round2(partyBalance("c1", 500, invoices, payments, "customer")));
  });
  it("a cash invoice paid at the counter is a line, not «لا توجد حركات»", () => {
    const cash = inv({ id: "k1", invoice_type: "cash_sale", total: 800, paid_amount: 800 });
    const rows = statementRows("c1", 0, [cash], [], "customer");
    check("one line", 1, rows.length);
    check("debit = credit = 800", [800, 800], [round2(rows[0].debit), round2(rows[0].credit)]);
    check("balance did not move", 0, round2(rows[0].balance));
    check("marked settled", true, rows[0].settled === true);
    check("and equals the party balance", 0, round2(partyBalance("c1", 0, [cash], [], "customer")));
  });
  it("split voucher is one row", () => {
    const split = [
      pay({ id: "s1", amount: 60, group_id: "g", method: "نقدي" }),
      pay({ id: "s2", amount: 40, group_id: "g", method: "انستا" }),
    ];
    const rows = statementRows("c1", 0, [], split, "customer");
    check("one row", 1, rows.length);
    check("sum 100", 100, round2(rows[0].credit));
    check("balance -100", -100, round2(rows[0].balance));
  });
  it("pending cheque does not move the balance", () => {
    const rows = statementRows("c1", 500, [inv({ id: "i1", total: 100 })], [], "customer",
      [{ id: "ch1", customer_id: "c1", status: "pending", due_date: "2026-12-20", cheque_number: "9" } as never]);
    check("info row balance", 600, round2(rows[rows.length - 1].balance));
    check("info flagged", true, rows[rows.length - 1].info);
  });
});

describe("audit: invoice balance block", () => {
  const invoices = [
    inv({ id: "i1", total: 1000, paid_amount: 300, created_at: iso(1) }),
    inv({ id: "i2", invoice_type: "sale_return", total: 200, created_at: iso(2) }),
    inv({ id: "i3", total: 500, paid_amount: 2000, created_at: iso(3) }),
  ];
  const payments = [pay({ id: "p1", amount: 100, created_at: iso(2) })];
  it("return block", () => {
    const b = invoiceBalance(invoices[1], 500, invoices, payments, "customer");
    // the voucher is stamped the same instant as the return: invoices come first, then vouchers
    check("previous", 1200, round2(b.previous));
    check("effect", -200, round2(b.effect));
    check("current", 1000, round2(b.current));
  });
  it("overpaid invoice block", () => {
    const b = invoiceBalance(invoices[2], 500, invoices, payments, "customer");
    check("previous", 900, round2(b.previous));
    check("effect", -1500, round2(b.effect));
    check("current", -600, round2(b.current));
  });
});

describe("audit: profit", () => {
  const lines = [line({ product_id: "a", qty: 2, price: 50, total: 100, unit_cost: 30 }),
                 line({ product_id: "b", qty: 1, price: 200, total: 200, unit_cost: 0 })];
  it("sale with discount and extras, one uncosted line", () => {
    const p = documentProfit(inv({ id: "i", total: 285, discount: 30, extra_total: 15, invoice_items: lines }));
    check("profit", 35, round2(p.total));
    check("uncosted lines", 1, p.uncostedLines);
    check("uncosted sales", 200, round2(p.uncostedSales));
  });
  it("return takes back the same profit", () => {
    const orig = inv({ id: "i", total: 285, discount: 30, extra_total: 15, invoice_items: lines });
    const ret = documentProfit(inv({ id: "r", invoice_type: "sale_return", total: 100, invoice_items: [lines[0]] }), orig);
    check("return profit -30", -30, round2(ret.total));
  });
});

describe("audit: report totals", () => {
  it("period totals", () => {
    const invoices = [
      inv({ id: "c", invoice_type: "cash_sale", total: 600, paid_amount: 600 }),
      inv({ id: "cr", total: 400, paid_amount: 100 }),
      inv({ id: "r", invoice_type: "sale_return", total: 100 }),
      inv({ id: "pu", invoice_type: "purchase", total: 500 }),
      inv({ id: "pr", invoice_type: "purchase_return", total: 50 }),
    ];
    const payments = [pay({ id: "p1", amount: 200 }), pay({ id: "p2", party_type: "supplier", amount: 300, direction: "out" })];
    const r = buildReport(invoices, [{ id: "e", amount: 70, created_at: iso(1) } as never], [], "all", new Date(2026, 10, 20), payments);
    check("sales", 1000, round2(r.sales));
    check("cash sales", 600, round2(r.cashSales));
    check("credit sold", 400, round2(r.creditSales));
    check("credit out", 300, round2(r.creditOut));
    check("cash in", 900, round2(r.cashIn));
    check("returns", 100, round2(r.returns));
    check("purchases net", 450, round2(r.purchases));
    check("collections", 200, round2(r.collections));
    check("supplier paid", 300, round2(r.supplierPaid));
    check("expenses", 70, round2(r.expenses));
  });
});

describe("audit: aging", () => {
  it("FIFO settles the oldest debt first", () => {
    const a = agingBuckets("c1", 1000, [inv({ id: "i1", total: 500, created_at: new Date(Date.now() - 30 * 86400000).toISOString() })],
      [pay({ id: "p1", amount: 1200, created_at: new Date().toISOString() })], "customer", new Date());
    check("owed", 300, round2(a.owed));
    check("bucket 0-30", 300, round2(a.d0_30));
    check("credit", 0, round2(a.credit));
    check("oldest", 30, a.oldestDays);
  });
  it("overpayment is credit", () => {
    const a = agingBuckets("c1", 0, [inv({ id: "i1", total: 500, paid_amount: 2000 })], [], "customer", new Date());
    check("owed", 0, round2(a.owed));
    check("credit", 1500, round2(a.credit));
  });
});

describe("audit: stock window", () => {
  it("opening + in - out = closing", () => {
    const w = movementWindow([{ date: iso(1), inQty: 50, outQty: 0 }, { date: iso(2), inQty: 0, outQty: 20 }], 100, { from: "2026-11-01", to: "2026-11-01" });
    check("opening", 70, w.opening);
    check("closing", 120, w.closing);
    check("in", 50, w.totalIn);
  });
});

describe("audit: invariants on random books", () => {
  it("balance, statement, aging and invoice block agree", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let round = 0; round < 200; round++) {
      const invoices: Invoice[] = [];
      const payments: Payment[] = [];
      const n = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < n; k++) {
        const t = rnd();
        const type = t < 0.6 ? "credit_sale" : t < 0.8 ? "cash_sale" : "sale_return";
        const total = Math.round(rnd() * 100000) / 100;
        const paid = type === "sale_return" ? 0 : Math.round(rnd() * 120000) / 100;
        invoices.push(inv({ id: `i${k}`, invoice_type: type as never, total, paid_amount: paid, created_at: iso(1 + k) }));
      }
      const m = Math.floor(rnd() * 4);
      for (let k = 0; k < m; k++) {
        payments.push(pay({ id: `p${k}`, amount: Math.round(rnd() * 50000) / 100, direction: rnd() < 0.2 ? "out" : "in", created_at: iso(1 + Math.floor(rnd() * 6)) }));
      }
      const opening = rnd() < 0.5 ? 0 : Math.round(rnd() * 100000) / 100;
      const bal = round2(partyBalance("c1", opening, invoices, payments, "customer"));
      const fromMap = round2(balanceFromMap(partyBalanceMap(invoices, payments), "customer", "c1", opening));
      expect(fromMap, `map round ${round}`).toBe(bal);
      const rows = statementRows("c1", opening, invoices, payments, "customer");
      const last = round2(rows[rows.length - 1]?.balance ?? opening);
      expect(last, `statement round ${round}`).toBe(bal);
      const ag = agingBuckets("c1", opening, invoices, payments, "customer", new Date(2026, 11, 13));
      expect(round2(ag.owed - ag.credit), `aging round ${round}`).toBe(bal);
      const payTimes = payments.map((m) => new Date(m.created_at).getTime());
      const newest = [...invoices].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).pop()!;
      const isLast = payTimes.every((t) => t < new Date(newest.created_at).getTime());
      const b = invoiceBalance(newest, opening, invoices, payments, "customer");
      if (isLast) expect(round2(b.current), `block round ${round}`).toBe(bal);
    }
  });
});

describe("audit: line total vs the database formula", () => {
  it("phone and database agree", () => {
    const sql = (qty: number, price: number, disc = 0) => {
      const q = Math.round(qty * 1000) / 1000;
      const p = Math.round(price * 100) / 100;
      const d = Math.min(Math.max(disc, 0), 100);
      return Math.round(q * p * (1 - d / 100) * 100) / 100;
    };
    const drift: string[] = [];
    for (const qty of [0.25, 1, 1.5, 2.5, 3, 7, 12.75, 0.333, 1.234]) {
      for (const price of [0.01, 0.05, 0.99, 3.335, 10, 12.75, 99.99, 1234.56]) {
        for (const disc of [0, 5, 12.5, 33.3, 50]) {
          const a = lineTotal(qty, price, disc);
          const b = sql(qty, price, disc);
          if (a !== b) drift.push(`${qty}x${price}-${disc}%: phone ${a} db ${b}`);
        }
      }
    }
    console.log("DRIFT:", drift.length ? drift.join("; ") : "none");
    expect(drift).toEqual([]);
  });
});

describe("audit: rounding", () => {
  it("round2 halves away from zero", () => {
    check("0.005", 0.01, round2(0.005));
    expect(Object.is(round2(-0.005), -0)).toBe(true);
    check("1.005", 1.01, round2(1.005));
    check("2.675", 2.68, round2(2.675));
  });
  it("voucher effect signs", () => {
    check("customer in", -100, voucherEffect("customer", "in", 100));
    check("customer out", 100, voucherEffect("customer", "out", 100));
    check("supplier out", -100, voucherEffect("supplier", "out", 100));
    check("supplier in", 100, voucherEffect("supplier", "in", 100));
  });
});
