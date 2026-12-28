import { balancesFromCopy, balancesTrusted, displayedBalance } from "./accounting";
import {
  markServedFromDevice,
  offlineEpochStorageKey,
  recordCopyFreshness,
  resetServedCopies,
} from "./offline-cache";
import { beforeEach, describe, expect, it } from "vitest";
import { belowCostLines, priceVsCost, liveLineCost, lineProfit, buildReport, balanceFromMap, partyBalanceMap, productMovements, stockSign, lastPartyPrices, lastPartyNetPrices, lineCost, lineHasCost, uncostedItems, invoiceBalance, reportFromIso, windowOf, inRange, movementWindow, movementChain, unexplainedStock, transferMovements, voucherBalanceAfter, agingBuckets, voucherEffect } from "./accounting";
import { whatsappUrl } from "./share";
import { cairoDay } from "./cairo-time";
import { round2 } from "./format";
import type { Invoice, InvoiceItem, Payment, Product } from "./types";
/**
 * **مرجع التست، مش مصدر في البرنامج** (٢٨ ديسمبر ٢٠٢٦): `partyBalance` اتشالت من `accounting.ts`
 * لأنها كانت نسخة تالتة من نفس الحساب ومش موصولة بأي شاشة. التستات هنا بتقارن `statementRows`
 * و`invoiceBalance` بالخريطة الواحدة (`partyBalanceMap` + `balanceFromMap`)، وده اللي الشاشات
 * بتستعمله فعلاً.
 */
const partyBalance = (
  partyId: string,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: "customer" | "supplier",
): number => balanceFromMap(partyBalanceMap(invoices, payments), partyType, partyId, opening);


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

describe("voucher balance", () => {
  const party = { id: "c1", opening_balance: 0 };
  const invoices = [inv({ id: "i1", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: "2026-12-01T10:00:00Z" })];
  const receipts: Payment[] = [{ id: "p1", party_type: "customer", party_id: "c1", party_name: null, amount: 300, notes: null, created_at: "2026-12-02T10:00:00Z" }];

  it("reads the party own running balance at that voucher", () => {
    expect(voucherBalanceAfter(party, invoices, receipts, "customer", "p1")).toBe(700);
  });
  it("is unknown, not zero, when the voucher is not among the rows", () => {
    expect(voucherBalanceAfter(party, invoices, receipts, "customer", "another-voucher")).toBeNull();
  });
  it("is unknown when the party has no rows at all", () => {
    expect(voucherBalanceAfter(party, [], [], "customer", "p1")).toBeNull();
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

describe("a voucher linked to an invoice", () => {
  // The link is a note on the voucher, never a second payment: the balance reads the amount once.
  it("moves the balance exactly like the same voucher with no invoice", () => {
    const invoices = [inv({ invoice_type: "credit_sale", total: 1000, paid_amount: 200 })];
    const plain: Payment[] = [{ id: "p", party_type: "customer", party_id: "c1", party_name: null, amount: 300, notes: null, created_at: "" }];
    const linked: Payment[] = [{ ...plain[0]!, invoice_id: "inv-1" }];
    expect(partyBalance("c1", 0, invoices, linked, "customer")).toBe(partyBalance("c1", 0, invoices, plain, "customer"));
    expect(partyBalance("c1", 0, invoices, linked, "customer")).toBe(800 - 300);
  });
});

describe("product movement", () => {
  /**
   * **المرتجع بيرجّع كمية للرف** (٢٨ ديسمبر ٢٠٢٦): القاعدة ما اتغيّرتش — مرتجع البيع داخل.
   *
   * اللي اتغيّر إن المستند اللي حركته **متطبقة خلاص على `products.qty`** (`stock_applied: true`)
   * ما بيتعدّش تاني في القايمة، وإلا الحركة تتحسب مرتين (١٬٩٥٤ لصنف رصيده ١٢٤). فالاختبار بيمشي
   * على المستندات اللي حركتها **لسه** على المستند: `stock_applied: false` + `includeUnapplied`.
   */
  it("counts sale returns as incoming stock", () => {
    const invoices = [
      inv({ invoice_type: "sale_return", stock_applied: false, invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 2, price: 10, total: 20 }] }),
      inv({ invoice_type: "cash_sale", stock_applied: false, invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 5, price: 10, total: 50 }] }),
    ];
    const m = productMovements("x", invoices, true);
    expect(m.reduce((s, r) => s + r.inQty, 0)).toBe(2);
    expect(m.reduce((s, r) => s + r.outQty, 0)).toBe(5);
  });
});

