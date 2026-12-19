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
