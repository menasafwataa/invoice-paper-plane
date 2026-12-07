import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The restore SQL is the half of the backup that runs inside the database, so nothing else in this
 * repo can catch it drifting. These read the migration as text and hold it to the promise it makes:
 * every column the backup carries is written back, and the column and the value stay in step.
 *
 * The file is the one that ships as a .txt for the SQL editor, so what is checked here is what he
 * actually runs.
 */
const SQL = readFileSync(resolve(process.cwd(), "supabase/migrations/20261207050000_restore_backup_full.sql"), "utf8");

/** Split a SQL list on its top-level commas, leaving commas inside calls and parens alone. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The text inside the parentheses that start at `from`. */
function parenBody(text: string, from: number): { body: string; end: number } {
  let depth = 1;
  let i = from;
  for (; i < text.length && depth > 0; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
  }
  return { body: text.slice(from, i - 1), end: i };
}

/** Column name -> the value expression written for it, in order. */
function mapping(table: string): Array<[string, string]> {
  const at = SQL.search(new RegExp(`insert\\s+into\\s+public\\.${table}\\s*\\(`, "i"));
  expect(at, `no insert for ${table}`).toBeGreaterThan(-1);
  const open = SQL.indexOf("(", at);
  const cols = parenBody(SQL, open + 1);
  const selectAt = SQL.indexOf("select", cols.end);
  expect(selectAt, `no select for ${table}`).toBeGreaterThan(-1);
  const values = SQL.slice(selectAt + "select".length);
  const stop = values.search(/\n\s*from\s+jsonb_populate_recordset/i);
  expect(stop, `no recordset source for ${table}`).toBeGreaterThan(-1);
  const names = splitTop(cols.body);
  const exprs = splitTop(values.slice(0, stop));
  expect(exprs, `${table}: ${names.length} columns but ${exprs.length} values`).toHaveLength(names.length);
  return names.map((n, i) => [n.replace(/"/g, "").trim(), exprs[i] ?? ""]);
}

const valueOf = (table: string, column: string): string | undefined => mapping(table).find(([c]) => c === column)?.[1];

describe("restore_backup_v2 carries the whole line", () => {
  it("writes every column an invoice line has, with its own value", () => {
    const cols = mapping("invoice_items").map(([c]) => c);
    for (const c of [
      "invoice_id", "product_id", "product_name", "unit", "qty", "price", "total",
      "discount", "unit_cost", "unit_factor", "promo_id", "promo_name", "promo_kind", "promo_discount",
    ]) {
      expect(cols, `invoice_items.${c}`).toContain(c);
    }
    // The factor and the cost are the two the old restore dropped: a carton came back a piece.
    expect(valueOf("invoice_items", "unit_factor")).toContain("r.unit_factor");
    expect(valueOf("invoice_items", "unit_cost")).toContain("r.unit_cost");
    expect(valueOf("invoice_items", "promo_id")).toContain("r.promo_id");
    expect(valueOf("invoice_items", "promo_name")).toContain("r.promo_name");
    expect(valueOf("invoice_items", "promo_kind")).toContain("r.promo_kind");
    expect(valueOf("invoice_items", "promo_discount")).toContain("r.promo_discount");
  });

  it("keeps each column next to its own value, so nothing drifts one place over", () => {
    for (const table of ["products", "price_lists", "price_list_prices", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses", "quotations", "customer_visits"]) {
      for (const [column, value] of mapping(table)) {
        // Generated or session columns are written from the session, never from the file.
        if (["id", "user_id", "company_id", "created_by"].includes(column)) continue;
        expect(value, `${table}.${column} is written from ${value}`).toMatch(new RegExp(`\\br\\.${column}\\b|coalesce\\(r\\.${column}\\b`));
      }
    }
  });

  it("brings back the second unit, the category and the stop flag on a product", () => {
    for (const c of ["unit2_name", "unit2_factor", "unit2_price", "category_id", "stopped_at"]) {
      expect(valueOf("products", c), `products.${c}`).toBeDefined();
    }
    // A category only comes back when it exists in this company, so a restore cannot attach it to
    // another company's category.
    expect(valueOf("products", "category_id")).toContain("c.company_id = cid");
  });

  it("brings back the warehouse and the return's original invoice on an invoice", () => {
    expect(valueOf("invoices", "warehouse_id")).toBeDefined();
    expect(SQL).toMatch(/update\s+public\.invoices\s+i\s+set\s+ref_invoice_id\s*=\s*r\.ref_invoice_id/i);
  });

  it("brings back the customer's code and price list, the supplier's code, the receipt and the logo", () => {
    expect(valueOf("customers", "code")).toContain("r.code");
    expect(valueOf("suppliers", "code")).toContain("r.code");
    expect(valueOf("expenses", "receipt_path")).toContain("r.receipt_path");
    // A price list only comes back when it belongs to this company: another company's list is not
    // attached to a customer here.
    expect(valueOf("customers", "price_list_id")).toContain("l.company_id = cid");
    expect(SQL).toMatch(/logo_path\s*=\s*coalesce\(s\s*->>\s*'logo_path',\s*logo_path\)/i);
    // The lists are in before the customers that point at them, and the prices after the products.
    expect(SQL.indexOf("insert into public.price_lists")).toBeGreaterThan(-1);
    expect(SQL.indexOf("insert into public.price_lists")).toBeLessThan(SQL.indexOf("insert into public.customers"));
    expect(SQL.indexOf("insert into public.products")).toBeLessThan(SQL.indexOf("insert into public.price_list_prices"));
    expect(SQL.indexOf("insert into public.price_list_prices")).toBeLessThan(SQL.indexOf("insert into public.customers"));
  });

  it("brings back the payment method and its reference", () => {
    expect(valueOf("payments", "method")).toContain("r.method");
    expect(valueOf("payments", "reference")).toContain("r.reference");
  });
});

describe("restore_backup_v2 says what it did", () => {
  it("returns what went in and what it skipped, per table", () => {
    expect(SQL).toMatch(/jsonb_build_object\('inserted',\s*ins,\s*'skipped',\s*skip,\s*'total',\s*total\)/i);
    expect(SQL).toMatch(/ins\s*:=\s*ins\s*\|\|\s*jsonb_build_object\('invoice_items'/i);
    expect(SQL).toMatch(/skip\s*:=\s*skip\s*\|\|\s*jsonb_build_object\('invoice_items'/i);
  });

  it("can be run twice: every insert is on conflict do nothing", () => {
    const inserts = SQL.match(/insert\s+into\s+public\.\w+[\s\S]*?;/gi) ?? [];
    expect(inserts.length).toBeGreaterThan(5);
    for (const statement of inserts) {
      expect(statement, statement.slice(0, 60)).toMatch(/on conflict[^;]*do nothing/i);
    }
    expect(SQL).toMatch(/alter table public\.products add column if not exists stopped_at/i);
    expect(SQL).toMatch(/create or replace function public\.restore_backup_v2/i);
  });

  it("counts the invoices a restore would skip by number, before it runs", () => {
    // The collision that used to be silent: a unique index on (company_id, number).
    expect(SQL).toMatch(/i\.company_id\s*=\s*cid\s+and\s+i\.number\s*=\s*r\.number/i);
    expect(SQL).toMatch(/jsonb_build_object\('invoices_by_number'/i);
    expect(SQL).toMatch(/jsonb_build_object\('incoming',\s*inc,\s*'current',\s*cur,\s*'conflicts',\s*conf\)/i);
  });
});
