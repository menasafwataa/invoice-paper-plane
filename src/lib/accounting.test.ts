import { describe, expect, it } from "vitest";
import { buildReport, partyBalance, productMovements, stockSign, lastPartyPrices, lastPartyNetPrices } from "./accounting";
import { whatsappUrl } from "./share";
import type { Invoice, Payment, Product } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({
  id: o.id ?? Math.random().toString(36),
  number: null,
  invoice_type: "cash_sale",
  party_id: "c1",
  party_name: "عميل",
  party_phone: null,
  subtotal: 0,
  discount: 0,
  total: 0,
  paid_amount: 0,
  notes: null,
  stock_applied: true,
  created_at: "2026-11-10T10:00:00Z",
  ...o,
});

describe("promotion reporting", () => {
  it("splits gross, line discounts, promo discounts, bonus and invoice discount", () => {
    const items = [
      { product_id: "p1", product_name: "س", unit: "قطعة", qty: 10, price: 10, total: 95, discount: 5, promo_name: "10+", promo_kind: "percent", promo_discount: 5, unit_cost: 6 },
      { product_id: "p1", product_name: "س", unit: "قطعة", qty: 1, price: 0, total: 0, promo_name: "10+", promo_kind: "bonus", promo_discount: 10, unit_cost: 6 },
    ] as never;
    const r = buildReport([inv({ subtotal: 95, discount: 5, total: 90, invoice_items: items })], [], [], "all");
    expect(r.grossSales).toBe(100);
    expect(r.lineDiscounts).toBe(5);
    expect(r.promoDiscounts).toBe(5);
    expect(r.bonusValue).toBe(10);
    expect(r.discounts).toBe(5);
    expect(r.grossProfit).toBe(95 - 66 - 5);
    expect(r.grossSales - r.lineDiscounts - r.discounts).toBe(r.sales);
  });
});

describe("stock direction", () => {
  it("purchases and sale returns add stock", () => {
    expect(stockSign("purchase")).toBe(1);
    expect(stockSign("sale_return")).toBe(1);
  });
  it("sales and purchase returns remove stock", () => {
    expect(stockSign("cash_sale")).toBe(-1);
    expect(stockSign("credit_sale")).toBe(-1);
    expect(stockSign("purchase_return")).toBe(-1);
  });
});

describe("customer balance", () => {
  it("adds the unpaid part of credit sales, subtracts returns and receipts", () => {
    const invoices = [
      inv({ invoice_type: "credit_sale", total: 1000, paid_amount: 200 }),
      inv({ invoice_type: "cash_sale", total: 500, paid_amount: 500 }),
      inv({ invoice_type: "sale_return", total: 100 }),
    ];
    const payments: Payment[] = [{ id: "p", party_type: "customer", party_id: "c1", party_name: null, amount: 300, notes: null, created_at: "" }];
    expect(partyBalance("c1", 50, invoices, payments, "customer")).toBe(50 + 800 - 100 - 300);
  });
});

describe("product movement", () => {
  it("counts sale returns as incoming stock", () => {
    const invoices = [
      inv({ invoice_type: "sale_return", invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 2, price: 10, total: 20 }] }),
      inv({ invoice_type: "cash_sale", invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 5, price: 10, total: 50 }] }),
    ];
    const m = productMovements("x", invoices);
    expect(m.reduce((s, r) => s + r.inQty, 0)).toBe(2);
    expect(m.reduce((s, r) => s + r.outQty, 0)).toBe(5);
  });
});

describe("profit report", () => {
  it("gross profit is sale revenue minus cost minus discount, net subtracts expenses", () => {
    const products: Product[] = [{ id: "x", name: "x", code: null, unit: "قطعة", cost_price: 6, sale_price: 10, qty: 0, min_qty: 0, created_at: "" }];
    const invoices = [inv({ invoice_type: "cash_sale", total: 95, discount: 5, invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 10, price: 10, total: 100 }] })];
    const r = buildReport(invoices, [{ id: "e", description: "بنزين", category: "عام", amount: 15, created_at: "2026-11-10T10:00:00Z" }], products, "all");
    expect(r.grossProfit).toBe(100 - 60 - 5);
    expect(r.netProfit).toBe(35 - 15);
  });
  it("reports gross sales, discounts and extras separately", () => {
    const invoices = [inv({ invoice_type: "cash_sale", subtotal: 100, discount: 5, extra_total: 10, total: 105 })];
    const r = buildReport(invoices, [], [], "all");
    expect(r.grossSales).toBe(100);
    expect(r.lineDiscounts).toBe(0);
    expect(r.discounts).toBe(5);
    expect(r.extras).toBe(10);
    expect(r.sales).toBe(105);
  });
});

