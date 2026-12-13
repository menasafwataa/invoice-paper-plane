import { describe, expect, it } from "vitest";
import { buildPlan, matchKey, normalizeName, reconPassed, type PlanContext } from "./plan";
import type { NormalizedImport } from "./model";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2025, 0, 1);

function ctx(existing?: Partial<PlanContext["existing"]>): PlanContext {
  return {
    companyId: "co-1",
    userId: "u-1",
    existing: { products: new Map(), parties: new Map(), ...existing },
  };
}

/** A small fixture: one customer with a cash sale, a partial credit sale, an
 * overpaid credit sale, a collection and a payout; one supplier; junk rows. */
function fixture(): NormalizedImport {
  return {
    formatLabel: "test",
    items: [
      { ref: "i1", name: "فراخ" },
      { ref: "i2", name: "بانيه" },
    ],
    parties: [
      // محمود: (100-100) + (250-100) + (200-250) - 30 collected = 70
      { ref: "m1", name: "محمود", kind: "customer", balance: 70 },
      // مورد: paid out 250 to him -> we owe him 250
      { ref: "m2", name: "مورد", kind: "supplier", balance: 250 },
      // مينا (internal account): sale settled (0) + 50 paid out -> 50
      { ref: "m3", name: "مينا", kind: "customer", balance: 50 },
    ],
    invoices: [
      // cash sale fully paid (net 100)
      { ref: "b1", kind: "cash", partyRef: "m1", partyName: "محمود", dateMs: T0, subtotal: 100, discount: 0, paid: 100, notes: null },
      // credit sale 300, discount 50, paid 100 -> +150 debt
      { ref: "b2", kind: "credit", partyRef: "m1", partyName: "محمود", dateMs: T0 + DAY, subtotal: 300, discount: 50, paid: 100, notes: null },
      // overpaid credit sale: net 200, paid 250 -> -50
      { ref: "b3", kind: "credit", partyRef: "m1", partyName: "محمود", dateMs: T0 + 2 * DAY, subtotal: 200, discount: 0, paid: 250, notes: null },
      // supplier payout voucher (kept as a normal supplier party)
      { ref: "b4", kind: "cash", partyRef: "m3", partyName: "مينا", dateMs: T0 + 3 * DAY, subtotal: 10, discount: 0, paid: 10, notes: null },
    ],
    lines: [
      { ref: "l1", invoiceRef: "b1", itemName: "فراخ", qty: 2, price: 50, total: 100 },
      { ref: "l2", invoiceRef: "b2", itemName: "بانيه", qty: 3, price: 100, total: 300 },
      { ref: "l3", invoiceRef: "b3", itemName: "فراخ", qty: 0.5, price: 400, total: 200 },
      { ref: "l4", invoiceRef: "b4", itemName: "بطاطس", qty: 1, price: 10, total: 10 },
    ],
    vouchers: [
      { ref: "v1", partyRef: "m1", partyName: "محمود", dateMs: T0 + 4 * DAY, amount: 30, notes: "تحصيل" },
      { ref: "v2", partyRef: "m2", partyName: "مورد", dateMs: T0 + 4 * DAY, amount: -250, notes: "صرف" },
      { ref: "v3", partyRef: "m3", partyName: "مينا", dateMs: T0 + 4 * DAY, amount: -50, notes: null },
    ],
    skipped: [{ ref: "BILL_COUNTER", reason: "عداد" }],
    warnings: [],
  };
}

