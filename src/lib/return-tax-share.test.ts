import { describe, expect, it } from "vitest";
import { returnTaxShare } from "./tax";

/**
 * **المرتجع الكامل بيرجّع اللي اتدفع فعلًا** (١٩ ديسمبر ٢٠٢٦): فاتورة ٠١٠٠١ بنودها ٣٠٠ وخصمها ٣٠
 * وضريبتها ٣٧٫٨ (صافي ٣٠٧٫٨). شاشة المرتجع كانت بتقول ٢٧٠ (الضريبة مش موجودة) فرصيد العميل يطلع
 * ١٧٠ له بدل ٢٠٧٫٨ — الفرق بالظبط الضريبة.
 */
const lines = [{ name: "ضريبة 14%", amount: 37.8 }, { name: "شحن", amount: 20 }];

describe("نصيب المرتجع من ضريبة الأصل", () => {
  it("مرتجع كامل = الضريبة كاملة", () => {
    expect(returnTaxShare({ lines, subtotal: 300, origSubtotal: 300 })).toEqual({ name: "ضريبة 14%", amount: 37.8 });
  });

  it("مرتجع نصي = نصيبه بالظبط", () => {
    expect(returnTaxShare({ lines, subtotal: 150, origSubtotal: 300 })).toEqual({ name: "ضريبة 14%", amount: 18.9 });
  });

  it("فاتورة قديمة باسم ضريبة بلا نسبة بتتقري بمبلغها", () => {
    const old = [{ name: "ضريبة القيمة المضافة", amount: 140 }];
    expect(returnTaxShare({ lines: old, subtotal: 1000, origSubtotal: 1000 })).toEqual({
      name: "ضريبة القيمة المضافة",
      amount: 140,
    });
  });

  it("فاتورة من غير ضريبة = مفيش سطر (مش صفر مضاف)", () => {
    expect(returnTaxShare({ lines: [{ name: "شحن", amount: 20 }], subtotal: 300, origSubtotal: 300 })).toBeNull();
  });

  it("مرتجع أكبر من الأصل ما يرجّعش ضريبة أكتر من اللي اتدفعت", () => {
    expect(returnTaxShare({ lines, subtotal: 600, origSubtotal: 300 })).toEqual({ name: "ضريبة 14%", amount: 37.8 });
  });
});

/**
 * **التقريب ما يزوّدش قرش على العميل** (١٩ ديسمبر ٢٠٢٦): أصل ضريبته ٠٫٠٢ و٣ بنود متساوية كل واحد
 * ٠٫٠٥ (المدفوع ٠٫١٧). ثلاثة مرتجعات منفصلة، كل واحد وحدة: كل مرتجع كان بياخد ٠٫٠١ «نصيبه المقرّب»
 * لوحده = ٠٫٠٣، فيتسجل للعميل ٠٫١٨ بدل ٠٫١٧ وهو رجّع الكمية كلها.
 */
describe("الضريبة المتبقية على المستند عبر المرتجعات", () => {
  const tiny = [{ name: "ضريبة 14%", amount: 0.02 }];
  const args = { lines: tiny, subtotal: 0.05, origSubtotal: 0.15 };

  it("تلات مرتجعات متساوية = الضريبة كلها مرة واحدة (٠٫٠٢ مش ٠٫٠٣)", () => {
    // **التوزيع تراكمي** (١٩ ديسمبر ٢٠٢٦): نصيب كل مرتجع = تقريب(الضريبة × النسبة التراكمية) ناقص
    // اللي اتخصم خلاص. على ٠٫٠٢ و٣ مرتجعات متساوية: ٠٫٠١ · ٠٫٠٠ · ٠٫٠١ — المجموع ٠٫٠٢ بالقرش.
    // قبل كده كان كل مرتجع بياخد ٠٫٠١ لوحده (٠٫٠٣) والسقف هو اللي كان بيمنع الزيادة، وآخر مرتجع
    // كان بيطلع من غير سطر خالص.
    let paid = 0;
    let sub = 0;
    const shares: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = returnTaxShare({ ...args, alreadyReturnedTax: paid, alreadyReturnedSubtotal: sub });
      shares.push(r?.amount ?? 0);
      paid += r?.amount ?? 0;
      sub += 0.05;
    }
    expect(Math.round(paid * 100) / 100).toBe(0.02);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(0.02, 2);
  });

  it("لو الباقي أقل من النصيب، بياخد الباقي بالظبط", () => {
    // مرتجع كامل الكمية بعد ما اتخصم جزء من الضريبة: الباقي هو السقف.
    const r = returnTaxShare({ lines: tiny, subtotal: 0.15, origSubtotal: 0.15, alreadyReturnedTax: 0.015 });
    expect(r?.amount).toBe(0.01);
  });

  it("مفيش باقي = مفيش سطر (مش صفر مضاف)", () => {
    expect(returnTaxShare({ ...args, alreadyReturnedTax: 0.02 })).toBeNull();
  });
});
