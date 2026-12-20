import { describe, expect, it, beforeEach } from "vitest";
import { resolve } from "node:path";
import { compareNewest } from "./invoice-order";
import type { Invoice } from "./types";
import { __setWasmPathOverride } from "./local-db";
import { getLocalDbSession, resetLocalDbSessionForTests } from "./local-db-session";
import { DB_PAGE_SIZE, readDbPage } from "./invoices-db-view";

/**
 * صفحة شاشة الفواتير من القاعدة: الصفوف بنفس ترتيب الشاشة، والعدد والإجماليات من نفس القاعدة.
 * «عرض المزيد» بيقرا الصفحة اللي بعدها بالظبط — لا تكرار ولا صف بيسيب.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const rows: Invoice[] = Array.from({ length: 260 }, (_, n) => ({
  id: `inv-${String(n).padStart(4, "0")}`,
  number: `CS-${1000 + ((n * 17) % 80)}`,
  invoice_type: n % 6 === 0 ? "purchase" : n % 7 === 0 ? "sale_return" : "credit_sale",
  party_id: `c${n % 9}`,
  party_name: `عميل ${n % 9}`,
  total: 100 + n,
  paid_amount: 0,
  created_at: n % 4 === 0 ? "2026-12-18T12:00:00.000Z" : `2026-12-${String(1 + (n % 15)).padStart(2, "0")}T09:00:00.000Z`,
}) as unknown as Invoice);

const snapshot = { invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] };
const expected = [...rows].sort(compareNewest);

describe("صفحة شاشة الفواتير من القاعدة", () => {
  beforeEach(() => resetLocalDbSessionForTests());

  it("قبل ما البناء يخلص: مفيش قراءة (الشاشة تفضل على الذاكرة)", async () => {
    expect(await readDbPage("user-1", 0)).toBeNull();
  });

  it("الصفحة الأولى والعدد والإجماليات", async () => {
    await getLocalDbSession("user-1", { snapshot }).client();
    const first = await readDbPage("user-1", 0);
    expect(first).not.toBeNull();
    expect(first!.total).toBe(rows.length);
    expect(first!.rows.map((r) => r.id)).toEqual(expected.slice(0, DB_PAGE_SIZE).map((r) => r.id));
    const js = rows.reduce((s, i) => s + (i.invoice_type === "credit_sale" ? Number(i.total) : i.invoice_type === "sale_return" ? -Number(i.total) : 0), 0);
    expect(Math.round(first!.netSales * 100) / 100).toBe(Math.round(js * 100) / 100);
  });

  it("«عرض المزيد» بيكمّل من غير تكرار ولا صف ضايع", async () => {
    await getLocalDbSession("user-1", { snapshot }).client();
    const seen: string[] = [];
    for (let offset = 0; offset < rows.length; offset += DB_PAGE_SIZE) {
      const page = await readDbPage("user-1", offset);
      seen.push(...page!.rows.map((r) => r.id));
    }
    expect(seen).toHaveLength(rows.length);
    expect(new Set(seen).size).toBe(rows.length);
    expect(seen).toEqual(expected.map((r) => r.id));
  });
});
