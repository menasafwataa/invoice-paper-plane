import { describe, expect, it } from "vitest";
import { parseNumber, round2 } from "./format";
import { buildReport } from "./accounting";

describe("parseNumber", () => {
  it("reads plain and decimal numbers", () => {
    expect(parseNumber("12.5")).toBe(12.5);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("١٢٫٥")).toBe(12.5);
    expect(parseNumber("")).toBe(0);
    expect(parseNumber("abc")).toBe(0);
  });
  it("treats comma groups of 3 as thousands, not decimals", () => {
    expect(parseNumber("1,500")).toBe(1500);
    expect(parseNumber("1,234,567")).toBe(1234567);
    expect(parseNumber("١٬٥٠٠")).toBe(1500);
    expect(parseNumber("1,500.75")).toBe(1500.75);
  });
});

describe("round2", () => {
  it("removes float noise", () => {
    expect(round2(0.1 * 3)).toBe(0.3);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(19.999)).toBe(20);
  });
});

describe("report collections", () => {
  it("adds customer receipt vouchers to cash in", () => {
    const r = buildReport([], [], [], "all", new Date(), [
      { id: "p1", party_type: "customer", party_id: "c", party_name: "x", amount: 300, notes: null, created_at: "2026-11-10T10:00:00Z" } as never,
      { id: "p2", party_type: "supplier", party_id: "s", party_name: "y", amount: 100, notes: null, created_at: "2026-11-10T10:00:00Z" } as never,
    ]);
    expect(r.collections).toBe(300);
    expect(r.supplierPaid).toBe(100);
    expect(r.cashIn).toBe(300);
  });
});

import { agingBuckets } from "./accounting";
import { toCsv } from "./csv";

const mk = (o: Record<string, unknown>) => ({ id: Math.random().toString(36), number: null, invoice_type: "credit_sale", party_id: "c1", party_name: "x", party_phone: null, subtotal: 0, discount: 0, total: 0, paid_amount: 0, notes: null, stock_applied: true, created_at: "2026-01-01T00:00:00Z", ...o }) as never;
const pay = (amount: number, at: string) => ({ id: Math.random().toString(36), party_type: "customer", party_id: "c1", party_name: "x", amount, notes: null, created_at: at }) as never;

describe("agingBuckets", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("buckets unpaid invoices by age", () => {
    const a = agingBuckets("c1", 0, [
      mk({ total: 100, created_at: "2026-11-25T00:00:00Z" }),
      mk({ total: 200, created_at: "2026-10-10T00:00:00Z" }),
      mk({ total: 300, created_at: "2026-09-10T00:00:00Z" }),
      mk({ total: 400, created_at: "2026-05-01T00:00:00Z" }),
    ], [], "customer", now);
    expect([a.d0_30, a.d31_60, a.d61_90, a.over90, a.owed]).toEqual([100, 200, 300, 400, 1000]);
  });
  it("applies payments to the oldest debt first", () => {
    const a = agingBuckets("c1", 0, [
      mk({ total: 400, created_at: "2026-05-01T00:00:00Z" }),
      mk({ total: 100, created_at: "2026-11-25T00:00:00Z" }),
    ], [pay(450, "2026-11-28T00:00:00Z")], "customer", now);
    expect(a.over90).toBe(0);
    expect(a.d0_30).toBe(50);
    expect(a.owed).toBe(50);
  });
  it("opening balance is the oldest debt, overpayment becomes credit, returns reduce debt", () => {
    const a = agingBuckets("c1", 500, [mk({ invoice_type: "sale_return", total: 100 })], [pay(600, "2026-11-28T00:00:00Z")], "customer", now);
    expect(a.owed).toBe(0);
    expect(a.credit).toBe(200);
  });
});

describe("toCsv", () => {
  it("quotes cells, keeps Arabic, escapes quotes and formulas", () => {
    const c = toCsv([["اسم", "قيمة"], ['a"b', 5], ["=SUM(A1)", "-3"]]);
    expect(c.startsWith("\uFEFF\"اسم\",\"قيمة\"")).toBe(true);
    expect(c).toContain('"a""b"');
    expect(c).toContain("\"'=SUM(A1)\"");
    expect(c).toContain('"-3"');
  });
});
