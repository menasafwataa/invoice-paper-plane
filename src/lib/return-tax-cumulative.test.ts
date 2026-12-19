import { describe, expect, it } from "vitest";
import { returnTaxShare } from "./tax";

/**
 * ضريبة الأصل لازم ترجع بالقرش (١٩ ديسمبر ٢٠٢٦). أصل ٣ وحدات × ١٠٠ وضريبته ٣٧٫٨١، وبترجع وحدة
 * في كل مرتجع: كل مرتجع لوحده = ١٢٫٦٠، والتلاتة = ٣٧٫٨٠ — الرصيد يفضل ٠٫٠١ والعميل رجّع كل حاجة.
 * القاعدة: النصيب بيتحسب **تراكمي** (تقريب الضريبة × النسبة التراكمية ناقص اللي اتخصم خلاص).
 */
const lines = [{ name: "ضريبة", amount: 37.81 }];

const run = (units: number[]) => {
  let tax = 0;
  let sub = 0;
  const shares: number[] = [];
  for (const u of units) {
    const r = returnTaxShare({
      lines,
      subtotal: u * 100,
      origSubtotal: 300,
      alreadyReturnedTax: tax,
      alreadyReturnedSubtotal: sub,
    });
    shares.push(r?.amount ?? 0);
    tax += r?.amount ?? 0;
    sub += u * 100;
  }
  return { shares, total: Math.round(tax * 100) / 100 };
};

describe("نصيب المرتجع من ضريبة الأصل", () => {
  it("٣ مرتجعات وحدة-وحدة على ٣٣٧٫٨١: المجموع ٣٧٫٨١ بالقرش", () => {
    const { shares, total } = run([1, 1, 1]);
    expect(shares).toEqual([12.6, 12.61, 12.6]);
    expect(total).toBe(37.81);
  });

  it("مرتجع واحد بكامل الكمية: الضريبة كاملة مرة واحدة", () => {
    const r = returnTaxShare({ lines, subtotal: 300, origSubtotal: 300 });
    expect(r?.amount).toBe(37.81);
  });

  it("مرتجعين نص الكمية: مجموعهم الضريبة بالقرش", () => {
    const first = returnTaxShare({ lines, subtotal: 150, origSubtotal: 300 });
    const second = returnTaxShare({
      lines, subtotal: 150, origSubtotal: 300,
      alreadyReturnedTax: first?.amount ?? 0, alreadyReturnedSubtotal: 150,
    });
    expect(Math.round(((first?.amount ?? 0) + (second?.amount ?? 0)) * 100) / 100).toBe(37.81);
  });

  it("ضريبة قرش واحد على ٣ وحدات: مجموع المرتجعات ٠٫٠١ مش أكتر ولا أقل", () => {
    const one = [{ name: "ضريبة", amount: 0.01 }];
    let tax = 0, sub = 0;
    const got: number[] = [];
    for (const u of [1, 1, 1]) {
      const r = returnTaxShare({ lines: one, subtotal: u * 100, origSubtotal: 300, alreadyReturnedTax: tax, alreadyReturnedSubtotal: sub });
      got.push(r?.amount ?? 0);
      tax += r?.amount ?? 0;
      sub += u * 100;
    }
    expect(Math.round(tax * 100) / 100).toBe(0.01);
  });

  it("ما بيتعداش الضريبة لو المرتجعات اتعدّت الكمية", () => {
    const r = returnTaxShare({ lines, subtotal: 300, origSubtotal: 300, alreadyReturnedTax: 37.81, alreadyReturnedSubtotal: 300 });
    expect(r).toBeNull();
  });
});
