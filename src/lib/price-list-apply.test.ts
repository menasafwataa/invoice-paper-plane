import { describe, expect, it } from "vitest";
import { openingPrice } from "./pricing";

/**
 * **سعر القايمة بيغلب سعر البيع** (٢٥ ديسمبر ٢٠٢٦، vc276): صنف سعر بيعه ٢٠، قايمة «جملة» سعره ١٥،
 * والعميل على «جملة» ⇒ السطر يطلع ١٥. ومن غير قايمة ⇒ ٢٠ زي ما هو.
 */
describe("سعر القايمة في الفاتورة", () => {
  it("قايمة ١٥ وسعر بيع ٢٠ ⇒ ١٥", () => {
    expect(openingPrice({ listPrice: 15, lastPaid: 0, itemPrice: 20 })).toBe(15);
  });

  it("مفيش قايمة ⇒ سعر البيع ٢٠", () => {
    expect(openingPrice({ listPrice: undefined, lastPaid: 0, itemPrice: 20 })).toBe(20);
  });

  it("سعر قايمة صفر = «مش متسعّر» ⇒ سعر البيع، مش مجاني", () => {
    expect(openingPrice({ listPrice: 0, lastPaid: 0, itemPrice: 20 })).toBe(20);
  });
});
