import { describe, expect, it } from "vitest";
import { countServerBase } from "./stocktake";
import { inventoryProducts } from "./stock-number";

/**
 * **الأساس اللي بيتبعت للسيرفر، ورقم الصنف على الشاشتين** (٣٠ ديسمبر ٢٠٢٦).
 *
 * مقيس على «اطياب كبد وقوانص» من بيانات مينا: الرصيد المخزّن **١**، وجردة معتمدة لسه على الجهاز
 * **٧** (صف `stock_count` في الطابور). الشاشتين كانتا بتقولوا رقمين (الكارت ١، الجرد ٧)، وأمر الجرد
 * كان بيبعت `base = 7` للسيرفر — والسيرفر بيحسب `v_target = p_qty + (v_now − p_base)` = `1 + (1 − 7)`
 * = **‎-5**. مخزون سالب من عدّة صح.
 */
describe("أساس الجرد اللي بيتبعت للسيرفر", () => {
  it("جردة لسه على الجهاز: الشاشة ٧ والمخزّن ١ ⇒ السيرفر بياخد ١", () => {
    expect(countServerBase(1, 7)).toBe(1);
  });

  it("مفيش جردة معلّقة: الشاشة = المخزّن، ومفيش فرق", () => {
    expect(countServerBase(5, 5)).toBe(5);
    expect(countServerBase(0, 0)).toBe(0);
  });

  it("مفيش رقم مخزّن ⇒ رقم الشاشة بدل صفر", () => {
    expect(countServerBase(undefined, 7)).toBe(7);
    expect(countServerBase(null, 7)).toBe(7);
    expect(countServerBase(undefined, undefined)).toBe(0);
  });

  it("نفس الصنف على المخزون والكارت: رقم واحد من دالة واحدة", () => {
    const stored = [{ id: "p1", name: "اطياب كبد وقوانص", qty: 1 }];
    const counted = new Map([["p1", 7]]);
    // الجردة اللي على الجهاز هي الرقم المعروض — على الشاشتين.
    expect(inventoryProducts(stored as never, counted)[0]?.qty).toBe(7);
    // ومن غير جردة: المخزّن زي ما هو.
    expect(inventoryProducts(stored as never, new Map())[0]?.qty).toBe(1);
  });
});
