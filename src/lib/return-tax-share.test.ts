import { describe, expect, it } from "vitest";
import { returnTaxShare } from "./tax";

/**
 * ضريبة المرتجع على أصل قديم: **تراكمية**، مش نصيب مقرّب لكل مرتجع لوحده.
 *
 * العيب (١٩ ديسمبر ٢٠٢٦): أصل ٣ وحدات ×١٠٠ بضريبة ٣٧٫٨١، و٣ مرتجعات منفصلة — كل واحد ١٢٫٦٠،
 * فمجموع المرتجعات ٣٣٧٫٨٠ والباقي عند العميل ٣٣٧٫٨٠ بدل ٣٣٧٫٨١. ونفس الحكاية في الضريبة الصغيرة:
 * ٠٫٠٢ على ٣ بنود كان بيرجّع ٠٫٠٣، و٠٫٠١ كان بيرجّع صفر.
 */
const TAX = (amount: number) => [{ name: "ضريبة 14%", amount }];

/** Three returns of `sub` each against an original of `orig` with `tax`, in order. */
function threeReturns(orig: number, tax: number, sub: number) {
  let returnedSub = 0;
  let returnedTax = 0;
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const share = returnTaxShare({
      lines: TAX(tax),
      subtotal: sub,
      origSubtotal: orig,
      alreadyReturnedSubtotal: returnedSub,
      alreadyReturnedTax: returnedTax,
    });
    const amount = share?.amount ?? 0;
    out.push(amount);
    returnedSub = Math.round((returnedSub + sub) * 100) / 100;
    returnedTax = Math.round((returnedTax + amount) * 100) / 100;
  }
  return { amounts: out, total: returnedTax };
}

describe("نصيب المرتجع من ضريبة الأصل", () => {
  it("المرتجع الكامل بياخد ضريبة الأصل كلها", () => {
    expect(returnTaxShare({ lines: TAX(37.8), subtotal: 300, origSubtotal: 300 })?.amount).toBe(37.8);
  });

  it("المرتجع النصي بياخد نص الضريبة", () => {
    expect(returnTaxShare({ lines: TAX(37.8), subtotal: 150, origSubtotal: 300 })?.amount).toBe(18.9);
  });

  it("٣ مرتجعات على أصل ضريبته ٣٧٫٨١ بتجمع ٣٧٫٨١ بالقرش، وآخر واحد بياخد الباقي", () => {
    const { amounts, total } = threeReturns(300, 37.81, 100);
    expect(amounts).toEqual([12.6, 12.61, 12.6]);
    expect(total).toBe(37.81);
  });

  it("ضريبة قرشين على ٣ بنود ×٠٫٠٥: المجموع ٠٫٠٢ مش ٠٫٠٣", () => {
    const { amounts, total } = threeReturns(0.15, 0.02, 0.05);
    expect(total).toBe(0.02);
    expect(amounts.reduce((a, b) => a + b, 0)).toBeCloseTo(0.02, 10);
  });

  it("ضريبة قرش واحد على ٣ بنود: المجموع قرش واحد مش صفر", () => {
    const { total } = threeReturns(0.15, 0.01, 0.05);
    expect(total).toBe(0.01);
  });

  it("مرتجع اتسجل بضريبة أكتر من نصيبه ما بياخدش سالب", () => {
    const share = returnTaxShare({
      lines: TAX(10),
      subtotal: 50,
      origSubtotal: 100,
      alreadyReturnedSubtotal: 100,
      alreadyReturnedTax: 10,
    });
    expect(share).toBeNull();
  });

  it("فاتورة أصلها بلا سطر ضريبة: مفيش سطر للمرتجع", () => {
    expect(returnTaxShare({ lines: [{ name: "شحن", amount: 20 }], subtotal: 100, origSubtotal: 100 })).toBeNull();
    expect(returnTaxShare({ lines: null, subtotal: 100, origSubtotal: 100 })).toBeNull();
  });

  it("سطر الضريبة بيحمل اسمه الأصلي زي ما هو", () => {
    const share = returnTaxShare({ lines: [{ name: "ضريبة القيمة المضافة", amount: 140 }], subtotal: 500, origSubtotal: 1000 });
    expect(share).toEqual({ name: "ضريبة القيمة المضافة", amount: 70 });
  });
});
