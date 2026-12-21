import { cairoDay, cairoMonth } from "./cairo-time";
import { numberTail } from "./invoice-order";
import { SCHEMA, type DbRequest, type SnapshotForDb } from "./local-db";
import type { DbDriver } from "./db-driver";

type Row = Record<string, unknown>;

export interface NativeSql {
  open(): Promise<void>;
  exec(sql: string): Promise<void>;
  run(sql: string, params?: unknown[]): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
}

const Q = {
  count: "SELECT COUNT(*) AS v FROM invoices",
  salesTotal: "SELECT COALESCE(SUM(sales_effect),0) AS v FROM invoices",
  paidTotal: "SELECT COALESCE(SUM(paid),0) AS v FROM invoices",
  stockTotal: "SELECT COALESCE(SUM(qty),0) AS v FROM products",
  purchasesTotal:
    "SELECT COALESCE(SUM(CASE WHEN type = 'purchase' THEN total WHEN type = 'purchase_return' THEN -total ELSE 0 END),0) AS v FROM invoices",
  salesMonth: "SELECT COALESCE(SUM(sales_effect),0) AS v FROM invoices WHERE cairo_month = ?",
  salesDay: "SELECT COALESCE(SUM(sales_effect),0) AS v FROM invoices WHERE cairo_day = ?",
  page: "SELECT payload FROM invoices ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
  balances: `SELECT p.id AS id,
           COALESCE(p.opening_balance,0)
           + COALESCE((SELECT SUM(i.total) FROM invoices i WHERE i.party_id = p.id AND i.type IN ('cash_sale','credit_sale','purchase')),0)
           - COALESCE((SELECT SUM(pay.amount) FROM payments pay WHERE pay.party_id = p.id),0)
           AS balance
    FROM parties p
    ORDER BY balance DESC
    LIMIT ?`,
};

const num = (row: Row | undefined): number => (row ? Number(row["v"]) || 0 : 0);

async function loadSnapshot(sql: NativeSql, snap: SnapshotForDb): Promise<void> {
  const invoices = snap.invoices ?? [];
  const items = snap.invoice_items ?? [];
  const parties = [...(snap.customers ?? []), ...(snap.suppliers ?? [])];
  const payments = snap.payments ?? [];
  const products = snap.products ?? [];

  const insInv =
    "INSERT OR REPLACE INTO invoices (id, number, type, party_id, party_name, number_tail, total, paid, created_at, updated_at, ref_invoice_id, created_by, branch_id, payload, cairo_day, cairo_month, sales_effect) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
  for (const inv of invoices) {
    await sql.run(insInv, [
      inv.id,
      inv.number ?? null,
      inv.invoice_type,
      inv.party_id ?? null,
      inv.party_name ?? null,
      numberTail(inv.number),
      Number(inv.total) || 0,
      Number(inv.paid_amount) || 0,
      inv.created_at ?? null,
      (inv as { updated_at?: string }).updated_at ?? null,
      (inv as { ref_invoice_id?: string }).ref_invoice_id ?? null,
      (inv as { created_by?: string }).created_by ?? null,
      (inv as { branch_id?: string }).branch_id ?? null,
      JSON.stringify(inv),
      cairoDay(inv.created_at),
      cairoMonth(inv.created_at),
      salesEffect(inv),
    ]);
  }

  const insLine = "INSERT OR REPLACE INTO invoice_items VALUES (?,?,?,?,?,?)";
  for (const l of items) {
    await sql.run(insLine, [
      String(l["id"] ?? ""),
      String(l["invoice_id"] ?? ""),
      l["product_id"] ? String(l["product_id"]) : null,
      Number(l["qty"]) || 0,
      Number(l["price"]) || 0,
      Number(l["total"]) || 0,
    ]);
  }

  const insParty = "INSERT OR REPLACE INTO parties VALUES (?,?,?,?,?,?)";
  for (const p of parties) {
    await sql.run(insParty, [
      p.id,
      (p as { kind?: string }).kind ?? (p as { party_type?: string }).party_type ?? null,
      p.name ?? null,
      (p as { phone?: string }).phone ?? null,
      Number((p as { opening_balance?: number }).opening_balance) || 0,
      JSON.stringify(p),
    ]);
  }

  const insPay = "INSERT OR REPLACE INTO payments VALUES (?,?,?,?,?,?,?,?)";
  for (const p of payments) {
    await sql.run(insPay, [
      p.id,
      p.party_id ?? null,
      (p as { party_type?: string }).party_type ?? null,
      Number(p.amount) || 0,
      (p as { method?: string }).method ?? null,
      (p as { paid_at?: string; created_at?: string }).paid_at ?? (p as { created_at?: string }).created_at ?? null,
      (p as { invoice_id?: string }).invoice_id ?? null,
      JSON.stringify(p),
    ]);
  }

  const insProd = "INSERT OR REPLACE INTO products VALUES (?,?,?,?,?,?,?)";
  for (const p of products) {
    await sql.run(insProd, [
      p.id,
      p.name ?? null,
      (p as { code?: string }).code ?? null,
      Number((p as { qty?: number }).qty) || 0,
      Number((p as { sale_price?: number })?.sale_price) || 0,
      Number((p as { cost_price?: number })?.cost_price) || 0,
      JSON.stringify(p),
    ]);
  }
}

