/**
 * مرتجع الشراء في التقرير: كان الشاشة بتحسبه من **كل** الفواتير بلا فلتر فترة، فكارت «مرتجع الشراء»
 * وورق التقرير كانوا بيقولوا رقم سنة كاملة جنب «مشتريات» الشهر (مراجعة ١٨ ديسمبر ٢٠٢٦).
 * القاعدة: نفس `inRange` بالحرف اللي باقي أرقام التقرير بتستعمله، ومصدر واحد جوه `buildReport`.
 */
import { describe, expect, it } from "vitest";
import { buildReport, type ReportRange } from "./accounting";
import type { Invoice } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({
  id: o.id ?? Math.random().toString(36),
  number: null,
  invoice_type: "cash_sale",
  party_id: "s1",
  party_name: "مورد",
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

const NOV: ReportRange = "custom";
const novWindow = { from: "2026-11-01", to: "2026-11-30" };
const now = new Date("2026-12-03T10:00:00");

const inNovember = inv({ id: "pr-in", invoice_type: "purchase_return", total: 300, created_at: "2026-11-10T10:00:00Z" });
const inDecember = inv({ id: "pr-out", invoice_type: "purchase_return", total: 700, created_at: "2026-12-10T10:00:00Z" });

describe("مرتجع الشراء داخل التقرير", () => {
  it("بيتحسب بفلتر الفترة زي المشتريات بالظبط", () => {
    const r = buildReport([inNovember, inDecember], [], [], NOV, now, [], novWindow);
    expect(r.purchaseReturns).toBe(300);
    expect(r.purchases).toBe(-300);
  });

  it("«كل الفترة» بيجمع المرتجع كله", () => {
    const r = buildReport([inNovember, inDecember], [], [], "all", now);
    expect(r.purchaseReturns).toBe(1000);
    expect(r.purchases).toBe(-1000);
  });

  it("مشتريات ومردودها في نفس الشهر: الصافي صفر والمرتجع بيبان لوحده", () => {
    const purchase = inv({ id: "p1", invoice_type: "purchase", total: 300, created_at: "2026-11-05T10:00:00Z" });
    const r = buildReport([purchase, inNovember], [], [], NOV, now, [], novWindow);
    expect(r.purchases).toBe(0);
    expect(r.purchaseReturns).toBe(300);
  });

  it("فاتورة بيع بترجع مش بتتحسب مرتجع شراء", () => {
    const saleReturn = inv({ id: "sr", invoice_type: "sale_return", total: 120, created_at: "2026-11-12T10:00:00Z" });
    const r = buildReport([saleReturn], [], [], NOV, now, [], novWindow);
    expect(r.purchaseReturns).toBe(0);
    expect(r.returns).toBe(120);
  });
});