describe("profit report", () => {
  it("gross profit is sale revenue minus cost minus discount, net subtracts expenses", () => {
    // The cost the line was saved with, not the item's card cost today: the card says 999 here.
    const products: Product[] = [{ id: "x", name: "x", code: null, unit: "قطعة", cost_price: 999, sale_price: 10, qty: 0, min_qty: 0, created_at: "" }];
    const invoices = [inv({ invoice_type: "cash_sale", total: 95, discount: 5, invoice_items: [{ product_id: "x", product_name: "x", unit: "قطعة", qty: 10, price: 10, total: 100, unit_cost: 6 }] })];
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

describe("return profit", () => {
  const line = (qty: number) => ({ product_id: "p1", product_name: "س", unit: "قطعة", qty, price: 10, total: qty * 10, unit_cost: 6 }) as never;
  it("a full return of a discounted sale takes the profit back to zero", () => {
    const sale = inv({ id: "s1", discount: 10, total: 90, invoice_items: [line(10)] });
    const ret = inv({ invoice_type: "sale_return", ref_invoice_id: "s1", total: 100, invoice_items: [line(10)] });
    expect(buildReport([sale, ret], [], [], "all").grossProfit).toBe(0);
  });
  it("a half return gives back half of the invoice discount", () => {
    const sale = inv({ id: "s1", discount: 10, total: 90, invoice_items: [line(10)] });
    const ret = inv({ invoice_type: "sale_return", ref_invoice_id: "s1", total: 50, invoice_items: [line(5)] });
    // sale: 100 - 60 - 10 = 30; return: -(50-30) + 5 = -15
    expect(buildReport([sale, ret], [], [], "all").grossProfit).toBe(15);
  });
});

describe("uncosted items for a chosen window", () => {
  const line = { product_id: "p1", product_name: "س", unit: "قطعة", qty: 1, price: 10, total: 10 } as never;
  const pr = [{ id: "p1", name: "س", cost_price: 0 }] as never;
  it("counts only the lines inside the window, the same ones the report banner counts", () => {
    const inside = inv({ created_at: "2026-11-10T10:00:00", invoice_items: [line] });
    const outside = inv({ created_at: "2026-10-01T10:00:00", invoice_items: [line] });
    const win = { from: "2026-11-01", to: "2026-11-30" };
    const rows = uncostedItems([inside, outside], pr, "custom", new Date("2026-12-03T10:00:00"), win);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.lines).toBe(1);
    expect(buildReport([inside, outside], [], pr, "custom", new Date("2026-12-03T10:00:00"), [], win).uncostedLines).toBe(1);
  });
});

describe("cost is frozen on the line, never read from the item card", () => {
  const mk = (unit_cost: number | null, factor = 1) => ({ product_id: "p1", product_name: "س", unit: "قطعة", qty: 2, price: 100, total: 200, unit_cost, unit_factor: factor }) as never;
  it("a stored cost is used exactly as it was saved", () => {
    expect(lineCost(mk(300))).toBe(300);
  });
  it("a stored zero stays uncosted: today's card cost is not a historical fact", () => {
    expect(lineCost(mk(0))).toBe(0);
    expect(lineHasCost(mk(0))).toBe(false);
  });
  it("a line with no stored cost stays uncosted, whatever its unit factor", () => {
    expect(lineCost(mk(null, 12))).toBe(0);
    expect(lineHasCost(mk(null, 12))).toBe(false);
  });
  it("profit of an old line is its own frozen cost, so a price change today cannot move it", () => {
    const line = mk(300);
    expect(lineProfit(line)).toBe(200 - 2 * 300);
    // The function takes no cost source at all: there is nothing for today's price to leak through.
    expect(lineProfit.length).toBe(1);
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

describe("overpay beyond the old balance", () => {
  it("the excess becomes a credit balance in the party's favor", () => {
    // Customer owes 500, new invoice 500 fully paid, pays 2000 in total: 500 to the invoice + 1500 as a payment.
    const invoices = [inv({ invoice_type: "cash_sale", total: 500, paid_amount: 500 })];
    const payments = [{ id: "p1", party_type: "customer", party_id: "c1", party_name: null, amount: 1500, notes: null, created_at: "2026-11-10T11:00:00Z" } as Payment];
    expect(partyBalance("c1", 500, invoices, payments, "customer")).toBe(-1000);
    const sup = [{ id: "p2", party_type: "supplier", party_id: "s1", party_name: null, amount: 1500, notes: null, created_at: "2026-11-10T11:00:00Z" } as Payment];
    expect(partyBalance("s1", 500, [inv({ invoice_type: "purchase", party_id: "s1", total: 500, paid_amount: 500 })], sup, "supplier")).toBe(-1000);
  });
});

describe("the customer money cards", () => {
  const pay = (o: Partial<Payment>): Payment =>
    ({ id: o.id ?? Math.random().toString(36), party_type: "customer", party_id: "c1", party_name: "عميل", amount: 0, notes: null, created_at: "2026-11-10T10:00:00", method: "نقدي", reference: null, group_id: null, ...o }) as Payment;

  it("splits cash sales from credit sales, and keeps the total collected as their sum with the vouchers", () => {
    const invoices = [
      inv({ id: "a", invoice_type: "cash_sale", total: 500, paid_amount: 500 }),
      inv({ id: "b", invoice_type: "credit_sale", total: 1000, paid_amount: 300 }),
    ];
    const r = buildReport(invoices, [], [], "all", new Date(), [pay({ amount: 200 })]);
    expect(r.cashSales).toBe(500);
    // The whole credit sale, not just the 300 that was paid on it.
    expect(r.creditSales).toBe(1000);
    expect(r.creditOut).toBe(700);
    // 500 cash + 300 paid on credit + 200 collected by voucher.
    expect(r.cashIn).toBe(1000);
    expect(r.collections).toBe(200);
  });

  it("counts only the picked period, like the rest of the report", () => {
    const invoices = [
      inv({ id: "in", invoice_type: "cash_sale", total: 400, paid_amount: 400, created_at: "2026-11-15T10:00:00" }),
      inv({ id: "out", invoice_type: "cash_sale", total: 900, paid_amount: 900, created_at: "2026-12-15T10:00:00" }),
    ];
    const r = buildReport(invoices, [], [], "custom", new Date(), [], { from: "2026-11-01", to: "2026-11-30" });
    expect(r.cashSales).toBe(400);
    expect(r.creditSales).toBe(0);
  });
});

// `invoiceProfit` اتشالت: كانت صيغة ربح تانية جنب `documentProfit` (اللي كل الشاشات والتقارير بتقرا
// منها)، وكل واحدة كانت هتحسب الخصم والضريبة بطريقتها. فخ لأي حد يوصّلها بعد كده.
describe("line cost", () => {
  it("a carton line carries its own saved cost; without one it is uncosted", () => {
    const carton = { product_id: "x", product_name: "x", unit: "كرتونة", qty: 1, price: 1300, discount: 0, total: 1300, unit_factor: 12 };
    expect(lineCost(carton as never)).toBe(0);
    expect(lineCost({ ...carton, unit_cost: 65 } as never)).toBe(65);
  });
});

describe("whatsapp link", () => {
  it("replaces a leading 0 with the store country code", () => {
    expect(whatsappUrl("hi", "01012345678", "20")).toBe("https://wa.me/201012345678?text=hi");
  });
});

describe("invoiceBalance", () => {
  const p = (o: Partial<Payment>): Payment => ({ id: "p", party_type: "customer", party_id: "c1", party_name: null, amount: 0, notes: null, created_at: "2026-11-01T00:00:00Z", ...o } as Payment);
  it("previous + unpaid part = current, ignoring later records", () => {
    const old = inv({ id: "a", invoice_type: "credit_sale", total: 500, paid_amount: 100, created_at: "2026-11-01T00:00:00Z" });
    const cur = inv({ id: "b", invoice_type: "cash_sale", total: 300, paid_amount: 200, created_at: "2026-11-05T00:00:00Z" });
    const later = inv({ id: "c", invoice_type: "credit_sale", total: 999, created_at: "2026-11-09T00:00:00Z" });
    const b = invoiceBalance(cur, 50, [old, cur, later], [p({ amount: 50, created_at: "2026-11-02T00:00:00Z" })], "customer");
    expect(b).toEqual({ previous: 400, effect: 100, remaining: 100, current: 500 });
  });
  it("counts the movements written in the same second, the way the statement does", () => {
    // Noon in Cairo: every invoice of one day carries this exact stamp.
    const at = "2026-12-01T10:00:00.000Z";
    const a = inv({ id: "a", invoice_type: "credit_sale", total: 100, paid_amount: 0, created_at: at });
    const b = inv({ id: "b", invoice_type: "credit_sale", total: 50, paid_amount: 0, created_at: at });
    const balB = invoiceBalance(b, 0, [a, b], [], "customer");
    expect(balB).toEqual({ previous: 100, effect: 50, remaining: 50, current: 150 });
    expect(balB.current).toBe(statementRows("c1", 0, [a, b], [], "customer").at(-1)!.balance);
  });
  it("leaves a cheque stamped at the same noon out of the invoice's previous balance, like the statement", () => {
    const at = "2026-12-01T10:00:00.000Z";
    const a = inv({ id: "a", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: at });
    const cheque = p({ id: "v1", amount: 400, created_at: at });
    const bal = invoiceBalance(a, 0, [a], [cheque], "customer");
    // «السابق» بيستبعد الشيك اللي في نفس اللحظة — زي الكشف بالحرف.
    expect(bal.previous).toBe(0);
    /**
     * **«الرصيد بعد الفاتورة» = سطر الفاتورة في الكشف** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد مراجعة
     * مستقلة): الكشف بيحط الفواتير قبل السندات في نفس اللحظة، فسطر الفاتورة ١٬٠٠٠ وقفل الكشف ٦٠٠.
     * اللي بيتعرض بعد الفاتورة لازم يساوي **سطرها**، والاتنين ما يختلفوش أبدًا.
     */
    const rows = statementRows("c1", 0, [a], [cheque], "customer");
    const row = rows.find((r) => r.invoiceId === "a")!;
    expect(bal.current).toBe(row.balance);
    expect(bal.current).toBe(1000);
  });

  it("سند في نفس لحظة الفاتورة ما بيغيّرش الرصيد بعد الفاتورة", () => {
    const at = "2026-12-01T10:00:00.000Z";
    const a = inv({ id: "a", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: at });
    const cheque = p({ id: "v1", amount: 400, created_at: at });
    // ٢٨ ديسمبر ٢٠٢٦: السند اللي بنفس اللحظة بيقف بعد الفاتورة في الكشف، فسطرها ١٬٠٠٠ — والورق معاه.
    expect(invoiceBalance(a, 0, [a], [cheque], "customer").current).toBe(1000);
    expect(invoiceBalance(a, 0, [a], [], "customer").current).toBe(1000);
    // سند **بعد** الفاتورة بلحظة: ده اللي بيغيّر الرقم فعلاً.
    const later = p({ id: "v2", amount: 400, created_at: "2026-12-01T10:00:01.000Z" });
    expect(invoiceBalance(a, 0, [a], [later], "customer").current).toBe(600);
  });
  it("a return lowers the balance by its total", () => {
    const old = inv({ id: "a", invoice_type: "purchase", total: 1000, created_at: "2026-11-01T00:00:00Z" });
    const ret = inv({ id: "r", invoice_type: "purchase_return", total: 200, created_at: "2026-11-03T00:00:00Z" });
    expect(invoiceBalance(ret, 0, [old, ret], [], "supplier").current).toBe(800);
  });
});

import { statementInRange, statementRows } from "./accounting";
describe("a split collection voucher on the statement", () => {
  const pay = (o: Partial<Payment>): Payment =>
    ({ id: o.id ?? Math.random().toString(36), party_type: "customer", party_id: "c1", party_name: "عميل", amount: 0, notes: null, created_at: "2026-11-10T10:00:00", method: "نقدي", reference: null, group_id: null, ...o }) as Payment;

  it("shows one line for the voucher, with the sum of its parts and their methods", () => {
    const rows = statementRows(
      "c1",
      0,
      [],
      [
        pay({ id: "p1", amount: 500, method: "نقدي", group_id: "g1" }),
        pay({ id: "p2", amount: 300, method: "إنستا باي", reference: "INV-77", group_id: "g1" }),
        pay({ id: "p3", amount: 200, method: "محفظة إلكترونية", group_id: "g1" }),
      ],
      "customer",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.credit).toBe(1000);
    expect(rows[0]!.label).toContain("إنستا باي");
    expect(rows[0]!.parts?.map((p) => p.amount)).toEqual([500, 300, 200]);
    expect(rows[0]!.balance).toBe(-1000);
  });

  it("counts the money once: three parts of one voucher equal one plain voucher of the same total", () => {
    const split = statementRows("c1", 0, [], [
      pay({ id: "p1", amount: 500, group_id: "g1" }),
      pay({ id: "p2", amount: 300, group_id: "g1" }),
      pay({ id: "p3", amount: 200, group_id: "g1" }),
    ], "customer");
    const whole = statementRows("c1", 0, [], [pay({ id: "p9", amount: 1000 })], "customer");
    expect(split[split.length - 1]!.balance).toBe(whole[whole.length - 1]!.balance);
  });

  it("keeps separate vouchers separate, and a cheque reads as a cheque", () => {
    const rows = statementRows("c1", 0, [], [
      pay({ id: "a", amount: 100, group_id: "g1" }),
      pay({ id: "b", amount: 40, group_id: "g1" }),
      pay({ id: "c", amount: 70, method: "شيك", reference: "4451" }),
    ], "customer");
    expect(rows).toHaveLength(2);
    const voucher = rows.find((r) => r.credit === 140);
    const cheque = rows.find((r) => r.credit === 70);
    expect(voucher?.parts?.map((p) => p.amount)).toEqual([100, 40]);
    expect(cheque?.label).toContain("4451");
  });

  it("a part's date is the voucher's earliest part", () => {
    const rows = statementRows("c1", 0, [], [
      pay({ id: "a", amount: 10, group_id: "g", created_at: "2026-11-12T10:00:00" }),
      pay({ id: "b", amount: 10, group_id: "g", created_at: "2026-11-09T10:00:00" }),
    ], "customer");
    expect(rows[0]!.date).toBe("2026-11-09T10:00:00");
  });
});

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

describe("partyBalanceMap", () => {
  const invoices = [
    inv({ id: "i1", invoice_type: "credit_sale", party_id: "c1", total: 800, paid_amount: 300 }),
    inv({ id: "i2", invoice_type: "cash_sale", party_id: "c1", total: 100, paid_amount: 100 }),
    inv({ id: "i3", invoice_type: "sale_return", party_id: "c1", total: 50 }),
    inv({ id: "i4", invoice_type: "purchase", party_id: "s1", total: 900, paid_amount: 400 }),
    inv({ id: "i5", invoice_type: "purchase_return", party_id: "s1", total: 70 }),
  ];
  const payments = [
    { id: "p1", party_type: "customer", party_id: "c1", party_name: null, amount: 120, notes: null, created_at: "2026-11-11T10:00:00Z" },
    { id: "p2", party_type: "supplier", party_id: "s1", party_name: null, amount: -60, notes: null, created_at: "2026-11-11T10:00:00Z" },
  ] as Payment[];
  it("matches partyBalance for every party and type", () => {
    const map = partyBalanceMap(invoices, payments);
    for (const type of ["customer", "supplier"] as const) {
      for (const id of ["c1", "s1"]) {
        for (const opening of [0, 500]) {
          expect(balanceFromMap(map, type, id, opening)).toBeCloseTo(partyBalance(id, opening, invoices, payments, type), 10);
        }
      }
    }
    expect(balanceFromMap(map, "customer", "nobody", 0)).toBe(0);
  });
});

describe("one party's history is enough for one invoice", () => {
  const all = [
    inv({ id: "a", party_id: "c1", total: 100, paid_amount: 40, created_at: "2026-11-01T10:00:00Z" }),
    inv({ id: "b", party_id: "c1", total: 200, paid_amount: 0, created_at: "2026-11-05T10:00:00Z" }),
    inv({ id: "c", party_id: "c2", total: 900, paid_amount: 0, created_at: "2026-11-03T10:00:00Z" }),
    inv({ id: "d", party_id: "s1", invoice_type: "purchase", total: 500, paid_amount: 100, created_at: "2026-11-04T10:00:00Z" }),
  ];
  const payments = [
    { id: "p1", party_type: "customer", party_id: "c1", party_name: "عميل", amount: 50, notes: null, created_at: "2026-11-04T10:00:00Z" },
  ] as Payment[];

  it("gives the same balance from the party's invoices as from all of them", () => {
    const one = all.find((i) => i.id === "b")!;
    const partyOnly = all.filter((i) => i.party_id === "c1");
    expect(invoiceBalance(one, 0, partyOnly, payments, "customer")).toEqual(invoiceBalance(one, 0, all, payments, "customer"));
  });

  it("starts a report range before the first of the Cairo month, and leaves all of history unbounded", () => {
    const now = new Date(2026, 11, 3, 13, 0, 0);
    const from = reportFromIso("month", now);
    expect(from).not.toBeNull();
    // The fetch bound is one day before the month starts; the exact filter is inRange.
    expect(cairoDay(from!)).toBe("2026-11-30");
    expect(reportFromIso("today", now)).toBe(from);
    expect(reportFromIso("all", now)).toBeNull();
  });
});

describe("a line with no cost recorded", () => {
  const line = (o: Record<string, unknown>) => [{ product_id: "p1", product_name: "س", unit: "قطعة", qty: 1, price: 1100, total: 1100, discount: 0, unit_factor: 1, unit_cost: null, ...o }] as never;

  it("is left out of profit and counted, instead of showing the whole sale as profit", () => {
    const r = buildReport([inv({ subtotal: 1100, total: 1100, invoice_items: line({}) })], [], [], "all");
    expect(r.sales).toBe(1100);
    expect(r.grossProfit).toBe(0);
    expect(r.uncostedLines).toBe(1);
    expect(r.uncostedSales).toBe(1100);
  });

  it("still uses a stored snapshot, even when the product's cost changed since", () => {
    const products: Product[] = [{ id: "p1", name: "س", code: null, unit: "قطعة", cost_price: 120, sale_price: 1100, qty: 0, min_qty: 0, created_at: "" }];
    const r = buildReport([inv({ subtotal: 1100, total: 1100, invoice_items: line({ unit_cost: 550 }) })], [], products, "all");
    expect(r.grossProfit).toBe(550);
    expect(r.uncostedLines).toBe(0);
  });


  it("counts a zero product cost as no cost", () => {
    const products: Product[] = [{ id: "p1", name: "س", code: null, unit: "قطعة", cost_price: 0, sale_price: 1100, qty: 0, min_qty: 0, created_at: "" }];
    const r = buildReport([inv({ subtotal: 1100, total: 1100, invoice_items: line({}) })], [], products, "all");
    expect(r.grossProfit).toBe(0);
    expect(r.uncostedLines).toBe(1);
  });
});

describe("a purchase paid in full", () => {
  const buy = (paid: number) => inv({ id: "b1", invoice_type: "purchase", party_id: "s1", total: 1440, paid_amount: paid });

  it("leaves the supplier's balance alone, with no payment row on top", () => {
    const map = partyBalanceMap([buy(1440)], []);
    expect(balanceFromMap(map, "supplier", "s1", 0)).toBe(0);
  });

  it("puts a credit purchase on the supplier's balance", () => {
    const map = partyBalanceMap([buy(0)], []);
    expect(balanceFromMap(map, "supplier", "s1", 0)).toBe(1440);
  });
});

describe("report windows", () => {
  it("a single day is one day", () => {
    expect(windowOf("day", { day: "2026-12-03" })).toEqual({ from: "2026-12-03", to: "2026-12-03" });
  });
  it("a week runs Saturday to Friday", () => {
    expect(windowOf("week", { day: "2026-12-03" })).toEqual({ from: "2026-11-28", to: "2026-12-04" });
  });
  it("a month covers its own last day", () => {
    expect(windowOf("month", { month: "2026-02" })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
  it("two dates in the wrong order are put right", () => {
    expect(windowOf("range", { from: "2026-12-10", to: "2026-12-01" })).toEqual({ from: "2026-12-01", to: "2026-12-10" });
  });
  it("كل الفترات has no window", () => {
    expect(windowOf("all")).toBeNull();
  });
  it("a custom window includes both ends and nothing outside", () => {
    const win = { from: "2026-12-01", to: "2026-12-10" };
    /**
     * **بتوقيت القاهرة صريح، مش توقيت الجهاز** (٢٦ ديسمبر ٢٠٢٦): كان `new Date(y, m, d, ...)` —
     * توقيت الـrunner. على UTC، «١٠ ديسمبر ٢٣:٥٩» بتطلع ١١ ديسمبر في القاهرة، فتقع برّه النافذة
     * والتست يحمر على CI بس. القاعدة اللي بنختبرها هي **يوم القاهرة**، فالتاريخ بيتبني بالقاهرة.
     */
    const pad = (n: number) => String(n).padStart(2, "0");
    const at = (y: number, m: number, d: number, h = 0, min = 0) =>
      new Date(`${y}-${pad(m + 1)}-${pad(d)}T${pad(h)}:${pad(min)}:00+02:00`).toISOString();
    expect(inRange(at(2026, 11, 1), "custom", new Date(), win)).toBe(true);
    expect(inRange(at(2026, 11, 10, 23, 59), "custom", new Date(), win)).toBe(true);
    expect(inRange(at(2026, 10, 30, 23, 0), "custom", new Date(), win)).toBe(false);
    expect(inRange(at(2026, 11, 11), "custom", new Date(), win)).toBe(false);
  });
});

describe("an item's stock over a chosen period", () => {
  const mv = (date: string, inQty: number, outQty: number) => ({ date, inQty, outQty, type: "cash_sale" as const, number: null, party: null, total: 0, invoiceId: "i" });
  // Bought 10 in November, sold 4 on 1 December, sold 2 on 10 December. Ten left today.
  const moves = [mv("2026-11-20T10:00:00+02:00", 10, 0), mv("2026-12-01T10:00:00+02:00", 0, 4), mv("2026-12-10T10:00:00+02:00", 0, 2)];

  it("keeps today's quantity when the period ends today", () => {
    const r = movementWindow(moves, 4, { from: "2026-12-01", to: "2026-12-03" });
    expect(r.closing).toBe(6);
    expect(r.opening).toBe(10);
    expect(r.totalIn).toBe(0);
    expect(r.totalOut).toBe(4);
    expect(r.moves).toHaveLength(1);
  });

  it("takes back what happened after a past period", () => {
    const r = movementWindow(moves, 4, { from: "2026-11-01", to: "2026-11-30" });
    expect(r.opening).toBe(0);
    expect(r.closing).toBe(10);
    expect(r.totalIn).toBe(10);
  });

  it("a period with no movement opens and closes the same", () => {
    const r = movementWindow(moves, 4, { from: "2026-12-05", to: "2026-12-06" });
    expect(r.opening).toBe(6);
    expect(r.closing).toBe(6);
    expect(r.moves).toHaveLength(0);
  });

  it("all time opens at zero and closes at the real quantity", () => {
    const r = movementWindow(moves, 4, null);
    expect(r.opening).toBe(0);
    expect(r.closing).toBe(4);
    expect(r.moves).toHaveLength(3);
  });
});

describe("small stock movement fixes", () => {
  const line = { product_id: "x", product_name: "س", unit: "قطعة", qty: 5, price: 1, total: 5 } as never;
  /**
   * **المستند اللي جوّه الرصيد المخزّن ما بيتعدّش تاني** (٢٨ ديسمبر ٢٠٢٦، قرار مينا «الصح رقم المخزون»).
   *
   * الاختبار ده كان بيعكس القاعدة القديمة (`stock_applied: false` = «ما لمستش المخزون» ⇒ يتشال).
   * القاعدة الجديدة معكوسة: `true` معناها الحركة **جوّه `products.qty`** ⇒ تتشال من الحساب، و`false`
   * معناها لسه على المستند ⇒ تتحسب لما نطلب المستندات غير المطبّقة (`includeUnapplied`).
   */
  it("skips invoices already inside the stored quantity, and counts the ones not applied yet", () => {
    const applied = inv({ id: "a", stock_applied: true, invoice_items: [line] });
    const waiting = inv({ id: "b", stock_applied: false, invoice_items: [line] });
    // الافتراضي: المطبّق بيتشال، وغير المطبّق مش مطلوب ⇒ مفيش صفوف.
    expect(productMovements("x", [applied, waiting]).map((r) => r.invoiceId)).toEqual([]);
    // ولما نطلب اللي لسه ما اتطبّقش: صف واحد بس، وهو المستند المعلّق.
    expect(productMovements("x", [applied, waiting], true).map((r) => r.invoiceId)).toEqual(["b"]);
  });
  it("shows what the lines do not explain, and nothing when they add up", () => {
    const m = productMovements("x", [inv({ id: "a", invoice_type: "purchase", stock_applied: false, invoice_items: [line] })], true);
    expect(unexplainedStock(8, m)).toBe(3);
    expect(unexplainedStock(5, m)).toBe(0);
  });
  it("lists transfers as zero-quantity rows", () => {
    const rows = transferMovements("x", [{ id: "t", product_id: "x", from_warehouse: "w1", to_warehouse: "w2", qty: 4, created_at: "2026-11-11T00:00:00Z" }, { id: "u", product_id: "y", from_warehouse: "w1", to_warehouse: "w2", qty: 1, created_at: "2026-11-11T00:00:00Z" }], (id) => id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "transfer", inQty: 0, outQty: 0, transferQty: 4 });
  });

  it("warns when a line sells at or below cost, with the difference per unit", () => {
    expect(priceVsCost(5, 10)).toEqual({ kind: "below", net: 5, cost: 10, diff: 5 });
    // **المساوي مش أقل** (٢٥ ديسمبر ٢٠٢٦، vc286): البيع بسعر التكلفة بالحرف مش تحذير.
    expect(priceVsCost(10, 10)).toBeNull();
    expect(priceVsCost(12, 10)).toBeNull();
  });

  it("counts the line discount, because that money is not taken", () => {
    expect(priceVsCost(100, 95, 10)).toEqual({ kind: "below", net: 90, cost: 95, diff: 5 });
    expect(priceVsCost(100, 95, 0)).toBeNull();
  });

  it("measures a carton against what a carton cost, not a single piece", () => {
    const cost = new Map([["p1", 20]]);
    const carton = { product_id: "p1", unit_factor: 20, price: 350, qty: 1, total: 350, discount: 0 } as unknown as InvoiceItem;
    // A live check while the line is being written, so the card cost is the right source here.
    const warn = priceVsCost(Number(carton.price), liveLineCost(carton, cost));
    expect(warn).toEqual({ kind: "below", net: 350, cost: 400, diff: 50 });
  });

  it("says nothing about an item nobody priced for purchase", () => {
    expect(priceVsCost(0, 0)).toBeNull();
    expect(priceVsCost(50, 0)).toBeNull();
  });

  it("picks out only the sale lines that went at or below cost, for the manager alert", () => {
    const cost = new Map([["p1", 10], ["p2", 20]]);
    const items = [
      { product_id: "p1", product_name: "شاي", price: 8, qty: 2, total: 16, discount: 0, unit_factor: 1 },
      { product_id: "p2", product_name: "سكر", price: 30, qty: 1, total: 30, discount: 0, unit_factor: 1 },
      { product_id: "p1", product_name: "شاي", price: 10, qty: 1, total: 10, discount: 0, unit_factor: 1 },
    ] as unknown as InvoiceItem[];
    // السطر اللي اتباع بسعر التكلفة بالحرف مش «أقل من التكلفة» — مش داخل في التنبيه.
    expect(belowCostLines(items, cost)).toEqual([{ name: "شاي", price: 8, cost: 10, diff: 2 }]);
  });
});

describe("a balance that is allowed to be shown", () => {
  const map = new Map([["customer:c1", 120]]);
  beforeEach(() => {
    resetServedCopies();
    localStorage.clear();
    recordCopyFreshness("u1", "2026-12-06T00:00:00Z"); // no stamp on the device: nothing proven
  });

  it("uses the server figure as it is when the server already added the opening balance", () => {
    expect(displayedBalance({ map, withOpening: true }, "customer", "c1", 500, undefined)).toBe(120);
    expect(balancesTrusted({ map, withOpening: true }, "customers")).toBe(true);
  });

  it("adds the opening balance only while the party list is the server's", () => {
    expect(displayedBalance({ map, withOpening: false }, "customer", "c1", 500, undefined)).toBe(620);
    expect(balancesTrusted({ map, withOpening: false }, "suppliers")).toBe(true);
  });

  it("refuses a number that mixes a live figure with a party list saved on the device", () => {
    markServedFromDevice("customers", 1700000000000);
    expect(balancesTrusted({ map, withOpening: false }, "customers")).toBe(false);
  });

  it("never shows a two-part figure once either part is a saved copy", () => {
    // A saved party list can predate a reset, so its opening balances cannot be trusted even when
    // the balances beside it came from the device too: that is the -2,099,287 total.
    markServedFromDevice("customers", 1700000000000);
    markServedFromDevice("party_balances", 1700000000000);
    expect(balancesTrusted({ map, withOpening: false }, "customers")).toBe(false);
  });

  it("shows the saved copy once both halves are copies, the opening balance is inside it, and the copy is provably current", () => {
    markServedFromDevice("customers", 1700000000000);
    markServedFromDevice("party_balances", 1700000000000);
    // Offline this start, but the device stamped an epoch on an earlier one and the copy is on it.
    localStorage.setItem(offlineEpochStorageKey("u1"), "2026-12-01T00:00:00Z");
    recordCopyFreshness("u1", null);
    expect(balancesTrusted({ map, withOpening: true }, "customers")).toBe(true);
  });

  it("refuses that same saved figure when the copy cannot be proven current", () => {
    // The copy on his phone was written before the epoch existed, so nothing ties it to the data the
    // company has now: it looks like a whole current figure and carries pre-import opening balances.
    markServedFromDevice("customers", 1700000000000);
    markServedFromDevice("party_balances", 1700000000000);
    expect(balancesTrusted({ map, withOpening: true }, "customers")).toBe(false);
  });

  it("refuses a live balance figure totalled over a saved party list, even with the opening balance inside it", () => {
    // The total walks the list, so a party that exists now and not in the saved list is missing from
    // it: one live half and one cached half make a sum about two different companies.
    markServedFromDevice("customers", 1700000000000);
    expect(balancesTrusted({ map, withOpening: true }, "customers")).toBe(false);
  });

  it("says the figure is a copy even when the cached answer claims it is complete", () => {
    // `withOpening` travels inside the cached answer: one good read ever and it stays true for
    // good, while the server has not answered for the figure in this session at all.
    expect(balancesFromCopy()).toBe(false);
    markServedFromDevice("party_balances", 1700000000000);
    expect(balancesFromCopy()).toBe(true);
    expect(balancesTrusted({ map, withOpening: true }, "customers")).toBe(false);
  });
});

describe("a statement and the party's balance agree", () => {
  // مينا (١٢ ديسمبر): الكشف سطر لكل حركة — الفاتورة بقيمتها الكاملة، والدفع سطر لوحده —
  // عشان يرجع يشوف اتحاسب على إيه واتحصّل منه إيه. السطر الصافي كان بيخفي الاتنين.
  it("shows the invoice at its full value and the payment on its own line", () => {
    const over = inv({ id: "o1", invoice_type: "credit_sale", total: 500, paid_amount: 700 });
    const rows = statementRows("c1", 0, [over], [], "customer");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.debit).toBe(500);
    expect(rows[0]!.credit).toBe(0);
    expect(rows[0]!.balance).toBe(500);
    expect(rows[1]!.debit).toBe(0);
    expect(rows[1]!.credit).toBe(700);
    expect(rows[1]!.balance).toBe(-200);
    // The same figure every other screen shows for this customer.
    expect(rows[rows.length - 1]!.balance).toBe(partyBalance("c1", 0, [over], [], "customer"));
  });

  it("gives an invoice paid in full both lines, closing on zero", () => {
    const paid = inv({ id: "p1", invoice_type: "cash_sale", total: 800, paid_amount: 800 });
    const rows = statementRows("c1", 0, [paid], [], "customer");
    expect(rows).toHaveLength(2);
    expect([rows[0]!.debit, rows[0]!.credit, rows[0]!.balance]).toEqual([800, 0, 800]);
    expect([rows[1]!.debit, rows[1]!.credit, rows[1]!.balance]).toEqual([0, 800, 0]);
  });

  it("ends on the same figure as the balance when invoices, a return and receipts are mixed", () => {
    const a = inv({ id: "a", invoice_type: "credit_sale", total: 1000, paid_amount: 250, created_at: "2026-11-01T10:00:00Z" });
    const b = inv({ id: "b", invoice_type: "credit_sale", total: 400, paid_amount: 600, created_at: "2026-11-02T10:00:00Z" });
    const r = inv({ id: "r", invoice_type: "sale_return", total: 150, created_at: "2026-11-03T10:00:00Z" });
    const payments = [{ id: "x", party_type: "customer", party_id: "c1", party_name: "x", amount: 300, notes: null, created_at: "2026-11-04T10:00:00Z", method: "cash", reference: null, group_id: null } as Payment];
    const rows = statementRows("c1", 50, [a, b, r], payments, "customer");
    expect(rows[rows.length - 1]!.balance).toBe(150);
    expect(rows[rows.length - 1]!.balance).toBe(partyBalance("c1", 50, [a, b, r], payments, "customer"));
  });
});

describe("the age buckets and the balance are one number", () => {
  const party = { id: "c1", opening_balance: 0 };
  it("agrees with the balance when an invoice was paid past its total", () => {
    const invs = [
      inv({ id: "a", total: 1000, paid_amount: 1000, created_at: "2026-11-01T10:00:00Z" }),
      inv({ id: "b", total: 300, paid_amount: 500, created_at: "2026-11-20T10:00:00Z" }),
    ];
    const balance = partyBalance(party.id, party.opening_balance, invs, [], "customer");
    const aging = agingBuckets(party.id, party.opening_balance, invs, [], "customer", new Date(2026, 11, 9));
    expect(aging.owed).toBe(round2(Math.max(balance, 0)));
    expect(aging.owed).toBe(0);
  });

  it("agrees with the balance on a normal account too", () => {
    const invs = [
      inv({ id: "a", total: 1000, paid_amount: 200, created_at: "2026-11-01T10:00:00Z" }),
      inv({ id: "b", total: 400, paid_amount: 0, created_at: "2026-11-25T10:00:00Z" }),
    ];
    const payments = [{ id: "p1", party_type: "customer", party_id: "c1", party_name: "عميل", amount: 300, notes: null, created_at: "2026-11-28T10:00:00Z" }] as Payment[];
    const balance = partyBalance(party.id, party.opening_balance, invs, payments, "customer");
    const aging = agingBuckets(party.id, party.opening_balance, invs, payments, "customer", new Date(2026, 11, 9));
    expect(aging.owed).toBe(round2(Math.max(balance, 0)));
    expect(aging.d0_30 + aging.d31_60 + aging.d61_90 + aging.over90).toBe(aging.owed);
  });
});

describe("voucher direction", () => {
  const voucher = (over: Partial<Payment>): Payment => ({
    id: "p",
    party_type: "customer",
    party_id: "c1",
    party_name: null,
    amount: 300,
    notes: null,
    created_at: "2026-12-02T10:00:00Z",
    ...over,
  });

  it("keeps the number every voucher that already existed always had", () => {
    // Nothing on his phone carries a direction yet. Their effect has to be exactly the old
    // subtraction, for both party types, or a balance moves without anyone recording anything.
    expect(voucherEffect("customer", undefined, 300)).toBe(-300);
    expect(voucherEffect("supplier", undefined, 300)).toBe(-300);
    expect(voucherEffect("customer", null, 300)).toBe(-300);
    // The old app wrote a negative amount when money went out on a customer account.
    expect(voucherEffect("customer", undefined, -250)).toBe(250);
  });

  it("adds a refund to the balance instead of taking from it", () => {
    const invoices = [inv({ invoice_type: "credit_sale", total: 1000, paid_amount: 0 })];
    expect(partyBalance("c1", 0, invoices, [voucher({ direction: "in", amount: 300 })], "customer")).toBe(700);
    expect(partyBalance("c1", 0, invoices, [voucher({ direction: "out", amount: 300 })], "customer")).toBe(1300);
  });

  it("adds a refund from a supplier to what we owe, the mirror of paying him", () => {
    const invoices = [inv({ invoice_type: "purchase", party_id: "s1", total: 1000, paid_amount: 0 })];
    expect(partyBalance("s1", 0, invoices, [voucher({ party_type: "supplier", party_id: "s1", direction: "out", amount: 300 })], "supplier")).toBe(700);
    expect(partyBalance("s1", 0, invoices, [voucher({ party_type: "supplier", party_id: "s1", direction: "in", amount: 300 })], "supplier")).toBe(1300);
  });

  it("leaves an overpayment past zero as the party's credit, which is the rule he chose", () => {
    // «ده يفضل لع 500 عندي»: a customer who paid 600 against a 100 debt is owed 500, and the balance
    // reads -500 rather than stopping at zero. balanceAfterVouchers() is where that rule lives.
    const invoices = [inv({ invoice_type: "credit_sale", total: 100, paid_amount: 0 })];
    const payments = [voucher({ direction: "in", amount: 600 })];
    expect(partyBalance("c1", 0, invoices, payments, "customer")).toBe(-500);
  });

  it("puts a refund on the raising side of the statement and closes on the party balance", () => {
    const invoices = [inv({ id: "i1", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: "2026-12-01T10:00:00Z" })];
    const payments = [voucher({ id: "p1", direction: "out", amount: 200 })];
    const rows = statementRows("c1", 0, invoices, payments, "customer");
    const refund = rows.find((r) => r.paymentId === "p1");
    expect(refund?.debit).toBe(200);
    expect(refund?.credit).toBe(0);
    expect(rows[rows.length - 1]?.balance).toBe(partyBalance("c1", 0, invoices, payments, "customer"));
  });
});

describe("movementChain", () => {
  it("puts a count typed offline in the place it was applied, not the time it was typed", () => {
    // الجرد اتكتب ٠٦:٣٤ وهو أوفلاين، بس اتطبق بعد الفاتورة والتعديل: ١٠٠←٩٥.
    const log = [
      { created_at: "2026-12-14T06:34:00Z", qty_before: 100, qty_after: 95 },
      { created_at: "2026-12-14T08:30:00Z", qty_before: 95, qty_after: 90 },
    ];
    const moves = [{ date: "2026-12-14T08:00:00Z", inQty: 0, outQty: 10 }];
    // الرصيد الحالي ٩٠: الحركات ١٠− و٥− و٥− = ٢٠−، فالافتتاحي ١١٠، والسلسلة:
    // ١١٠ → فاتورة ١٠٠ → جرد ٩٥ → تعديل ٩٠. الجرد اتكتب ٠٦:٣٤ بس مكانه بعد الفاتورة.
    const { rows, opening, closing, broken } = movementChain(90, log, moves);
    expect(opening).toBe(110);
    expect(closing).toBe(90);
    expect(broken).toBe(false);
    expect(rows.map((r) => r.kind)).toEqual(["move", "log", "log"]);
    expect(rows.map((r) => r.after)).toEqual([100, 95, 90]);
    const befores = rows.map((r) => (r.kind === "log" ? r.log.qty_before : null));
    expect(befores).toEqual([null, 100, 95]);
  });

  it("orders and dates by applied_at: a count typed 08:39 and applied 10:05 goes above the 10:00 invoice", () => {
    const log = [
      { created_at: "2026-12-14T08:39:00Z", applied_at: "2026-12-14T10:05:00Z", qty_before: 100, qty_after: 95 },
      { created_at: "2026-12-14T10:30:00Z", applied_at: "2026-12-14T10:30:00Z", qty_before: 95, qty_after: 90 },
    ];
    const moves = [{ date: "2026-12-14T10:00:00Z", inQty: 0, outQty: 10 }];
    const { rows, opening, closing } = movementChain(90, log, moves);
    expect(opening).toBe(110);
    expect(closing).toBe(90);
    // الفاتورة ١٠:٠٠ → الجرد (اتطبق ١٠:٠٥) → التعديل ١٠:٣٠: الترتيب تصاعدي بالوقت المعروض.
    const dates = rows.map((r) => r.date);
    expect(dates).toEqual([
      "2026-12-14T10:00:00Z",
      "2026-12-14T10:05:00Z",
      "2026-12-14T10:30:00Z",
    ]);
    expect([...dates].sort()).toEqual(dates);
    expect(rows.map((r) => r.after)).toEqual([100, 95, 90]);
  });

  it("keeps the chain whole when the log explains the item exactly", () => {
    const log = [{ created_at: "2026-12-14T07:00:00Z", qty_before: 20, qty_after: 25 }];
    const moves = [
      { date: "2026-12-14T08:00:00Z", inQty: 5, outQty: 0 },
      { date: "2026-12-14T09:00:00Z", inQty: 0, outQty: 2 },
    ];
    const { rows, opening, closing } = movementChain(28, log, moves);
    expect(opening).toBe(20);
    expect(closing).toBe(28);
    expect(rows.map((r) => r.after)).toEqual([25, 30, 28]);
  });
});
