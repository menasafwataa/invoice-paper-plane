import { describe, expect, it } from "vitest";
import { statementCarriedTotal, statementTotalsRows } from "./share";
import type { StatementRow } from "./accounting";

/**
 * **عيب ٣٥١** (٢٤ ديسمبر ٢٠٢٦): كشف الحساب المطبوع — السطور بتبدأ «رصيد افتتاحي +٥٠٠»، والإجماليات
 * كانت «مدين ٧٠ · دائن ٤٠ · الرصيد ٥٣٠». اللي بيجمع العمودين على الورق يطلع ٣٠ مش ٥٣٠.
 * السطر بقى: افتتاحي ٥٠٠ + مدين ٧٠ − دائن ٤٠ = ٥٣٠.
 */
const row = (label: string, debit: number, credit: number, balance: number) =>
  ({ date: "2026-12-24T10:00:00Z", label, debit, credit, balance }) as unknown as StatementRow;

const rows = [
  row("رصيد افتتاحي", 500, 0, 500),
  row("فاتورة آجل 00001", 50, 0, 550),
  row("مدفوع مع الفاتورة 00001", 0, 20, 530),
  row("فاتورة آجل 00002", 20, 0, 550),
  row("سند قبض", 0, 40, 510),
];

describe("إجماليات كشف الحساب المطبوع", () => {
  it("الافتتاحي سطر لوحده، والمدين والدائن من الحركات بس", () => {
    expect(statementCarriedTotal(rows)).toBe(500);
    const html = statementTotalsRows(rows, "ج.م");
    expect(html).toContain("رصيد افتتاحي");
    expect(html).toContain("إجمالي مدين");
    expect(html).toContain("إجمالي دائن");
  });

  it("الحساب بيقفل: افتتاحي + مدين − دائن = آخر رصيد", () => {
    const carried = statementCarriedTotal(rows);
    const last = rows[rows.length - 1]!.balance;
    const debit = rows.filter((r) => !String(r.label).includes("رصيد افتتاحي")).reduce((s, r) => s + (Number(r.debit) || 0), 0);
    const credit = rows.filter((r) => !String(r.label).includes("رصيد افتتاحي")).reduce((s, r) => s + (Number(r.credit) || 0), 0);
    expect(Math.round((carried + debit - credit) * 100) / 100).toBe(last);
  });

  it("كشف من غير افتتاحي: مفيش سطر زيادة", () => {
    const noOpening = [row("فاتورة نقدي 00003", 100, 0, 100)];
    expect(statementCarriedTotal(noOpening)).toBe(0);
    expect(statementTotalsRows(noOpening, "ج.م")).not.toContain("رصيد افتتاحي");
  });
});
