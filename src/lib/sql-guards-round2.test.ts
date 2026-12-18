import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** حُرّاس للدوال اللي اتصلحت في الجولة التانية — كل واحدة كانت بترجّع رقم أو بتمنع حفظ. */
const M = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
const ORDER = readFileSync("migrations.order", "utf8");

describe("دوال القاعدة", () => {
  it("home_summary بتستبعد الفواتير بلا طرف", () => {
    const sql = M("20261218220000_home_summary_party_only.sql");
    expect(sql).toMatch(/party_id IS NOT NULL/);
    expect(ORDER).toContain("20261218220000_home_summary_party_only.sql");
  });

  it("_next_invoice_seq ما بتحوّلش رقم فيه حروف", () => {
    const sql = M("20261218230000_invoice_seq_numeric_only.sql");
    expect(sql).toMatch(/number ~ '-\[0-9\]\+\$'/);
    expect(sql).toMatch(/::bigint/);
  });

  it("party_aging فيها فرع دائن للفاتورة المدفوعة بزيادة", () => {
    const sql = M("20261218240000_party_aging_credit_branch.sql");
    expect(sql).toMatch(/paid_amount, 0\) - coalesce\(i\.total, 0\)/);
    expect(ORDER).toContain("20261218240000_party_aging_credit_branch.sql");
  });
});
