import { describe, expect, it } from "vitest";
import { balanceSide, paperSide } from "./share";

/**
 * **الورق والشاشة بيقولوا نفس الاتجاه** (٢٥ ديسمبر ٢٠٢٦، vc286).
 *
 * مرتجع رصيده ‎-15: الشاشة والكشف «علينا»، والورق كان «(لكم)» — عكس الحقيقة على ورق بيتسلّم للعميل.
 */
describe("اتجاه الرصيد على الورق", () => {
  it("نفس كلمة الشاشة على البيع والشراء", () => {
    for (const amount of [-15, 0, 15, -1500, 1500]) {
      for (const purchase of [false, true]) {
        expect(paperSide(amount, purchase)).toBe(balanceSide(amount, purchase));
      }
    }
  });
});
