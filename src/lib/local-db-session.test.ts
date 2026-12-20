import { describe, expect, it, vi, beforeEach } from "vitest";
import { resolve } from "node:path";
import { compareNewest } from "./invoice-order";
import type { Invoice } from "./types";
import { __setWasmPathOverride } from "./local-db";
import { getLocalDbSession, resetLocalDbSessionForTests } from "./local-db-session";

/**
 * جلسة القاعدة: بناء واحد للشاشات كلها، وأول صفحة بنفس ترتيب الشاشة.
 *
 * لو كل شاشة بنت قاعدة لوحدها، جهاز المندوب هيبني ٨٢٤ مللي × عدد الشاشات. ولو الصفحة اللي
 * بترجع من الجلسة مش بنفس ترتيب `compareNewest`، الشاشة هتعرض صفوف مش اللي المفروض تتعرض.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const rows: Invoice[] = Array.from({ length: 120 }, (_, n) => ({
  id: `inv-${String(n).padStart(4, "0")}`,
  number: `CS-${1000 + ((n * 13) % 90)}`,
  invoice_type: "credit_sale",
  party_id: `c${n % 5}`,
  party_name: `عميل ${n % 5}`,
  total: 100 + n,
  paid_amount: 0,
  created_at: n % 3 === 0 ? "2026-12-18T12:00:00.000Z" : `2026-12-${String(1 + (n % 20)).padStart(2, "0")}T09:00:00.000Z`,
}) as unknown as Invoice);

const snapshot = { invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] };

describe("جلسة قاعدة الجهاز", () => {
  beforeEach(() => resetLocalDbSessionForTests());

  it("بناء واحد للجلسة، ونفس العميل لكل طلب", async () => {
    const a = getLocalDbSession("user-1", { snapshot });
    const b = getLocalDbSession("user-1", { snapshot });
    const [ca, cb] = await Promise.all([a.client(), b.client()]);
    expect(ca).not.toBeNull();
    expect(ca).toBe(cb);
    expect(a.current()).toBe(ca);
  });

  it("قبل ما البناء يخلص، الشاشة بتاخد null وبتكمل بالذاكرة", () => {
    const s = getLocalDbSession("user-1", { snapshot });
    expect(s.current()).toBeNull();
  });

  it("أول صفحة من القاعدة = أول صفحة بترتيب الشاشة", async () => {
    const s = getLocalDbSession("user-1", { snapshot });
    const client = await s.client();
    const page = await client!.request<Invoice[]>({ kind: "page", offset: 0, limit: 50 });
    expect(page.map((r) => r.id)).toEqual([...rows].sort(compareNewest).slice(0, 50).map((r) => r.id));
  });

  it("شركة تانية = بناء جديد", async () => {
    const first = await getLocalDbSession("user-1", { snapshot }).client();
    resetLocalDbSessionForTests();
    const second = await getLocalDbSession("user-2", { snapshot }).client();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });
});
