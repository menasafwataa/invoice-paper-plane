/**
 * عدّاد التسطيبات لصاحب الحساب بس — مش للمدير ومش للموظف.
 *
 * مينا (١٧ ديسمبر ٢٠٢٦): «عدد التسطيبات يبان له هو بس». الاختبار ده حارس على القاعدة في المكان
 * الوحيد اللي بيقرر: `canSeeInstallStats`، وكل الشاشات بتسألها.
 */
import { describe, expect, it } from "vitest";
import { canSeeInstallStats, installStatsView } from "./install-stats";

describe("مين يشوف عدّاد الأجهزة", () => {
  it("صاحب الحساب بيشوفه", () => {
    expect(canSeeInstallStats("owner")).toBe(true);
  });

  it("المدير ما يشوفوش", () => {
    expect(canSeeInstallStats("manager")).toBe(false);
  });

  it("الموظف ما يشوفوش، وكذلك من غير دور", () => {
    expect(canSeeInstallStats("rep")).toBe(false);
    expect(canSeeInstallStats("")).toBe(false);
    expect(canSeeInstallStats(null)).toBe(false);
    expect(canSeeInstallStats(undefined)).toBe(false);
  });

  it("الشاشة بترجع «لصاحب الحساب بس» للمدير والموظف، مش رقم ولا صفر", () => {
    for (const role of ["manager", "rep", null]) {
      const view = installStatsView({ allowed: canSeeInstallStats(role), online: true, isPending: false, isError: false, hasStats: true });
      expect(view).toBe("not-owner");
    }
    expect(installStatsView({ allowed: canSeeInstallStats("owner"), online: true, isPending: false, isError: false, hasStats: true })).toBe("ready");
  });
});
