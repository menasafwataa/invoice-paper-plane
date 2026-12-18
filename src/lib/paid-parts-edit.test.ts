import { describe, expect, it } from "vitest";
import { partsAfterPaidChange } from "./paid-parts";

describe("partsAfterPaidChange", () => {
  const one = [{ method: "فودافون كاش", amount: 100, reference: "x" }];
  it("leaves a split that still adds up", () => expect(partsAfterPaidChange(one, 100)).toBeUndefined());
  it("keeps the one method with the new amount", () => expect(partsAfterPaidChange(one, 150)).toEqual([{ method: "فودافون كاش", amount: 150, reference: "x" }]));
  it("drops several methods rather than dividing them", () => expect(partsAfterPaidChange([...one, { method: "نقدي", amount: 50, reference: null }], 120)).toBeNull());
  it("nothing paid has no split", () => expect(partsAfterPaidChange(one, 0)).toBeNull());
  it("no stored split and a figure that moved stays unlabelled", () => expect(partsAfterPaidChange(null, 80)).toBeNull());
});
