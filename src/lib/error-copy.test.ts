import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NeedsConnectionError, errorDetail, userFacingDetail } from "./offline-errors";

const ROUTE_ERROR = readFileSync(resolve(process.cwd(), "src/components/app/RouteError.tsx"), "utf8");
const ROOT = readFileSync(resolve(process.cwd(), "src/routes/__root.tsx"), "utf8");

/**
 * نص الخطأ اللي بيظهر للمستخدم (٢٠ ديسمبر ٢٠٢٦).
 *
 * شاشة فشلت قراءتها كانت بتطبع `${name}: ${message}` — يعني `NeedsConnectionError: بنود الفواتير…`
 * على شاشة موبايل عربية. المندوب مش هيفهم حاجة، ومينا قاعدته إن أي حاجة غريبة على الشاشة = عيب.
 * اللي على الشاشة بقى رسالة عربية بس، والتفاصيل الكاملة اتسجلت في الـconsole للتشخيص.
 */
describe("نص الخطأ اللي بيظهر للمستخدم", () => {
  it("ما بيعرضش اسم نوع الاستثناء", () => {
    const err = new NeedsConnectionError("بنود الفواتير لسه ما نزلتش على الموبايل — دوس «نزّل»");
    const shown = userFacingDetail(err);
    expect(shown).not.toContain("NeedsConnectionError");
    expect(shown).not.toMatch(/Error|Exception/);
    expect(shown).toContain("بنود الفواتير");
  });

  it("خطأ إنجليزي بيتحوّل لكلام عربي من غير أي كود", () => {
    const shown = userFacingDetail(new TypeError("x is not a function"));
    expect(shown).not.toMatch(/[A-Za-z]/);
    expect(shown.length).toBeGreaterThan(0);
  });

  it("رسالة عربية من غير بادئة بتفضل زي ما هي", () => {
    const shown = userFacingDetail({ message: "الشبكة قطعت في النص" });
    expect(shown).toBe("الشبكة قطعت في النص");
  });

  it("الشاشات بتعرض userFacingDetail، والتفاصيل التقنية بتروح للـconsole", () => {
    for (const src of [ROUTE_ERROR, ROOT]) {
      expect(src).toContain("userFacingDetail");
      expect(src).toContain("console.warn");
      expect(src).not.toMatch(/\{detail\}/);
    }
  });

  it("errorDetail نفسه لسه بيرجّع التفاصيل للتشخيص", () => {
    expect(errorDetail(new NeedsConnectionError("x"))).toBe("NeedsConnectionError: x");
  });
});
