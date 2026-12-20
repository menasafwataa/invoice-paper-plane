// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { flushOfflineCache } from "./offline-cache";
import type { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";

/**
 * تكلفة flush النسخة (٢٠ ديسمبر ٢٠٢٦): البرنامج بيعمل flush بعد ٦٠٠ مللي من أي تغيير في الكويري،
 * والـflush بيمشي على كل الكويري. القياس ده على نفس حجم بيانات مينا.
 */
const N = 10_732;

function invoices(): Invoice[] {
  const out: Invoice[] = [];
  for (let i = 0; i < N; i += 1) {
    out.push({ id: `inv-${i}`, number: String(i), invoice_type: "cash_sale", party_id: `p-${i % 400}`, party_name: `عميل ${i % 400}`, subtotal: 100 + i, discount: 0, total: 100 + i, paid_amount: 0, notes: null, stock_applied: true, created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString() } as unknown as Invoice);
  }
  return out;
}

function fakeQc(data: Invoice[]): QueryClient {
  const query = { queryKey: ["invoices"], state: { status: "success", data, dataUpdatedAt: Date.now() } };
  return { getQueryCache: () => ({ getAll: () => [query] }) } as unknown as QueryClient;
}

describe("تكلفة flush", () => {
  it("flush للفواتير كلها", async () => {
    localStorage.clear();
    const rows = invoices();
    const qc = fakeQc(rows);
    const times: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const t = performance.now();
      await flushOfflineCache(qc, "user-perf");
      times.push(Math.round((performance.now() - t) * 10) / 10);
    }
    console.log("FLUSH", JSON.stringify({ rows: rows.length, ms: times }));
    expect(times.length).toBe(3);
  }, 120_000);
});