describe("products carry the old program's quantity and prices", () => {
  it("starts an imported item on its own quantity and cost, not zero", () => {
    const data = fixture();
    data.items = [
      { ref: "i1", name: "فراخ", qty: 24, cost: 42.5, price: 50 },
      { ref: "i2", name: "بانيه", qty: 0 },
    ];
    const plan = buildPlan(data, ctx());
    const chicken = plan.products.find((p) => p.name === "فراخ")!;
    expect(chicken.qty).toBe(24);
    expect(chicken.cost_price).toBe(42.5);
    expect(chicken.sale_price).toBe(50);
    // No quantity in the file: the item starts at zero, exactly as before.
    expect(plan.products.find((p) => p.name === "بانيه")!.qty).toBe(0);
  });

  it("falls back to the last sale price when the file has no price", () => {
    const data = fixture();
    data.items = [{ ref: "i1", name: "فراخ", qty: 5 }];
    const plan = buildPlan(data, ctx());
    const chicken = plan.products.find((p) => p.name === "فراخ")!;
    expect(chicken.qty).toBe(5);
    expect(chicken.sale_price).toBe(400); // the last price sold on the fixture's invoices
    expect(chicken.cost_price).toBe(0);
  });
});

describe("buildPlan", () => {
  it("maps cash and credit invoices with net totals and discount", () => {
    const plan = buildPlan(fixture(), ctx());
    const b1 = plan.invoices.find((i) => i.notes === null && i.invoice_type === "cash_sale" && i.subtotal === 100)!;
    expect(b1.total).toBe(100);
    expect(b1.paid_amount).toBe(100);
    const b2 = plan.invoices.find((i) => i.subtotal === 300)!;
    expect(b2.invoice_type).toBe("credit_sale");
    expect(b2.discount).toBe(50);
    expect(b2.total).toBe(250);
    expect(b2.paid_amount).toBe(100);
  });

  it("clamps overpaid invoices and turns the excess into a payment", () => {
    const plan = buildPlan(fixture(), ctx());
    const b3 = plan.invoices.find((i) => i.subtotal === 200 && i.invoice_type === "credit_sale")!;
    expect(b3.paid_amount).toBe(200);
    const over = plan.payments.find((p) => p.notes?.includes("سداد زيادة"));
    expect(over?.amount).toBe(50);
    expect(plan.stats.overpayPayments).toBe(1);
  });

  it("maps vouchers to signed payments", () => {
    const plan = buildPlan(fixture(), ctx());
    const payout = plan.payments.find((p) => p.amount === -250);
    expect(payout?.party_type).toBe("supplier");
  });

  it("reconciles computed balances against source balances", () => {
    const plan = buildPlan(fixture(), ctx());
    const m1 = plan.recon.find((r) => r.name === "محمود")!;
    expect(m1.computed).toBe(70);
    expect(plan.recon.every((r) => r.ok)).toBe(true);
    expect(reconPassed(plan)).toBe(true);
  });

  it("creates products for sold names missing from the item list and keeps fractional qty", () => {
    const plan = buildPlan(fixture(), ctx());
    const names = plan.products.map((p) => p.name);
    expect(names).toContain("بطاطس");
    const line = plan.items.find((i) => i.product_name === "فراخ" && i.qty === 0.5);
    expect(line).toBeTruthy();
  });

  it("latest sale price wins for the product sale price", () => {
    const plan = buildPlan(fixture(), ctx());
    const farakh = plan.products.find((p) => p.name === "فراخ")!;
    expect(farakh.sale_price).toBe(400); // b3 is the newest
  });

  it("reuses existing products and parties by normalized name", () => {
    const existing = {
      products: new Map([[normalizeName("فراخ"), "prod-existing"]]),
      parties: new Map([[matchKey("محمود"), [{ id: "party-existing", kind: "customer" as const, opening_balance: 0 }]]]),
    };
    const plan = buildPlan(fixture(), ctx(existing));
    expect(plan.stats.productsReused).toBe(1);
    expect(plan.stats.partiesReused).toBe(1);
    const b1 = plan.invoices.find((i) => i.subtotal === 100)!;
    expect(b1.party_id).toBe("party-existing");
    const line = plan.items.find((i) => i.product_name === "فراخ")!;
    expect(line.product_id).toBe("prod-existing");
  });

  it("assigns sequential numbers and deterministic ids", () => {
    const a = buildPlan(fixture(), ctx());
    const b = buildPlan(fixture(), ctx());
    expect(a.invoices.map((i) => i.number)).toEqual(["ق-00001", "ق-00002", "ق-00003", "ق-00004"]);
    expect(a.invoices.map((i) => i.id)).toEqual(b.invoices.map((i) => i.id));
    expect(a.items.map((i) => i.id)).toEqual(b.items.map((i) => i.id));
  });

  it("keeps stock_applied false and preserves created_at", () => {
    const plan = buildPlan(fixture(), ctx());
    expect(plan.invoices.every((i) => i.stock_applied === false)).toBe(true);
    expect(plan.invoices[0]!.created_at).toBe(new Date(T0).toISOString());
  });
});

