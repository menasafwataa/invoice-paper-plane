import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/license", () => ({ featureUnlocked: () => true }));

import { buildReport } from "./accounting";
import { profitRanking } from "./profit-rank";
import type { Invoice, Product } from "./types";

const DAY = "2026-12-20T09:00:00.000Z";

const invoice = {
  id: "inv-1",
  number: "CS-1",
  invoice_type: "credit_sale",
  total: 1500,
  subtotal: 1500,
  paid_amount: 0,
  discount: 0,
  extra_total: 0,
  party_id: "c1",
  party_name: "عميل",
  created_at: DAY,
  invoice_items: [
    { id: "l1", invoice_id: "inv-1", product_id: "p1", product_name: "بند بتكلفة", qty: 10, price: 100, total: 1000, unit_cost: 45 },
    { id: "l2", invoice_id: "inv-1", product_id: "p2", product_name: "بند بلا تكلفة", qty: 5, price: 100, total: 500, unit_cost: null },
  ],
} as unknown as Invoice;

const products = [
  { id: "p1", name: "بند بتكلفة", cost_price: 45 },
  { id: "p2", name: "بند بلا تكلفة", cost_price: 0 },
] as unknown as Product[];

describe("الربح: رقم واحد من buildReport، والبند بلا تكلفة ظاهر ومتوسّم", () => {
  it("رقم الربح في شاشة الترتيب = رقم buildReport بالقرش", () => {
    const rank = profitRanking([invoice], products, "all", null, new Date(DAY))!;
    const report = buildReport([invoice], [], products, "all", new Date(DAY));
    expect(rank.totalProfit).toBe(report.grossProfit);
    expect(rank.totalProfit).toBe(550);
  });

  it("البند بلا تكلفة لسه في الترتيب ومتوسّم، ومش داخل في رقم الربح", () => {
    const rank = profitRanking([invoice], products, "all", null, new Date(DAY))!;
    const row = rank.items.find((r) => r.productId === "p2");
    expect(row).toBeTruthy();
    expect(row!.uncosted).toBe(true);
    expect(row!.uncostedSales).toBe(500);
    expect(row!.profit).toBe(0);
  });

  it("والبند اللي ليه تكلفة بربحه الصح", () => {
    const rank = profitRanking([invoice], products, "all", null, new Date(DAY))!;
    const row = rank.items.find((r) => r.productId === "p1");
    expect(row!.profit).toBe(550);
    expect(row!.uncosted).toBeUndefined();
  });

  it("سطر «مش محسوب» بيعدّ نفس اللي buildReport بيعدّه", () => {
    const rank = profitRanking([invoice], products, "all", null, new Date(DAY))!;
    const report = buildReport([invoice], [], products, "all", new Date(DAY));
    expect(rank.skippedLines).toBe(report.uncostedLines);
    expect(rank.skippedSales).toBe(report.uncostedSales);
  });
});
