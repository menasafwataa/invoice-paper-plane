import { describe, expect, it } from "vitest";
import { countsAsDocument, statementRows } from "./accounting";

/**
 * **سند بمبلغ صفر مش حركة** (٢٨ ديسمبر ٧٠٧٢): `S-63719` عند سامي عبد الله (٢٥/٠٤/٧٠٧١، اتجاه `out`،
 * المبلغ ٠٫٠٠) كان بيطلع في كشفه سطر «سند صرف» بـ0.00. صاحب المحل ما يقدرش يدافع عن ورقة فيها سطر
 * بلا مبلغ، والصف مش بيمثّل أي فلوس.
 */
const pay = (over: Record<string, unknown>) =>
  ({
    id: "p1",
    party_id: "c1",
    party_type: "customer",
    amount: 0,
    direction: "in",
    method: "نقدي",
    created_at: "2025-04-25T21:00:00+00:00",
    group_id: null,
    reference: null,
    ...over,
  }) as never;

describe("كشف الحساب: سند بمبلغ صفر", () => {
  it("سند صفر ما يطلعش سطر 0.00", () => {
    expect(statementRows("c1", 0, [], [pay({ amount: 0 })], "customer")).toHaveLength(0);
  });

  it("سند عادي لسه بيطلع سطر بقيمته", () => {
    const rows = statementRows("c1", 0, [], [pay({ amount: 500 })], "customer");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.credit).toBe(500);
  });

  it("مجموعة أجزاء مجموعها صفر ما تطلعش سطر", () => {
    const rows = statementRows(
      "c1",
      0,
      [],
      [pay({ id: "a", group_id: "g", amount: 100 }), pay({ id: "b", group_id: "g", amount: -100 })],
      "customer",
    );
    expect(rows).toHaveLength(0);
  });
});

/**
 * **١٢ فاتورة بإجمالي صفر أو سالب** (نسخة ٢٧/١٢): ١٠ بقيمة ٠٫٠٠ و٢ بالسالب. أثرها على الرصيد صفر،
 * وكانت بتتعدّ في عدّاد المستندات وتظهر في التقارير كأنها مستند حقيقي.
 */
describe("المستند اللي بيتعدّ", () => {
  it("إجمالي موجب = مستند", () => {
    expect(countsAsDocument({ total: 100 })).toBe(true);
    expect(countsAsDocument({ total: "1500.5" })).toBe(true);
  });

  it("صفر أو سالب أو فاضي = مش مستند", () => {
    expect(countsAsDocument({ total: 0 })).toBe(false);
    expect(countsAsDocument({ total: -4352 })).toBe(false);
    expect(countsAsDocument({ total: null })).toBe(false);
    expect(countsAsDocument(null)).toBe(false);
  });
});