describe("party pricing", () => {
  it("uses the latest price sold to that party", () => {
    const invoices = [
      inv({ created_at: "2026-11-01T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 1, price: 9, total: 9 }] }),
      inv({ created_at: "2026-11-05T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 1, price: 11, total: 11 }] }),
    ];
    expect(lastPartyPrices("c1", invoices).get("x")).toBe(11);
  });
});

describe("return pricing (net price per party)", () => {
  it("uses the net price after a manual line discount", () => {
    const invoices = [
      inv({ created_at: "2026-11-01T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 2, price: 100, discount: 10, total: 180 }] }),
    ];
    expect(lastPartyNetPrices("c1", invoices, ["cash_sale", "credit_sale"]).get("x")).toBe(90);
  });
  it("quantity-promotion discounts live in the same percentage, newest invoice wins", () => {
    const invoices = [
      inv({ created_at: "2026-11-01T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 1, price: 100, discount: 0, total: 100 }] }),
      inv({ created_at: "2026-11-05T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 10, price: 100, discount: 25, total: 750, promo_kind: "percent", promo_discount: 250 }] }),
    ];
    expect(lastPartyNetPrices("c1", invoices, ["cash_sale", "credit_sale"]).get("x")).toBe(75);
  });
  it("free bonus units (price 0) never become the price reference", () => {
    const invoices = [
      inv({
        created_at: "2026-11-05T00:00:00Z",
        invoice_items: [
          { product_id: "x", product_name: "x", unit: "u", qty: 10, price: 100, discount: 0, total: 1000, promo_kind: "bonus" },
          { product_id: "x", product_name: "x", unit: "u", qty: 2, price: 0, discount: 0, total: 0, promo_kind: "bonus" },
        ],
      }),
    ];
    expect(lastPartyNetPrices("c1", invoices, ["cash_sale", "credit_sale"]).get("x")).toBe(100);
  });
  it("purchase side reads that supplier's purchase invoices only", () => {
    const invoices = [
      inv({ invoice_type: "purchase", party_id: "s1", created_at: "2026-11-02T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 5, price: 40, discount: 5, total: 190 }] }),
      inv({ created_at: "2026-11-03T00:00:00Z", invoice_items: [{ product_id: "x", product_name: "x", unit: "u", qty: 1, price: 999, total: 999 }] }),
    ];
    expect(lastPartyNetPrices("s1", invoices, ["purchase"]).get("x")).toBe(38);
  });
  it("no history with the party means no reference price", () => {
    expect(lastPartyNetPrices("nobody", [], ["purchase"]).size).toBe(0);
  });
});

describe("whatsapp link", () => {
  it("replaces a leading 0 with the store country code", () => {
    expect(whatsappUrl("hi", "01012345678", "20")).toBe("https://wa.me/201012345678?text=hi");
  });
});

import { invoiceBalance } from "./accounting";
describe("invoiceBalance", () => {
  const p = (o: Partial<Payment>): Payment => ({ id: "p", party_type: "customer", party_id: "c1", party_name: null, amount: 0, notes: null, created_at: "2026-11-01T00:00:00Z", ...o } as Payment);
  it("previous + unpaid part = current, ignoring later records", () => {
    const old = inv({ id: "a", invoice_type: "credit_sale", total: 500, paid_amount: 100, created_at: "2026-11-01T00:00:00Z" });
    const cur = inv({ id: "b", invoice_type: "cash_sale", total: 300, paid_amount: 200, created_at: "2026-11-05T00:00:00Z" });
    const later = inv({ id: "c", invoice_type: "credit_sale", total: 999, created_at: "2026-11-09T00:00:00Z" });
    const b = invoiceBalance(cur, 50, [old, cur, later], [p({ amount: 50, created_at: "2026-11-02T00:00:00Z" })], "customer");
    expect(b).toEqual({ previous: 400, effect: 100, remaining: 100, current: 500 });
  });
  it("a return lowers the balance by its total", () => {
    const old = inv({ id: "a", invoice_type: "purchase", total: 1000, created_at: "2026-11-01T00:00:00Z" });
    const ret = inv({ id: "r", invoice_type: "purchase_return", total: 200, created_at: "2026-11-03T00:00:00Z" });
    expect(invoiceBalance(ret, 0, [old, ret], [], "supplier").current).toBe(800);
  });
});

import { statementInRange } from "./accounting";
describe("statementInRange", () => {
  const rows = [
    { date: "", label: "op", debit: 100, credit: 0, balance: 100 },
    { date: "2026-11-01T12:00:00", label: "a", debit: 50, credit: 0, balance: 150 },
    { date: "2026-11-10T12:00:00", label: "b", debit: 0, credit: 30, balance: 120 },
    { date: "2026-11-20T12:00:00", label: "c", debit: 10, credit: 0, balance: 130 },
  ];
  it("carries earlier balance forward and drops rows after the end date", () => {
    const r = statementInRange(rows, "2026-11-05", "2026-11-15");
    expect(r.map((x) => x.balance)).toEqual([150, 120]);
    expect(r[0]?.debit).toBe(150);
  });
  it("no range keeps all rows", () => {
    expect(statementInRange(rows, "", "")).toHaveLength(4);
  });
});

describe("extra charges", () => {
  it("count in the customer balance through the invoice total and add to profit", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", subtotal: 100, total: 125, paid_amount: 25, extra_total: 25, extra_charges: [{ name: "توصيل", amount: 25 }],
      invoice_items: [{ product_id: null, product_name: "x", unit: "u", qty: 1, price: 100, total: 100, unit_cost: 60 }] });
    expect(partyBalance("c1", 0, [sale], [], "customer")).toBe(100);
    expect(buildReport([sale], [], [], "all").grossProfit).toBe(65);
    expect(buildReport([sale], [], [], "all").sales).toBe(125);
  });
});
