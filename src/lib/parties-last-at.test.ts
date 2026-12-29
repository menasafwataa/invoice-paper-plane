import { describe, expect, it } from "vitest";
import { documentsNeededForLastAt } from "./parties-last-at";

/**
 * **القاعدة: «لسه بيتحسب» ما تفتحش تحميل القوائم** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتفسّر `data === null` على إنها «مفيش قاعدة» وهي لسه بتنتظر، فتحمّل كل الفواتير
 * والسندات في أول رسمة بارد. التست ده بيثبّت الحالات الأربعة.
 */
describe("تحميل قوائم الأطراف: الحالة بتفرق", () => {
  it("لسه بيتحسب ⇒ ما نحمّلش", () => {
    expect(documentsNeededForLastAt({ isSuccess: false, isError: false, data: undefined })).toBe(false);
    expect(documentsNeededForLastAt({ isSuccess: false, isError: false, data: null })).toBe(false);
  });

  it("القاعدة ردّت بخريطة ⇒ ما نحمّلش", () => {
    expect(documentsNeededForLastAt({ isSuccess: true, isError: false, data: new Map([["p1", 1]]) })).toBe(false);
  });

  it("القاعدة ردّت مفيش ⇒ نحمّل (الاحتياطي)", () => {
    expect(documentsNeededForLastAt({ isSuccess: true, isError: false, data: null })).toBe(true);
  });

  it("القاعدة فشلت ⇒ نحمّل (الاحتياطي)", () => {
    expect(documentsNeededForLastAt({ isSuccess: false, isError: true, data: undefined })).toBe(true);
  });
});
