// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildLocalDb, handleDbRequest, type SnapshotForDb } from "./local-db";
import { driverOver, type NativeSql } from "./native-driver";
import { migrateToNative, readSnapshotFromSqlJs } from "./db-migration";
import type { DbDriver } from "./db-driver";
import type { DbRequest } from "./local-db";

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
  const customers = Array.from({ length: 30 }, (_, i) => ({
    id: `c${i}`,
    kind: "customer",
    name: `عميل ${i}`,
    opening_balance: i % 5 === 0 ? 75.5 : 0,
  })) as unknown as NonNullable<SnapshotForDb["customers"]>;
  const suppliers = Array.from({ length: 4 }, (_, i) => ({
    id: `s${i}`,
    kind: "supplier",
    name: `مورد ${i}`,
    opening_balance: 0,
  })) as unknown as NonNullable<SnapshotForDb["suppliers"]>;
  const products = Array.from({ length: 20 }, (_, i) => ({
    id: `p${i}`,
    name: `صنف ${i}`,
    qty: i * 2,
    sale_price: 12 + i,
    cost_price: 6 + i,
  })) as unknown as NonNullable<SnapshotForDb["products"]>;

  const invoices: Array<Record<string, unknown>> = [];
  const items: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 120; i += 1) {
    const type = i % 40 === 0 ? "purchase" : i % 61 === 0 ? "sale_return" : i % 3 === 0 ? "cash_sale" : "credit_sale";
    const party = type === "purchase" ? suppliers[i % suppliers.length]! : customers[i % customers.length]!;
    const total = 50 + i * 1.5;
    invoices.push({
      id: `inv${i}`,
      number: `CS-${20000 + i}`,
      invoice_type: type,
      party_id: party.id,
      party_name: party.name,
      total,
      paid_amount: type === "credit_sale" ? Math.round(total / 3) : total,
      created_at: `${day(i)}T09:00:00.000Z`,
    });
    items.push({ id: `l${i}`, invoice_id: `inv${i}`, product_id: `p${i % 20}`, qty: 1 + (i % 3), price: 12, total: 12 * (1 + (i % 3)) });
  }
  const payments = Array.from({ length: 25 }, (_, i) => ({
    id: `pay${i}`,
    party_id: `c${i % 30}`,
    party_type: "customer",
    amount: 40 + i,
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

describe("الترحيل من sql.js للمحرك الأصلي", () => {
  it("بياخد نسخة الأول، وبينقل كل الأرقام زي ما هي", async () => {
    const snap = snapshot();
    const old = await buildLocalDb(snap);
    let backedUp = false;
    const file = join(tmpdir(), `migrate-ok-${process.pid}.db`);
    const fresh = driverOver(nodeSql(file));
    const res = await migrateToNative(old, fresh, async () => {
      backedUp = true;
      return true;
    });
    expect(backedUp).toBe(true);
    expect(res).toEqual({ ok: true, checked: 7 });
    await fresh.close();
    old.close();
  });

  it("لو النسخة ما اتكتبتش، مفيش ترحيل بيبدأ", async () => {
    const old = await buildLocalDb(snapshot());
    const file = join(tmpdir(), `migrate-nobackup-${process.pid}.db`);
    const fresh = driverOver(nodeSql(file));
    const res = await migrateToNative(old, fresh, async () => false);
    expect(res.ok).toBe(false);
    expect(res).toMatchObject({ step: "backup" });
    old.close();
  });

  it("لو رقم اختلف بعد النقل، بيرجع فشل والقاعدة القديمة تفضل شغالة", async () => {
    const snap = snapshot();
    const old = await buildLocalDb(snap);
    const file = join(tmpdir(), `migrate-bad-${process.pid}.db`);
    const real = driverOver(nodeSql(file));
    const liar: DbDriver = {
      kind: "native",
      init: (s2) => real.init(s2),
      close: () => real.close(),
      request: async <T,>(req: DbRequest): Promise<T> =>
        req.kind === "salesTotal" ? (Number(-1) as unknown as T) : real.request<T>(req),
    };
    const before = handleDbRequest(old, { kind: "salesTotal" });
    const res = await migrateToNative(old, liar, async () => true);
    expect(res).toMatchObject({ ok: false, step: "verify" });
    expect(handleDbRequest(old, { kind: "salesTotal" })).toEqual(before);
    old.close();
  });

  it("قراءة النسخة من القاعدة القديمة بترجع نفس الصفوف", async () => {
    const snap = snapshot();
    const old = await buildLocalDb(snap);
    const back = readSnapshotFromSqlJs(old);
    expect(back.invoices?.length).toBe(snap.invoices?.length);
    expect(back.invoice_items?.length).toBe(snap.invoice_items?.length);
    expect(back.customers?.length).toBe(snap.customers?.length);
    expect(back.suppliers?.length).toBe(snap.suppliers?.length);
    expect(back.payments?.length).toBe(snap.payments?.length);
    expect(back.products?.length).toBe(snap.products?.length);
    const rebuilt = await buildLocalDb(back);
    expect(handleDbRequest(rebuilt, { kind: "salesTotal" })).toEqual(handleDbRequest(old, { kind: "salesTotal" }));
    expect(handleDbRequest(rebuilt, { kind: "balances", limit: 30 })).toEqual(
      handleDbRequest(old, { kind: "balances", limit: 30 }),
    );
    rebuilt.close();
    old.close();
  });
});
