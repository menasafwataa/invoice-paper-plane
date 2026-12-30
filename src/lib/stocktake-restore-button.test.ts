import { describe, expect, it } from "vitest";
import { restoreButtonText, restorePlan, type StocktakeRecord } from "./stocktake-history";

/**
 * **زرار الاسترجاع ما يقولش رقم يخالف القايمة** (٣٠ ديسمبر ٢٠٢٦، جردة ٣٠/١٢ ٠٨:٤٨).
 * القايمة قالت «١ صنف» والزرار قال «رجّع الجرد ده (٠ صنف)» — نفس الجردة، رقمين.
 */
describe("زرار استرجاع الجردة", () => {
  const record = { id: "r1", at: 1000, items: [{ id: "p1", name: "اطياب كبد وقوانص", qty: 1 }] } as unknown as StocktakeRecord;

  it("سطر واحد ورقمه اتغيّر ⇒ الزرار بيقول ١ زي القايمة", () => {
    const plan = restorePlan(record, [{ id: "p1", name: "اطياب كبد وقوانص", qty: 7 }]);
    expect(plan).toHaveLength(1);
    expect(restoreButtonText(plan, record.items.length)).toEqual({ kind: "restore", n: 1 });
  });

  it("سطر واحد ورقمه زي ما هو ⇒ مفيش رقم بيخالف القايمة", () => {
    const plan = restorePlan(record, [{ id: "p1", name: "اطياب كبد وقوانص", qty: 1 }]);
    expect(plan).toHaveLength(0);
    expect(restoreButtonText(plan, record.items.length).kind).toBe("nothing");
  });

  it("جردة ٣ سطور، واحد بس اتغيّر ⇒ الزرار بيقول ١ والتغيير هو اللي بيتقال", () => {
    const three = {
      id: "r2",
      at: 2000,
      items: [
        { id: "p1", name: "أ", qty: 1 },
        { id: "p2", name: "ب", qty: 2 },
        { id: "p3", name: "ج", qty: 3 },
      ],
    } as unknown as StocktakeRecord;
    const plan = restorePlan(three, [
      { id: "p1", name: "أ", qty: 1 },
      { id: "p2", name: "ب", qty: 9 },
      { id: "p3", name: "ج", qty: 3 },
    ]);
    expect(plan).toHaveLength(1);
    expect(restoreButtonText(plan, three.items.length)).toEqual({ kind: "restore", n: 1 });
  });
});
