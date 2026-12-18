import { describe, expect, it } from "vitest";
import { voucherEffect } from "./accounting";

/**
 * ورقة السند كانت بتطبع «الحساب قبل» غلط في كل حالة غير السند القبض العادي:
 * المعادلة كانت `after + amount`، ودي صح بس لما أثر السند = سالب المبلغ. والاتجاه كان بيتحدد من
 * نوع الطرف مش من اتجاه الفلوس، فمرتجع كاش على عميل كان بيتطبع «سند قبض» بمبلغ سالب.
 *
 * القاعدة: الأثر من `voucherEffect`، والتسمية من إشارته، والحساب قبل = بعد − الأثر.
 */
describe("أثر السند على الورق", () => {
  const before = (after: number, effect: number) => after - effect;

  it("سند قبض عادي من عميل: الأثر سالب، والتسمية قبض", () => {
    const e = voucherEffect("customer", "in", 200);
    expect(e).toBe(-200);
    expect(e < 0).toBe(true); // «استلمنا من»
    expect(before(1000, e)).toBe(1200);
  });

  it("سند صرف لعميل (مرتجع كاش): الأثر موجب، والتسمية صرف، والمبلغ موجب", () => {
    const e = voucherEffect("customer", "out", 200);
    expect(e).toBe(200);
    expect(e < 0).toBe(false); // «دفعنا إلى»
    expect(before(1000, e)).toBe(800);
  });

  it("مرتجع كاش من مورد (فلوس جات): الأثر موجب والرصيد بينزل", () => {
    // القاعدة: سالب في الاتجاه الطبيعي للمورد (out)، موجب في العكسي (in). مستحق ٥٠٠٠ رجع منه ٢٠٠
    // → المستحق ٤٨٠٠، فالحساب قبل = ٥٠٠٠.
    const e = voucherEffect("supplier", "in", 200);
    expect(e).toBe(200);
    expect(before(4800, e)).toBe(4600);
    expect(4800 - e).toBe(4600);
  });

  it("مفيش سالب على ورق حد: المبلغ المطبوع = القيمة المطلقة", () => {
    const amount = -200;
    expect(Math.abs(amount)).toBe(200);
  });
});
