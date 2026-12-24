import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import type { Invoice, Payment } from "./types";

const N = Number(process.env["BENCH_INVOICES"] ?? 0);

describe.skipIf(!N)(`حساب الرصيد السابق على ${N} فاتورة`, () => {
  it("وقت statementRows", () => {
    const invoices = Array.from({ length: N }, (_, i) => ({
      id: `inv-${i}`, number: String(1000 + i), invoice_type: i % 9 === 0 ? "purchase" : "credit_sale",
      party_id: `p-${i % 200}`, party_name: `عميل ${i % 200}`, total: 100 + (i % 900), paid_amount: i % 3 === 0 ? 50 : 0,
      created_at: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(),
      invoice_items: [{ product_id: `pr-${i % 400}`, qty: 1, price: 10, total: 10, discount: 0, unit_factor: 1 }],
    })) as unknown as Invoice[];
    const payments = Array.from({ length: Math.round(N / 4) }, (_, i) => ({
      id: `pay-${i}`, party_id: `p-${i % 200}`, party_type: "customer", direction: "in", amount: 10 + i, created_at: "2026-01-01T00:00:00Z",
    })) as unknown as Payment[];

    const runs: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      statementRows("p-7", 0, invoices, payments, "customer");
      runs.push(performance.now() - t0);
    }
    console.log(`[رصيد] ${N} فاتورة · ${payments.length} سند · statementRows = ${runs.map((r) => Math.round(r)).join(" / ")} مللي`);
    expect(runs.length).toBe(3);
  }, 120_000);
});
