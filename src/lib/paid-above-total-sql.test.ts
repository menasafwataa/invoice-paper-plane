import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The database side of «a payment larger than the invoice».
 *
 * Both functions that write an invoice refused `paid > total` with `invalid paid amount`, and the app
 * turns that into «المدفوع أكبر من إجمالي الفاتورة». That refusal is what pushed Mena to record the
 * invoice at its total and add the rest by hand, which is the surplus on PU-10648. The newest
 * definition of each function is the one the database ends up with, so these read that file: the
 * upper bound is gone, and a negative paid amount is still refused.
 */
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");

const newestDefining = (fn: string): { file: string; sql: string } => {
  const file = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) =>
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`, "i").test(
        readFileSync(resolve(MIGRATIONS, f), "utf8"),
      ),
    )
    .pop();
  expect(file, `no migration defines ${fn}`).toBeTruthy();
  const raw = readFileSync(resolve(MIGRATIONS, file as string), "utf8");
  // The header comment quotes the rule that was there before; only the code counts.
  const sql = raw
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  return { file: file as string, sql };
};

describe("save_invoice accepts a payment above the total", () => {
  const { file, sql } = newestDefining("save_invoice");

  it("ships in the newest definition, not older than the migration that introduced the rule", () => {
    // أي ميجريشن أحدث بيعيد تعريف الدالة لازم يحمل القاعدة معاه — والاختبارات اللي تحت بتتأكد
    // من ده على نص أحدث ملف، مش على اسمه.
    expect(file >= "20261211010000_paid_above_total.sql").toBe(true);
  });

  it("no longer refuses a paid amount above the invoice total", () => {
    expect(sql).not.toMatch(/v_paid\s*>\s*v_total/);
  });

  it("still refuses a negative paid amount", () => {
    expect(sql).toContain("IF v_paid < 0 THEN RAISE EXCEPTION 'invalid paid amount'; END IF;");
  });

  it("keeps a cash sale paid in full and a return paid at nothing", () => {
    expect(sql).toContain("WHEN v_type = 'cash_sale' THEN v_total");
    expect(sql).toContain("WHEN v_is_return THEN 0");
  });
});

describe("update_invoice accepts a payment above the total", () => {
  const { file, sql } = newestDefining("update_invoice");

  it("ships in the newest definition, not older than the migration that introduced the rule", () => {
    // أي ميجريشن أحدث بيعيد تعريف الدالة لازم يحمل القاعدة معاه — والاختبارات اللي تحت بتتأكد
    // من ده على نص أحدث ملف، مش على اسمه.
    expect(file >= "20261211010000_paid_above_total.sql").toBe(true);
  });

  it("no longer refuses a paid amount above the invoice total", () => {
    expect(sql).not.toMatch(/v_paid\s*>\s*v_total/);
  });

  it("still refuses a negative paid amount", () => {
    expect(sql).toContain("IF v_paid < 0 THEN RAISE EXCEPTION 'invalid paid amount'; END IF;");
  });
});

describe("the balances read the excess as the party's credit", () => {
  it("computes every party's balance as total minus paid, signed", () => {
    // The rule only holds because nothing clamps this at zero: a paid figure above the total leaves a
    // negative balance, which every screen already shows as a credit for the party.
    const { sql } = newestDefining("party_balances");
    // **المعنى، مش النص الحرفي** (١٩ ديسمبر ٢٠٢٦): الحارس كان بيتوقع `i.total - i.paid_amount`
    // بالحرف، والتعريف بقى `coalesce(i.total,0) - coalesce(i.paid_amount,0)` — نفس الحساب بالظبط
    // (فرق صفر في القيمة) والحارس كان بيفشل على كود سليم. الحارس اللي بيفشل على كود سليم بيعلّم
    // الناس يتجاهلوا التستات، فبنفحص **إن الفرق بيتحسب على الإجمالي ناقص المدفوع**، مع أو بدون
    // `coalesce`.
    expect(sql).toMatch(/coalesce\(\s*i\.total\s*,\s*0\s*\)\s*-\s*coalesce\(\s*i\.paid_amount\s*,\s*0\s*\)|i\.total\s*-\s*i\.paid_amount/);
  });
});
