import { describe, expect, it } from "vitest";
import { priceVsCost } from "./accounting";

/** **المساوي مش أقل من التكلفة** (٢٥ ديسمبر ٢٠٢٦، vc286). */
describe("تحذير البيع بأقل من التكلفة", () => {
  it("بيع بسعر التكلفة بالحرف مابيطلعش تحذير", () => {
    expect(priceVsCost(10, 10)).toBeNull();
  });

  it("بيع أقل من التكلفة بيطلع تحذير", () => {
    expect(priceVsCost(9, 10)?.kind).toBe("below");
  });
});
