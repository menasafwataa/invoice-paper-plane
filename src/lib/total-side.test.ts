import { describe, expect, it } from "vitest";
import { custodySideWord, custodyTone, partyBalanceTone, totalSideWord } from "./accounting";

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

describe("partyBalanceTone", () => {
  it("zero is grey, not green: nothing is owed either way", () => {
    expect(partyBalanceTone(0, "customer")).toBe("text-muted-foreground");
    expect(partyBalanceTone(0, "supplier")).toBe("text-muted-foreground");
  });
  it("a balance to collect keeps its colour", () => {
    expect(partyBalanceTone(1000, "customer")).toBe("text-destructive");
    expect(partyBalanceTone(-1000, "customer")).toBe("text-success");
    expect(partyBalanceTone(1000, "supplier")).toBe("text-warning");
  });
});

describe("custody words", () => {
  it("says «معاه» while he holds the cash and «مستحق له» when he spent more", () => {
    expect(custodySideWord(500)).toBe("معاه");
    expect(custodySideWord(-200)).toBe("مستحق له");
    expect(custodySideWord(0)).toBe("");
  });
  it("red only when the rep owes the shop", () => {
    expect(custodyTone(-200)).toBe("text-destructive");
    expect(custodyTone(500)).toBe("text-primary");
    expect(custodyTone(0)).toBe("text-muted-foreground");
  });
});
