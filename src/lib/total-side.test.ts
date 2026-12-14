import { describe, expect, it } from "vitest";
import { totalSideWord } from "./accounting";

/**
 * A total never shows a minus sign. «إجمالي حسابات العملاء: -1,000» reads as "minus a thousand" and
 * makes the owner ask why; the number is the same either way, and the word says which way it goes.
 */
describe("totalSideWord", () => {
  it("customers: what the shop owes them is «لهم», what they owe the shop is «لنا»", () => {
    expect(totalSideWord(-1000, "customer")).toBe("لهم");
    expect(totalSideWord(1000, "customer")).toBe("لنا");
  });

  it("suppliers: what the shop owes them is «علينا», a credit with them is «لنا»", () => {
    expect(totalSideWord(500, "supplier")).toBe("علينا");
    expect(totalSideWord(-500, "supplier")).toBe("لنا");
  });

  it("says nothing at zero", () => {
    expect(totalSideWord(0, "customer")).toBe("");
    expect(totalSideWord(0, "supplier")).toBe("");
    expect(totalSideWord(0.001, "supplier")).toBe("");
  });
});
