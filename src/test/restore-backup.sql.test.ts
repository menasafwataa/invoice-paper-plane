import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Restoring a backup must not delete data the backup does not carry.
 *
 * The guard lives in SQL, so the only honest way to test it is against a real Postgres. This test
 * runs on PGlite (Postgres compiled to WASM) when it is installed, and skips with a message when it
 * is not, because it is not a dependency of the app:
 *
 *   npm i --no-save @electric-sql/pglite && npx vitest run src/test/restore-backup.sql.test.ts
 *
 * It loads the real function bodies out of the migrations, so it tests what will run on his database.
 */

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const OLD_FILE = "20261201160000_batch6.sql";
const NEW_FILE = "20261203150000_restore_keep_missing_tables.sql";

const UID = "00000000-0000-0000-0000-000000000001";
const CID = "00000000-0000-0000-0000-0000000000aa";

/** The CREATE OR REPLACE FUNCTION public.restore_backup(...) block from a migration file. */
function restoreFunction(file: string): string {
  const sql = readFileSync(join(MIGRATIONS, file), "utf8");
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.restore_backup");
  if (start < 0) throw new Error(`no restore_backup() in ${file}`);
  const end = sql.indexOf("\n$$;", start);
  if (end < 0) throw new Error(`restore_backup() in ${file} is not terminated`);
  return sql.slice(start, end + 4);
}

/** Just enough of the schema for restore_backup() to run: the tables and columns it touches. */
const SCHEMA = `
create schema if not exists auth;
create function auth.uid() returns uuid language sql stable as $$
  select '${UID}'::uuid $$;
create table companies (id uuid primary key, name text);
create table company_members (user_id uuid, company_id uuid, role text);
create table app_settings (user_id uuid primary key, store_name text, phone text, address text, currency text,
  whatsapp_country_code text, pricing_mode text, invoice_footer text, rep_name text, rep_phone text);
create table products (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  name text, code text, unit text, cost_price numeric, sale_price numeric, qty numeric, min_qty numeric, created_at timestamptz);
create table customers (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  name text, phone text, address text, opening_balance numeric, credit_limit numeric, created_at timestamptz);
create table suppliers (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  name text, phone text, address text, opening_balance numeric, created_at timestamptz);
create table invoices (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  number text, invoice_type text, party_id uuid, party_name text, party_phone text, subtotal numeric, discount numeric,
  extra_charges jsonb, extra_total numeric, total numeric, paid_amount numeric, notes text, stock_applied boolean, created_at timestamptz);
create table invoice_items (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  invoice_id uuid, product_id uuid, product_name text, unit text, qty numeric, price numeric, total numeric, discount numeric, created_at timestamptz);
create table payments (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  party_type text, party_id uuid, party_name text, amount numeric, notes text, created_at timestamptz);
create table expenses (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  description text, category text, amount numeric, created_at timestamptz);
create table quotations (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  number text, party_id uuid, party_name text, party_phone text, items jsonb, discount numeric, extra_charges jsonb,
  total numeric, notes text, created_at timestamptz);
create table customer_visits (id uuid primary key default gen_random_uuid(), user_id uuid, company_id uuid, created_by uuid,
  customer_id uuid, customer_name text, note text, visited_at timestamptz);
create function public.my_company_id() returns uuid language sql stable as $$
  select company_id from company_members where user_id = auth.uid() limit 1 $$;
create function public.is_company_admin(cid uuid) returns boolean language sql stable as $$
  select exists (select 1 from company_members where company_id = cid and user_id = auth.uid() and role in ('owner','manager')) $$;
`;

/** What the app writes today: seven tables, app settings, no quotations and no visits. */
const V2_BACKUP = {
  products: [{ id: "00000000-0000-0000-0000-0000000000b1", name: "صنف من النسخة", unit: "علبة", sale_price: 10 }],
  customers: [{ id: "00000000-0000-0000-0000-0000000000c1", name: "عميل من النسخة" }],
  suppliers: [],
  invoices: [],
  invoice_items: [],
  payments: [],
  expenses: [],
  app_settings: [{ store_name: "اسم من النسخة", currency: "EGP" }],
  _meta: { exported_at: "2026-11-30T00:00:00.000Z", version: 2 },
};

