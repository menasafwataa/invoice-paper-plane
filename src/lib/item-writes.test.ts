import { describe, expect, it } from "vitest";
import { applyPendingItemWrites, applyPriceWrite, applyQtyWrite } from "./item-writes";

/**
 * **كتابة كمية معلّقة + حفظ فوري** (٢٤ ديسمبر ٢٠٢٦، vc270): مرتجع ٥ قطع × ١٠، المستخدم كتب «١»
 * وداس حفظ قبل ما الـ٢٥٠ مللي تخلص. الحفظ لازم ياخد **١ × ١٠ = ١٠**، مش ٥ × ١٠ = ٥٠.
 */
describe("البنود اللي بتروح للحفظ", () => {
  const lines = [{ qty: 5, price: 10, discount: 0, total: 50 }];

  it("كمية معلّقة = ١ ⇒ البند المحفوظ ١ × ١٠ = ١٠", () => {
    const out = applyPendingItemWrites(lines, new Map([["qty:0", 1]]));
    expect(out[0]!.qty).toBe(1);
    expect(out[0]!.total).toBe(10);
  });

  it("سعر معلّق = ٧ ⇒ الإجمالي ٥ × ٧ = ٣٥", () => {
    const out = applyPendingItemWrites(lines, new Map([["price:0", 7]]));
    expect(out[0]!.price).toBe(7);
    expect(out[0]!.total).toBe(35);
  });

  it("كمية وسعر معلّقين على نفس البند ⇒ الاتنين بيتطبقوا", () => {
    const out = applyPendingItemWrites(
      lines,
      new Map([
        ["qty:0", 2],
        ["price:0", 3],
      ]),
    );
    expect(out[0]!.qty).toBe(2);
    expect(out[0]!.price).toBe(3);
    expect(out[0]!.total).toBe(6);
  });

  it("مفيش كتابات معلّقة ⇒ البنود زي ما هي (نفس المرجع)", () => {
    const out = applyPendingItemWrites(lines, new Map());
    expect(out).toBe(lines);
    expect(out[0]!.qty).toBe(5);
  });

  it("مفتاح لبند مش موجود ما بيكسرش الحفظ", () => {
    const out = applyPendingItemWrites(lines, new Map([["qty:9", 3]]));
    expect(out[0]!.qty).toBe(5);
  });

  it("سقف المرتجع بيتطبق في الحفظ زي الشاشة: ٣ مطلوب والسقف ١ ⇒ ١", () => {
    const out = applyPendingItemWrites(lines, new Map([["qty:0", 3]]), () => 1);
    expect(out[0]!.qty).toBe(1);
    expect(out[0]!.total).toBe(10);
  });
});

describe("كتابة السطر نفسها (الشاشة والحفظ من دالة واحدة)", () => {
  const line = { qty: 5, price: 10, discount: 0, total: 50 };

  it("كمية صفر ما بتمسّش السطر", () => {
    expect(applyQtyWrite(line, 0)).toBe(line);
  });

  it("سعر بيتقرّب خانتين في خانة السعر، والإجمالي على الخام — زي setPrice بالحرف", () => {
    const out = applyPriceWrite(line, 3.3333);
    expect(out.price).toBe(3.33);
    // السعر بيتقرّب لخانتين (٣٫٣٣) وبعدين يتضرب — نفس `lineTotal`، فـ٥ × ٣٫٣٣ = ١٦٫٦٥.
    expect(out.total).toBe(16.65);
  });

  it("خصم السطر بيدخل في الإجمالي", () => {
    const out = applyQtyWrite({ ...line, discount: 10 }, 2);
    expect(out.total).toBe(18);
  });
});
