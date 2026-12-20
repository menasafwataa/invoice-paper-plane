import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { buildLocalDb, compareWithJs, countInvoices, pageInvoices, partyBalancesSql, salesInMonthSql, salesOnDaySql, stockTotal, paidTotal, salesTotal, __setWasmPathOverride } from "./local-db";
import { salesEffect, salesInMonth, salesOnDay } from "./accounting";
import type { Invoice, Party, Payment, Product } from "./types";

/**
 * **قاعدة البيانات المحلية: نفس الأرقام بالقرش** (٢٠ ديسمبر ٢٠٢٦، قرار مينا على sql.js).
 *
 * الحارس بيبني القاعدة من نفس بيانات مينا، وبيحسب كل رقم مرتين: بالدوال الحالية على المصفوفة،
 * وبـSQL على القاعدة. أي فرق = فشل، والقرار إن ما نكملش.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const N_INV = 10_732;
const N_LINES = 67_000;
const N_PROD = 4_000;
const N_PAY = 3_300;
const N_PARTY = 400;

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 47 * 60_000).toISOString();

function fixture() {
  const invoices: Invoice[] = [];
  const lines: Array<Record<string, unknown>> = [];
  const parties: Party[] = [];
  const payments: Payment[] = [];
  const products: Product[] = [];
  for (let i = 0; i < N_PARTY; i += 1) {
    parties.push({ id: `party-${i}`, name: `عميل ${i}`, opening_balance: i % 7 === 0 ? 500 : 0 } as unknown as Party);
  }
  for (let i = 0; i < N_INV; i += 1) {
    invoices.push({
      id: `inv-${i}`,
      number: String(1000 + i),
      invoice_type: i % 7 === 0 ? "purchase" : i % 11 === 0 ? "sale_return" : i % 3 === 0 ? "credit_sale" : "cash_sale",
      party_id: `party-${i % N_PARTY}`,
      party_name: `عميل ${i % N_PARTY}`,
      subtotal: 1000 + i,
      discount: 0,
      total: 1000 + i,
      paid_amount: i % 2 ? 0 : 500,
      notes: null,
      stock_applied: true,
      created_at: day(i),
    } as unknown as Invoice);
  }
  for (let i = 0; i < N_LINES; i += 1) {
    lines.push({ id: `l-${i}`, invoice_id: `inv-${i % N_INV}`, product_id: `p-${i % N_PROD}`, qty: (i % 5) + 1, price: 10 + (i % 300), total: ((i % 5) + 1) * (10 + (i % 300)) });
  }
  for (let i = 0; i < N_PROD; i += 1) {
    products.push({ id: `p-${i}`, name: `صنف ${i}`, code: `C${i}`, qty: i % 50, unit: "قطعة", sale_price: 10 + i } as unknown as Product);
  }
  for (let i = 0; i < N_PAY; i += 1) {
    payments.push({ id: `pay-${i}`, party_id: `party-${i % N_PARTY}`, amount: 100 + i, method: "cash", paid_at: day(i * 3), created_at: day(i * 3) } as unknown as Payment);
  }
  return { invoices, invoice_items: lines, customers: parties, suppliers: [], payments, products };
}

const cents = (n: number) => Math.round(n * 100) / 100;

describe("القاعدة المحلية", () => {
  it("بتتبني من نفس البيانات، وكل رقم مطابق بالقرش", async () => {
    const snap = fixture();
    const t0 = performance.now();
    const db = await buildLocalDb(snap);
    const buildMs = Math.round(performance.now() - t0);

    const month = snap.invoices[100]!.created_at.slice(0, 7);
    const d = snap.invoices[100]!.created_at.slice(0, 10);
    // **نفس تعريف البرنامج لصافي البيع**: مجموع `salesEffect` (بيع − مرتجع)، مش مجموع الفواتير.
    const jsSales = snap.invoices.reduce((s, i) => s + salesEffect(i), 0);
    const jsPaid = snap.invoices.reduce((s, i) => s + Number(i.paid_amount || 0), 0);
    const jsStock = snap.products.reduce((s, p) => s + Number(p.qty || 0), 0);

    const report = compareWithJs(db, snap, {
      count: snap.invoices.length,
      sales: jsSales,
      paid: jsPaid,
      stock: jsStock,
      month,
      monthSales: salesInMonth(snap.invoices, month),
      day: d,
      daySales: salesOnDay(snap.invoices, d),
    });

    // القياس
    const t1 = performance.now();
    pageInvoices(db, 0, 50);
    const pageMs = Math.round((performance.now() - t1) * 10) / 10;
    const t2 = performance.now();
    partyBalancesSql(db, 50);
    const balancesMs = Math.round((performance.now() - t2) * 10) / 10;
    const t3 = performance.now();
    db.export();
    const exportMs = Math.round((performance.now() - t3) * 10) / 10;
    console.log("LOCALDB", JSON.stringify({ buildMs, pageMs, balancesMs, exportMs, numbers: report.numbers, diffs: report.diffs.length }));

    expect(report.diffs).toEqual([]);
    expect(report.ok).toBe(true);
    expect(countInvoices(db)).toBe(N_INV);
    expect(cents(salesTotal(db))).toBe(cents(jsSales));
    expect(cents(paidTotal(db))).toBe(cents(jsPaid));
    expect(cents(stockTotal(db))).toBe(cents(jsStock));
    expect(cents(salesInMonthSql(db, month))).toBe(cents(salesInMonth(snap.invoices, month)));
    expect(cents(salesOnDaySql(db, d))).toBe(cents(salesOnDay(snap.invoices, d)));
    expect(pageInvoices(db, 0, 50)).toHaveLength(50);
    expect(pageInvoices(db, 0, 50)[0]!.id).toBe("inv-10731");
  }, 120_000);
});
