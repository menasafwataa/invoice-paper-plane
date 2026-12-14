import { describe, expect, it } from "vitest";
import { matchParties, partyIndex } from "./party-search";
import type { Party } from "./types";

const party = (id: string, name: string) => ({ id, name, phone: null, opening_balance: 0, credit_limit: 0 }) as unknown as Party;

/** A customer list the size of a busy shop's, so the measurement means something. */
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => party(`p${i}`, i % 7 === 0 ? `ابناء ابو المكارم ${i}` : `عميل رقم ${i} المتحد`));

/** What the screen did before: lowercase every name and filter, then find the exact match, per render. */
function before(parties: Party[], query: string) {
  const q = query.trim().toLowerCase();
  const matched = q ? parties.filter((p) => p.name.toLowerCase().includes(q)) : parties;
  const exact = parties.find((p) => p.name.toLowerCase() === q);
  return { matched, exact };
}

describe("البحث عن عميل", () => {
  const parties = [party("1", "الحاج أحمد المزالوة"), party("2", "ابناء ابو المكارم المزروه"), party("3", "احمد عبد الله")];
  const index = partyIndex(parties);

  it("بيدوّر بالحروف الصغيرة وبأي جزء من الاسم", () => {
    // البحث حرفي: «أحمد» بالهمزة مش «احمد» بالألف — وده اللي على الشاشة بالحرف.
    expect(matchParties(index, "أحمد").rows.map((p) => p.id)).toEqual(["1"]);
    expect(matchParties(index, "احمد").rows.map((p) => p.id)).toEqual(["3"]);
    expect(matchParties(index, "المكارم").rows.map((p) => p.id)).toEqual(["2"]);
    expect(matchParties(index, "  المزروه ").rows.map((p) => p.id)).toEqual(["2"]);
  });

  it("الاسم بالظبط بيتلاقى حتى لو بعد أول ٨ نتايج", () => {
    const list = many(200);
    // الصف المطلوب بالظبط آخر القايمة، وأول ٨ نتايج مش فيه.
    const idx = partyIndex([...list, party("target", "عميل")]);
    const m = matchParties(idx, "عميل");
    expect(m.exact?.id).toBe("target");
    expect(m.rows.map((p) => p.id)).not.toContain("target");
    expect(m.rows).toHaveLength(8);
    expect(m.count).toBeGreaterThan(8);
  });

  it("العدد اللي تحت الخانة هو عدد المطابقات كلها مش أول ٨", () => {
    const list = many(100);
    const idx = partyIndex(list);
    const expected = list.filter((p) => p.name.includes("عميل")).length;
    expect(matchParties(idx, "عميل").count).toBe(expected);
    expect(matchParties(idx, "عميل").rows).toHaveLength(8);
    expect(matchParties(idx, "").count).toBe(100);
  });

  it("الترتيب ما بيتغيّرش: أول ٨ بيفضلوا نفس أول ٨", () => {
    const idx = partyIndex(many(50));
    expect(matchParties(idx, "ابو المكارم").rows.map((p) => p.id)).toEqual(["p0", "p7", "p14", "p21", "p28", "p35", "p42", "p49"]);
  });
});

describe("القياس: ٥٠٠٠ عميل، ٢٠٠ ضغطة حرف", () => {
  it("الطريقة الجديدة أسرع، وبتفضل تحت الحد", () => {
    const parties = many(5000);
    const queries = Array.from({ length: 200 }, (_, i) => `عميل ${i}`);
    const index = partyIndex(parties);

    const t0 = performance.now();
    for (const q of queries) before(parties, q);
    const oldMs = performance.now() - t0;

    const t1 = performance.now();
    for (const q of queries) matchParties(index, q);
    const newMs = performance.now() - t1;

    // الأرقام دي بتتطبع في تقرير الإصلاح.
    console.log(`5000 عميل × 200 استعلام: قبل ${oldMs.toFixed(1)}ms — بعد ${newMs.toFixed(1)}ms`);
    expect(newMs).toBeLessThan(oldMs);
    expect(newMs).toBeLessThan(500);
  });
});
