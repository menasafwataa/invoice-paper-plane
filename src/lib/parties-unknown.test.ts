import { describe, expect, it } from "vitest";
import { partiesUnknown } from "./home-tiles";

/**
 * **الرئيسية «—» وشاشة العملاء ٠ على نفس الجهاز** (٢٥ ديسمبر ٢٠٢٦).
 * `balMap === null` كانت بتتقري «مش معروفة» على طول. في الوضع المحلي مفيش أرصدة محسوبة = صفر.
 */
const base = { customersMissing: false, suppliersMissing: false, balanceMapReady: true };

describe("أرصدة الأطراف: معروفة ولا لأ", () => {
  it("الخريطة جاهزة ⇒ معروفة (صفر هو صفر)", () => {
    expect(partiesUnknown(base)).toBe(false);
  });
  it("الخريطة لسه ما اتولدتش في الوضع المحلي ⇒ صفر، مش «—»", () => {
    expect(partiesUnknown({ ...base, balanceMapReady: false, localOnly: true })).toBe(false);
  });
  it("الخريطة لسه ما اتولدتش مع سيرفر ⇒ «—»", () => {
    expect(partiesUnknown({ ...base, balanceMapReady: false, localOnly: false })).toBe(true);
  });
  it("قايمة العملاء نفسها ناقصة ⇒ «—» حتى في الوضع المحلي", () => {
    expect(partiesUnknown({ ...base, customersMissing: true, localOnly: true })).toBe(true);
  });
});
