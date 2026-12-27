/**
 * **رقم لسه ما اتحسبش ما يطبعش صفر** (٢٧ ديسمبر ٢٠٢٦).
 *
 * مقيس في البوابة: أول فتح بعد الاسترجاع، مستحقات العملاء بتظهر **٠** لحد ما قاعدة الجهاز تتبني،
 * وبعدها **٧٤٬٢١٠٫٠١**. الصفر هنا رقم كاذب — مينا منع الرقم القصير من غير تحذير.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { balanceTileSide, salesTile, COMPUTING_TEXT } from "./home-tiles";

describe("كارت الرصيد وقت الحساب", () => {
  it("لسه بيتحسب: بيقول النص، مش صفر", () => {
    const t = balanceTileSide(0, false, "customer", true);
    expect(t.value).toBe(COMPUTING_TEXT);
    expect(t.value).not.toBe(0);
    expect(t.after).toBe("");
  });

  it("بعد ما يخلص: الرقم الحقيقي", () => {
    expect(balanceTileSide(74210.01, false, "customer", false).value).toBe(74210.01);
  });

  it("ناقص من الجهاز: شرطة، مش صفر", () => {
    expect(balanceTileSide(0, true, "customer", false).value).toBe("—");
  });

  it("كارت المبيعات كمان: لسه بيتحسب مش شرطة", () => {
    expect(salesTile(0, false, true).value).toBe(COMPUTING_TEXT);
    expect(salesTile(0, true, true).value).toBe(COMPUTING_TEXT);
    expect(salesTile(1500, false, false).value).toBe(1500);
  });

  it("الشاشة بتمرّر حالة الحساب للكارتات", () => {
    const src = readFileSync("src/routes/_authenticated/index.tsx", "utf8");
    expect(src).toContain("const balancesComputing = !balancesLive && !snapshot;");
    expect(src).toContain('balanceTileSide(shownCustomers.net, partiesMissing, "customer", balancesComputing)');
    expect(src).toContain('balanceTileSide(shownSuppliers.net, partiesMissing, "supplier", balancesComputing)');
    expect(src).toContain("salesTile(shownToday.sales, salesUnavailable, waitingForNumbers)");
    expect(src).toContain("salesTile(shownMonth.sales, salesUnavailable, waitingForNumbers)");
  });
});
