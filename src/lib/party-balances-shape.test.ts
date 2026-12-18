/**
 * شكل `party_balances` الغريب ما يوقّعش شاشة الحسابات.
 *
 * النسخة المحفوظة على الجهاز (ومينا شغال على بيانات مستوردة من برنامج قديم) ممكن ترجع شكل مختلف:
 * مصفوفة صفوف على المستوى الأعلى بدل `{rows, withOpening}`، أو صف ناقص الحقول، أو نص مكان رقم.
 * قبل كده أي شكل من دول كان بيرمي `TypeError: ... is not iterable` و**الشاشة كلها** تقع.
 */
import { describe, expect, it } from "vitest";
import { normalizePartyBalancesRows } from "./party-balances";
import { partyBalanceMapOf } from "./pending";

const noCounts = null;

describe("normalizePartyBalancesRows", () => {
  it("بياخد الشكل الصح زي ما هو", () => {
    expect(normalizePartyBalancesRows({ rows: [{ party_type: "customer", party_id: "c1", balance: 120 }], withOpening: true })).toEqual({
      rows: [{ party_type: "customer", party_id: "c1", balance: 120 }],
      withOpening: true,
    });
  });

  it("مصفوفة على المستوى الأعلى (نسخة قديمة) بتتحوّل صفوف مش ترمي", () => {
    const out = normalizePartyBalancesRows([{ party_type: "supplier", party_id: "s1", balance: "75.5" }]);
    expect(out.rows).toEqual([{ party_type: "supplier", party_id: "s1", balance: 75.5 }]);
    expect(out.withOpening).toBe(false);
  });

  it("صفوف مش متوقعة بتتشال والباقي بيفضل", () => {
    const out = normalizePartyBalancesRows({
      rows: [
        { party_type: "customer", party_id: "c1", balance: 10 },
        { party_type: "customer", balance: 20 },
        { party_type: "customer", party_id: "c2", balance: "مش رقم" },
        { party_type: "بائع", party_id: "x1", balance: 5 },
        null,
        "c3",
      ],
      withOpening: false,
    });
    expect(out.rows).toEqual([{ party_type: "customer", party_id: "c1", balance: 10 }]);
  });

  it("فاضي أو مش موجود بيرجع صفر صفوف", () => {
    for (const raw of [undefined, null, {}, { rows: null }, 42, "rows"]) {
      expect(normalizePartyBalancesRows(raw)).toEqual({ rows: [], withOpening: false });
    }
  });
});

describe("partyBalanceMapOf مع شكل غريب", () => {
  const base = {
    serverInvoices: [],
    serverPayments: [],
    customers: [{ id: "c1", name: "عميل", opening_balance: 500 }],
    suppliers: [],
    counts: noCounts,
    queue: [],
    writes: [],
  } as unknown as Parameters<typeof partyBalanceMapOf>[0];

  it("مصفوفة بدل {rows} ما بتوقعش الشاشة", () => {
    const input = { ...base, server: [{ party_type: "customer", party_id: "c1", balance: 500 }] as never };
    const view = partyBalanceMapOf(input);
    expect(view.map.get("customer:c1")).toBe(500);
  });

  it("{rows: null} و {} ما بيوقعوش الشاشة", () => {
    for (const server of [{ rows: null } as never, {} as never]) {
      const view = partyBalanceMapOf({ ...base, server });
      expect(view.map.get("customer:c1")).toBe(500);
    }
  });
});
