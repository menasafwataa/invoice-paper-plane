import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Editing an invoice is the one place where the app can move stock without anyone asking it to.
 * These read the migration as text and hold it to the rule the screen and the delete path follow:
 * stock moves only for an invoice whose stock was counted when it was saved (stock_applied).
 *
 * An imported invoice from the old program carries stock_applied = false, because its quantities
 * already came in with the old program's stock. Its edit must correct the lines and leave the shelf
 * alone. The file is the one that ships as a .txt for the SQL editor, so this is what he runs.
 */
/** The newest migration that defines update_invoice: the definition the database ends up with. */
const LATEST_EDIT = readdirSync(resolve(process.cwd(), "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .filter((f) =>
    /CREATE OR REPLACE FUNCTION public\.update_invoice\(/i.test(
      readFileSync(resolve(process.cwd(), "supabase/migrations", f), "utf8"),
    ),
  )
  .pop() as string;
const FILE = readFileSync(resolve(process.cwd(), "supabase/migrations", LATEST_EDIT), "utf8");
/**
 * **دالة `update_invoice` لوحدها** (١٩ ديسمبر ٢٠٢٦). الحارس ده كان بيقرا الملف كله، والملف فيه
 * أكتر من دالة: `_reverse_invoice_stock` جوّاه فيها `IF NOT v_old.stock_applied THEN RETURN` قبل
 * `update_invoice` بآلاف الحروف. فالحارس كان بيقارن **موضع السطر ده** بموضع الكتابة، ويفشل على
 * ملف سلوكه صح (اتأكد على PostgreSQL: تعديل فاتورة مستوردة ١٠←٨ ساب المخزون ١٠٠ زي ما هو).
 * حارس بيقيس حاجة مش اللي بتهم = حارس بيكدب. من هنا الحارس بيشتغل على جسم الدالة بس.
 */
const SQL = (() => {
  const start = FILE.search(/CREATE OR REPLACE FUNCTION public\.update_invoice\(/i);
  expect(start, "update_invoice مش موجودة في الملف").toBeGreaterThan(-1);
  const body = FILE.slice(start);
  const end = body.search(/\n\$(\$|function\$);/);
  return end === -1 ? body : body.slice(0, end);
})();
const DELETE_SQL = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261203240000_delete_invoice_fix.sql"),
  "utf8",
);

const at = (needle: string) => {
  const i = SQL.indexOf(needle);
  expect(i, `missing in the migration: ${needle}`).toBeGreaterThan(-1);
  return i;
};

describe("editing an invoice and stock", () => {
  it("rewrites the lines only after taking an applied invoice's old stock off", () => {
    const reverse = at("IF v_old.stock_applied THEN");
    const write = at("public._write_invoice_items(p_id");
    expect(reverse).toBeLessThan(write);
  });

  it("takes the new lines' stock straight back off when the invoice never moved stock", () => {
    const write = at("public._write_invoice_items(p_id");
    const undo = at("IF NOT v_old.stock_applied THEN");
    expect(undo).toBeGreaterThan(write);
    // The reversal is the one the delete path uses, on the lines that were just written.
    const after = SQL.slice(undo);
    expect(after).toContain("PERFORM public._reverse_invoice_stock(p_id);");
  });

  it("leaves the invoice's own stock flag as it found it", () => {
    expect(SQL).toContain("stock_applied = v_old.stock_applied");
    // No path may quietly turn an imported invoice into an applied one.
    expect(/stock_applied\s*=\s*true\s*\n/.test(SQL.replace(/UPDATE public\.invoices SET stock_applied = true[^\n]*\n/g, ""))).toBe(false);
  });

  it("agrees with delete_invoice, which already skips the reversal for those invoices", () => {
    expect(DELETE_SQL).toContain("IF v_inv.stock_applied THEN");
    expect(DELETE_SQL).toContain("PERFORM public._reverse_invoice_stock(p_id);");
  });
});

describe("editing an invoice and its date", () => {
  it("writes the day the edit carries, instead of keeping the old one", () => {
    expect(SQL).toContain("created_at = v_when");
    expect(SQL).toContain("p_invoice->>'created_at'");
  });

  it("falls back to the day it already has, and refuses a date in the future", () => {
    expect(SQL).toMatch(/v_when > now\(\) \+ interval '1 day' THEN v_when := v_old\.created_at/);
  });
});
