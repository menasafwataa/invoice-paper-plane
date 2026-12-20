import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { displayedBalance } from "./accounting";
import type { PartyBalances } from "./accounting";

/**
 * الرصيد الافتتاحي اللي اتحفظ ولسه في الطابور (٢٠ ديسمبر ٢٠٢٦).
 *
 * المستخدم كتب ١٠٠ وداس حفظ، فشوف «اتحفظ على الجهاز» — والرقم على الشاشة ما اتحركش، لأن الصف على
 * الجهاز لسه شايل صفر والطابور هو اللي فيه ١٠٠. رسالة «اتحفظ» مع رقم ثابت أسوأ من عدم الحفظ.
 */
const balances = (withOpening: boolean, map: Map<string, number>): PartyBalances =>
  ({ map, withOpening, disagreements: [], missingDocs: 0 }) as PartyBalances;

describe("الرصيد الافتتاحي المعلّق", () => {
  it("الفرق بيتزوّد على الرقم اللي جاي من مستندات الجهاز", () => {
    const b = balances(true, new Map([["customer:c1", 200]]));
    expect(displayedBalance(b, "customer", "c1", 0, undefined)).toBe(200);
    // ١٠٠ في الطابور والصف لسه صفر ⇒ ٣٠٠
    expect(displayedBalance(b, "customer", "c1", 0, 100)).toBe(300);
  });

  it("لو الصف بقى فيه الرقم، ما بيتحسبش مرتين", () => {
    const b = balances(false, new Map([["customer:c1", 200]]));
    expect(displayedBalance(b, "customer", "c1", 100, 100)).toBe(300);
  });

  it("الشاشة بتبعت الافتتاحي المعلّق", () => {
    const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");
    expect(SCREEN).toContain("const pendingOpening = useMemo(");
    expect(SCREEN).toContain("displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpening.get(p.id))");
  });
});
