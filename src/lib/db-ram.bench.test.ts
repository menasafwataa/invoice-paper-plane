import { describe, expect, it } from "vitest";
import { buildLocalDb, countInvoices, pageInvoices } from "./local-db";
import type { Invoice, Party, Payment, Product } from "./types";

const N = Number(process.env["BENCH_RAM"] ?? 0);
const MB = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
const rss = () => MB(process.memoryUsage().rss);

function snapshot(n: number) {
  const invoices = Array.from({ length: n }, (_, i) => ({
    id: `inv-${i}`,
    number: String(1000 + i),
    invoice_type: i % 9 === 0 ? "purchase" : "credit_sale",
    party_id: `p-${i % 200}`,
    party_name: `عميل ${i % 200}`,
    total: 100 + (i % 900),
    paid_amount: i % 3 === 0 ? 50 : 0,
    created_at: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(),
  })) as unknown as Invoice[];
  const customers = Array.from({ length: 200 }, (_, i) => ({ id: `p-${i}`, name: `عميل ${i}`, opening_balance: 0 })) as unknown as Party[];
  const payments = Array.from({ length: Math.round(n / 4) }, (_, i) => ({
    id: `pay-${i}`, party_id: `p-${i % 200}`, party_type: "customer", direction: "in", amount: 10 + i, created_at: "2026-01-01T00:00:00Z",
  })) as unknown as Payment[];
  const products = Array.from({ length: 400 }, (_, i) => ({ id: `pr-${i}`, name: `صنف ${i}`, qty: i, sale_price: 10, cost_price: 5 })) as unknown as Product[];
  return { invoices, invoice_items: [], customers, suppliers: [], payments, products };
}

describe.skipIf(!N)(`الرام مع ${N.toLocaleString("en-US")} فاتورة`, () => {
  it("بنسجل rss قبل وبعد بناء القاعدة وقراءة صفحة", async () => {
    const snap = snapshot(N);
    const before = rss();
    const db = await buildLocalDb(snap);
    const afterBuild = rss();
    const count = countInvoices(db);
    const page = pageInvoices(db, 0, 50);
    const afterPage = rss();
    console.log(`[رام] ${N} فاتورة · قبل ${before} · بعد البناء ${afterBuild} (+${Math.round((afterBuild - before) * 10) / 10}) · بعد صفحة ${afterPage} · القاعدة ${MB(db.export().length)} ميجا`);
    expect(count).toBe(N);
    expect(page.length).toBe(Math.min(50, N));
    db.close();
  }, 600_000);
});
