import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * The backup file carries the warehouses, but the restore used to write the invoices first and keep
 * an invoice's warehouse only when it was already there - and the warehouses came back afterwards in
 * another function. Every restored invoice lost its warehouse, and with it the rep's vehicle split.
 *
 * These read the newest definition of restore_backup_v2 as text: the one the database ends up with.
 */
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const FILES = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .filter((f) => /CREATE OR REPLACE FUNCTION public\.restore_backup_v2\(/i.test(readFileSync(resolve(MIGRATIONS, f), "utf8")));
const LATEST = FILES[FILES.length - 1] as string;
const SQL = readFileSync(resolve(MIGRATIONS, LATEST), "utf8");

describe("restoring a backup and its warehouses", () => {
  it("puts the warehouses in before the invoices that name them", () => {
    const warehouses = SQL.indexOf("p_data -> 'warehouses'");
    const invoices = SQL.indexOf("-- 3) الفواتير");
    expect(warehouses).toBeGreaterThan(-1);
    expect(invoices).toBeGreaterThan(-1);
    expect(warehouses).toBeLessThan(invoices);
  });

  it("keeps one main warehouse, and sends the invoice to the one that is already there", () => {
    expect(SQL).toContain("r.kind = 'main' and exists (select 1 from public.warehouses w where w.company_id = cid and w.kind = 'main')");
    expect(SQL).toContain("cross join lateral");
    expect(SQL).toMatch(/update public\.invoices i\s+set warehouse_id = m\.id/);
  });

  it("does not hang a warehouse on a member of another company", () => {
    // company_members is keyed by (company_id, user_id) and has no id column; the line used to ask for
    // m.id, which threw `column m.id does not exist` on the real database and stopped every restore.
    expect(SQL).toContain("m.company_id = cid and m.user_id = r.member_id");
    expect(stripComments(SQL)).not.toContain("m.id = r.member_id");
  });
});