/** A backup written after this change: it does carry both tables. */
const V3_BACKUP = {
  ...V2_BACKUP,
  quotations: [{ id: "00000000-0000-0000-0000-0000000000d1", number: "QT-FROM-FILE", total: 500 }],
  customer_visits: [{ id: "00000000-0000-0000-0000-0000000000e1", customer_name: "زيارة من الملف", note: "من الملف" }],
  _meta: { exported_at: "2026-12-03T00:00:00.000Z", version: 3 },
};

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  close: () => Promise<void>;
};

async function pglite(): Promise<(new () => Db) | null> {
  const specifier = "@electric-sql/pglite";
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as { PGlite: new () => Db };
    return mod.PGlite;
  } catch {
    return null;
  }
}

type State = {
  quotations: number;
  visits: number;
  quotation_number: string | null;
  visit_note: string | null;
  products: number;
  store_name: string | null;
};

async function state(db: Db): Promise<State> {
  const res = await db.query(
    `select (select count(*) from quotations)::int as quotations,
            (select count(*) from customer_visits)::int as visits,
            (select number from quotations limit 1) as quotation_number,
            (select note from customer_visits limit 1) as visit_note,
            (select count(*) from products)::int as products,
            (select store_name from app_settings limit 1) as store_name`,
  );
  return res.rows[0] as State;
}

/** A database with one quotation and one visit already in it, then the restore under test. */
async function restore(PGlite: new () => Db, fnSql: string, backup: unknown) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(fnSql);
  await db.exec(`
    insert into companies (id, name) values ('${CID}', 'المتجر الحالي');
    insert into company_members (user_id, company_id, role) values ('${UID}', '${CID}', 'owner');
    insert into app_settings (user_id, store_name, currency) values ('${UID}', 'اسم حالي', 'EGP');
    insert into quotations (id, user_id, company_id, created_by, number, total)
      values ('00000000-0000-0000-0000-0000000000f1', '${UID}', '${CID}', '${UID}', 'QT-EXISTING', 999);
    insert into customer_visits (id, user_id, company_id, created_by, customer_name, note)
      values ('00000000-0000-0000-0000-0000000000f2', '${UID}', '${CID}', '${UID}', 'زيارة موجودة', 'موجودة قبل الاسترجاع');
  `);
  const before = await state(db);
  const res = await db.query("select public.restore_backup($1::jsonb) as n", [JSON.stringify(backup)]);
  const after = await state(db);
  await db.close();
  return { before, after, restored: Number(res.rows[0]?.["n"] ?? 0) };
}

describe("restore_backup keeps tables the backup does not contain", () => {
  it("an old-format backup no longer empties quotations and visits", async (ctx) => {
    const PGlite = await pglite();
    if (!PGlite) {
      ctx.skip();
      return;
    }

    const before = await restore(PGlite, restoreFunction(OLD_FILE), V2_BACKUP);
    // The bug this fixes: the old function deleted both tables and put nothing back.
    expect(before.after.quotations).toBe(0);
    expect(before.after.visits).toBe(0);

    const after = await restore(PGlite, restoreFunction(NEW_FILE), V2_BACKUP);
    expect(after.before.quotations).toBe(1);
    expect(after.after.quotations).toBe(1);
    expect(after.after.quotation_number).toBe("QT-EXISTING");
    expect(after.after.visits).toBe(1);
    expect(after.after.visit_note).toBe("موجودة قبل الاسترجاع");
    // everything the file does carry is still restored
    expect(after.after.products).toBe(1);
    expect(after.after.store_name).toBe("اسم من النسخة");
  }, 60_000);

  it("a backup that does carry them still replaces them", async (ctx) => {
    const PGlite = await pglite();
    if (!PGlite) {
      ctx.skip();
      return;
    }
    const res = await restore(PGlite, restoreFunction(NEW_FILE), V3_BACKUP);
    expect(res.after.quotations).toBe(1);
    expect(res.after.quotation_number).toBe("QT-FROM-FILE");
    expect(res.after.visits).toBe(1);
    expect(res.after.visit_note).toBe("من الملف");
  }, 60_000);
});
