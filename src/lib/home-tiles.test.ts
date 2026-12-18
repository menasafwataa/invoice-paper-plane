import { describe, expect, it } from "vitest";

import { balanceTile, homeMissing, invoicesUnknown, salesTile } from "./home-tiles";

/**
 * The rep opened the app to four dashes and a line saying the home numbers were not on the phone,
 * on a phone that held every invoice those numbers were made of. The figures come from the device
 * documents; a dash belongs only where that list is genuinely absent.
 */
describe("the home tiles", () => {
  it("shows the day's sales from the device documents, even when no summary call answered", () => {
    expect(salesTile(1500, false)).toEqual({ value: 1500, missing: false });
  });

  it("shows a dash for the sales only when the invoices are not on the phone", () => {
    expect(salesTile(1500, true)).toEqual({ value: "—", missing: true });
  });

  it("shows the balances from the parties on the phone", () => {
    expect(balanceTile(-3691.02, false)).toEqual({ value: -3691.02, missing: false });
  });

  it("shows a dash for a balance only when its party list is missing", () => {
    expect(balanceTile(0, true)).toEqual({ value: "—", missing: true });
  });

  it("asks for the warning line only when something really is missing", () => {
    expect(homeMissing({ invoicesMissing: false, partiesMissing: false })).toBe(false);
    expect(homeMissing({ invoicesMissing: true, partiesMissing: false })).toBe(true);
    expect(homeMissing({ invoicesMissing: false, partiesMissing: true })).toBe(true);
  });
});

describe("قايمة فاضية مش صفر", () => {
  it("جهاز لسه بينزّل: الرقم غير متاح مش صفر", () => {
    expect(invoicesUnknown({ missing: false, count: 0, stepDone: false })).toBe(true);
  });

  it("خطوة الفواتير خلصت والشركة مفيهاش فواتير: الصفر حقيقي", () => {
    expect(invoicesUnknown({ missing: false, count: 0, stepDone: true })).toBe(false);
  });

  it("فيه فواتير على الجهاز: الرقم محسوب", () => {
    expect(invoicesUnknown({ missing: false, count: 12, stepDone: false })).toBe(false);
  });

  it("القايمة نفسها مش على الجهاز: غير متاح", () => {
    expect(invoicesUnknown({ missing: true, count: 0, stepDone: true })).toBe(true);
  });
});
