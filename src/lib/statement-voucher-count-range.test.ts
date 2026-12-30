import { describe, expect, it } from "vitest";
import { statementPaymentsInRange } from "./accounting";

/**
 * **عدّاد السندات بيتفلتر** (٣٠ ديسمبر ٢٠٢٦، عيب ٣٢: «العدّاد ثابت على ٢٨ مهما فلترت، والصفوف بتتغيّر»).
 */
const pay = (id: string, at: string) => ({ id, paid_at: at });

describe("سندات الكشف في فترة", () => {
  const rows = [pay("a", "2026-12-01T10:00:00+02:00"), pay("b", "2026-12-15T10:00:00+02:00"), pay("c", "2026-12-30T10:00:00+02:00")];

  it("من غير فلتر: كلهم", () => {
    expect(statementPaymentsInRange(rows, "", "")).toHaveLength(3);
  });

  it("من تاريخ: بيتقص", () => {
    expect(statementPaymentsInRange(rows, "2026-12-15", "").map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("إلى تاريخ: بيتقص", () => {
    expect(statementPaymentsInRange(rows, "", "2026-12-15").map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("فترة مقفولة: اللي جواها بس", () => {
    expect(statementPaymentsInRange(rows, "2026-12-02", "2026-12-29").map((r) => r.id)).toEqual(["b"]);
  });

  it("سند بلا تاريخ بيتشال لما فيه فلتر", () => {
    expect(statementPaymentsInRange([...rows, { id: "z", paid_at: null }], "2026-12-01", "").map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