describe("matching against parties that already exist", () => {
  const data = (): NormalizedImport => ({
    formatLabel: "t",
    items: [{ ref: "i1", name: "صنف" }],
    parties: [
      { ref: "p1", name: "احمد سيد", kind: "customer", balance: 50 },
      { ref: "p2", name: "محمود على", kind: "customer", balance: 0 },
      { ref: "p3", name: "شركة النور", kind: "supplier", balance: 20 },
    ],
    invoices: [
      { ref: "b1", kind: "credit", partyRef: "p1", partyName: "احمد سيد", dateMs: T0, subtotal: 100, discount: 0, paid: 50, notes: null },
      { ref: "b2", kind: "credit", partyRef: "p2", partyName: "محمود على", dateMs: T0, subtotal: 10, discount: 0, paid: 10, notes: null },
      { ref: "b3", kind: "credit", partyRef: "p3", partyName: "شركة النور", dateMs: T0, subtotal: 20, discount: 0, paid: 0, notes: null },
    ],
    lines: [],
    vouchers: [],
    skipped: [],
    warnings: [],
  });

  it("matches by the SQL name key, not the raw string", () => {
    // "أحمد سيد" typed with a hamza matches the source's "احمد سيد"
    const existing = { parties: new Map([[matchKey("أحمد سيد"), [{ id: "cust-1", kind: "customer" as const, opening_balance: 0 }]]]) };
    const plan = buildPlan(data(), ctx(existing));
    expect(plan.stats.partiesMatched).toBe(1);
    expect(plan.invoices.find((i) => i.party_name === "احمد سيد")!.party_id).toBe("cust-1");
  });

  it("zeroes an opening balance already on a matched party so it is not counted twice", () => {
    const existing = { parties: new Map([[matchKey("احمد سيد"), [{ id: "cust-1", kind: "customer" as const, opening_balance: 320 }]]]) };
    const plan = buildPlan(data(), ctx(existing));
    expect(plan.stats.balancesCleared).toBe(1);
    expect(plan.zeroCustomers).toEqual(["cust-1"]);
    expect(plan.partyMatches.find((m) => m.name === "احمد سيد")!.clearsBalance).toBe(320);
  });

  it("lists a same-name row of the other kind instead of merging it", () => {
    const existing = { parties: new Map([[matchKey("شركة النور"), [{ id: "cust-9", kind: "customer" as const, opening_balance: 0 }]]]) };
    const plan = buildPlan(data(), ctx(existing));
    const m = plan.partyMatches.find((x) => x.name === "شركة النور")!;
    expect(m.state).toBe("conflict");
    expect(m.reason).toContain("عميل");
    expect(plan.stats.partiesNew).toBe(3); // all three created fresh, none merged
  });

  it("skips the invoices of a name that exists twice rather than guessing", () => {
    const existing = {
      parties: new Map([[matchKey("محمود على"), [
        { id: "a", kind: "customer" as const, opening_balance: 0 },
        { id: "b", kind: "customer" as const, opening_balance: 0 },
      ]]]),
    };
    const plan = buildPlan(data(), ctx(existing));
    expect(plan.invoices.some((i) => i.party_name === "محمود على")).toBe(false);
    expect(plan.partyMatches.find((m) => m.name === "محمود على")!.state).toBe("conflict");
    expect(plan.warnings.join(" ")).toContain("اتخطت");
    // the other parties still import and still reconcile
    expect(plan.recon.every((r) => r.ok)).toBe(true);
  });
});