function salesEffect(inv: { invoice_type?: string; total?: number }): number {
  const total = Number(inv.total) || 0;
  const type = inv.invoice_type;
  if (type === "sale_return") return -total;
  if (type === "cash_sale" || type === "credit_sale") return total;
  return 0;
}

export function driverOver(sql: NativeSql): DbDriver {
  return {
    kind: "native",
    async init(snapshot: SnapshotForDb | null) {
      await sql.open();
      await sql.exec(SCHEMA);
      if (snapshot) {
        await sql.exec("BEGIN");
        await loadSnapshot(sql, snapshot);
        await sql.exec("COMMIT");
      }
    },
    async request<T = unknown>(req: DbRequest): Promise<T> {
      switch (req.kind) {
        case "count":
          return num((await sql.query(Q.count))[0]) as T;
        case "salesTotal":
          return num((await sql.query(Q.salesTotal))[0]) as T;
        case "paidTotal":
          return num((await sql.query(Q.paidTotal))[0]) as T;
        case "stockTotal":
          return num((await sql.query(Q.stockTotal))[0]) as T;
        case "purchasesTotal":
          return num((await sql.query(Q.purchasesTotal))[0]) as T;
        case "salesMonth":
          return num((await sql.query(Q.salesMonth, [req.month]))[0]) as T;
        case "salesDay":
          return num((await sql.query(Q.salesDay, [req.day]))[0]) as T;
        case "page": {
          const rows = await sql.query(Q.page, [req.limit ?? 50, req.offset]);
          return rows.map((r) => JSON.parse(String(r["payload"]))) as T;
        }
        case "balances": {
          const rows = await sql.query(Q.balances, [req.limit ?? 50]);
          return rows.map((r) => ({ id: String(r["id"]), balance: Number(r["balance"]) || 0 })) as T;
        }
        case "rebuild":
          await sql.exec("BEGIN");
          await loadSnapshot(sql, req.snapshot);
          await sql.exec("COMMIT");
          return undefined as T;
        default:
          throw new Error("طلب قاعدة غير معروف");
      }
    },
    async close() {
      await sql.close();
    },
  };
}

export async function createNativeDriver(snapshot: SnapshotForDb | null): Promise<DbDriver> {
  const specifier = "@capacitor-community/sqlite";
  const mod = (await import(/* @vite-ignore */ specifier)) as unknown as {
    CapacitorSQLite?: {
      createConnection: (o: unknown) => Promise<unknown>;
      open: (o: unknown) => Promise<unknown>;
      execute: (o: unknown) => Promise<unknown>;
      run: (o: unknown, t: boolean) => Promise<unknown>;
      query: (o: unknown) => Promise<{ values?: Row[] }>;
      closeConnection: (o: unknown) => Promise<unknown>;
    };
  };
  const api = mod.CapacitorSQLite;
  if (!api) throw new Error("no sqlite plugin");
  const db = "almandoub";
  const runAll = async (sql: string, params: unknown[] = []): Promise<void> => {
    const statements = sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    if (statements.length > 1) {
      await api.execute({ database: db, statements: sql });
      return;
    }
    await api.run({ database: db, statement: sql, values: params }, false);
  };
  const adapter: NativeSql = {
    async open() {
      await api.createConnection({ database: db, encrypted: false, mode: "no-encryption", version: 1, readonly: false });
      await api.open({ database: db });
    },
    async exec(sql: string) {
      await api.execute({ database: db, statements: sql });
    },
    async run(sql: string, params?: unknown[]) {
      await runAll(sql, params);
    },
    async query(sql: string, params?: unknown[]) {
      const out = await api.query({ database: db, statement: sql, values: params ?? [] });
      return out?.values ?? [];
    },
    async close() {
      await api.closeConnection({ database: db, readonly: false });
    },
  };
  const driver = driverOver(adapter);
  await driver.init(snapshot);
  return driver;
}
