import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { createLocalDbClient } from "./local-db-client";
import { __setWasmPathOverride } from "./local-db";
import { salesEffect } from "./accounting";
import type { Invoice } from "./types";

/**
 * حارس عميل القاعدة (٢٠ ديسمبر ٢٠٢٦): نفس البروتوكول في الـworker وفي المسار المباشر، والأرقام
 * اللي بترجع من القاعدة هي نفسها اللي البرنامج بيحسبها.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const N = 1_200;
const invoices: Invoice[] = Array.from({ length: N }, (_, i) => ({
  id: `inv-${i}`,
  number: String(1000 + i),
  invoice_type: i % 5 === 0 ? "sale_return" : "credit_sale",
  party_id: `party-${i % 40}`,
  party_name: `عميل ${i % 40}`,
  total: 100 + i,
  paid_amount: 0,
  created_at: new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString(),
})) as unknown as Invoice[];

describe("عميل القاعدة", () => {
  it("في بيئة بلا Worker بيمشي مباشر، بنفس البروتوكول", async () => {
    const client = createLocalDbClient({ forceInline: true });
    expect(client.mode).toBe("inline");
    await client.init({ invoices });
    await expect(client.request({ kind: "count" })).resolves.toBe(N);
    const page = await client.request<Invoice[]>({ kind: "page", offset: 0, limit: 50 });
    expect(page).toHaveLength(50);
    const page2 = await client.request<Invoice[]>({ kind: "page", offset: 50, limit: 50 });
    expect(page2[0]!.id).not.toBe(page[0]!.id);
    const total = await client.request<number>({ kind: "salesTotal" });
    expect(total).toBe(Math.round(invoices.reduce((s, i) => s + salesEffect(i), 0) * 100) / 100);
  });

  it("طلب قبل التهيئة بيرفض برسالة واضحة", async () => {
    const client = createLocalDbClient({ forceInline: true });
    await expect(client.request({ kind: "count" })).rejects.toThrow("db not ready");
  });

  it("طلب مش معروف بيرجع خطأ مش رمي", async () => {
    const client = createLocalDbClient({ forceInline: true });
    await client.init({ invoices: [] });
    await expect(client.request({ kind: "nope" } as never)).rejects.toThrow();
  });
});
