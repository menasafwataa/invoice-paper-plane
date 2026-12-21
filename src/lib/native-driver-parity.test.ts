// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleDbRequest, buildLocalDb, type DbRequest, type SnapshotForDb } from "./local-db";
import { driverOver, type NativeSql } from "./native-driver";

function nodeSql(file: string): NativeSql {
  let db: DatabaseSync | null = null;
  return {
    async open() {
      db = new DatabaseSync(file);
    },
    async exec(sql: string) {
      db!.exec(sql);
    },
    async run(sql: string, params: unknown[] = []) {
      db!.prepare(sql).run(...(params as never[]));
    },
    async query(sql: string, params: unknown[] = []) {
      return db!.prepare(sql).all(...(params as never[])) as Record<string, unknown>[];
    },
    async close() {
      db?.close();
      db = null;
    },
  };
}

const day = (i: number) =>
  `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`;

function snapshot(): SnapshotForDb {
  const customers = Array.from({ length: 40 }, (_, i) => ({
    id: `c${i}`,
    kind: "customer",
    name: `عميل ${i}`,
    opening_balance: i % 7 === 0 ? 40 : 0,
  })) as unknown as NonNullable<SnapshotForDb["customers"]>;
  const suppliers = Array.from({ length: 5 }, (_, i) => ({
    id: `s${i}`,
    kind: "supplier",
    name: `مورد ${i}`,
    opening_balance: 0,
  })) as unknown as NonNullable<SnapshotForDb["suppliers"]>;
  const products = Array.from({ length: 50 }, (_, i) => ({
    id: `p${i}`,
    name: `صنف ${i}`,
    qty: i * 3,
    sale_price: 10 + i,
    cost_price: 5 + (i % 9),
  })) as unknown as NonNullable<SnapshotForDb["products"]>;

  const invoices: Array<Record<string, unknown>> = [];
  const items: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 300; i += 1) {
    const type = i % 50 === 0 ? "purchase" : i % 97 === 0 ? "sale_return" : i % 3 === 0 ? "cash_sale" : "credit_sale";
    const party = type === "purchase" ? suppliers[i % suppliers.length] : customers[i % customers.length];
    const total = 100 + i;
    invoices.push({
      id: `inv${i}`,
      number: `CS-${10000 + i}`,
      invoice_type: type,
      party_id: party!.id,
      party_name: party!.name,
      total,
      paid_amount: type === "credit_sale" ? Math.round(total / 2) : total,
      created_at: `${day(i)}T09:00:00.000Z`,
    });
    items.push({ id: `l${i}`, invoice_id: `inv${i}`, product_id: `p${i % 50}`, qty: 1 + (i % 4), price: 10, total: 10 * (1 + (i % 4)) });
  }
  const payments = Array.from({ length: 60 }, (_, i) => ({
    id: `pay${i}`,
    party_id: `c${i % 40}`,
    party_type: "customer",
    amount: 25 + i,
    paid_at: `${day(i)}T10:00:00.000Z`,
  }));

  return {
    invoices: invoices as unknown as NonNullable<SnapshotForDb["invoices"]>,
    invoice_items: items,
    customers,
    suppliers,
    products,
    payments: payments as unknown as NonNullable<SnapshotForDb["payments"]>,
  };
}

const REQUESTS: DbRequest[] = [
  { kind: "count" },
  { kind: "salesTotal" },
  { kind: "purchasesTotal" },
  { kind: "paidTotal" },
  { kind: "stockTotal" },
  { kind: "salesMonth", month: "2026-03" },
  { kind: "salesDay", day: "2026-03-04" },
  { kind: "page", offset: 0, limit: 50 },
  { kind: "page", offset: 200, limit: 50 },
  { kind: "balances", limit: 50 },
];

describe("المحرك الأصلي بيرد نفس رد sql.js على نفس الطلبات", () => {
  it("كل طلبات handleDbRequest متطابقة", { timeout: 120_000 }, async () => {
    const snap = snapshot();
    const js = await buildLocalDb(snap);
    const file = join(tmpdir(), `parity-driver-${process.pid}.db`);
    const driver = driverOver(nodeSql(file));
    await driver.init(snap);
    try {
      for (const req of REQUESTS) {
        const expected = handleDbRequest(js, req);
        expect(expected.ok, `sql.js failed on ${req.kind}`).toBe(true);
        const got = await driver.request(req);
        expect(got, `native differs on ${req.kind}`).toEqual((expected as { value: unknown }).value);
      }
    } finally {
      await driver.close();
      js.close();
    }
  });

  it("الترتيب في الصفحة والأرصدة واحد مش بس القيم", { timeout: 120_000 }, async () => {
    const snap = snapshot();
    const js = await buildLocalDb(snap);
    const file = join(tmpdir(), `parity-driver-order-${process.pid}.db`);
    const driver = driverOver(nodeSql(file));
    await driver.init(snap);
    try {
      const page = (await driver.request({ kind: "page", offset: 0, limit: 20 })) as Array<{ id: string }>;
      const pageJs = handleDbRequest(js, { kind: "page", offset: 0, limit: 20 }) as { value: Array<{ id: string }> };
      expect(page.map((r) => r.id)).toEqual(pageJs.value.map((r) => r.id));
      const bal = (await driver.request({ kind: "balances", limit: 10 })) as Array<{ id: string; balance: number }>;
      const balJs = handleDbRequest(js, { kind: "balances", limit: 10 }) as { value: Array<{ id: string; balance: number }> };
      expect(bal).toEqual(balJs.value);
    } finally {
      await driver.close();
      js.close();
    }
  });
});
