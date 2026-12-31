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

  /**
   * **نص مطوّرين ما يوصلش الشاشة خالص** (٢٣ ديسمبر ٢٠٢٦): `DEVELOPER_TEXT` بتمنع جمل المطوّرين،
   * والدالة بترجّع فاضي — والشاشة عندها جملتها العربية الافتراضية («حصلت مشكلة في تحميل الصفحة —
   * جرّب تاني.»). الاختبار كان بيتوقع جملة عربية من الدالة نفسها.
   */
  it("خطأ إنجليزي من المطوّرين ما بيتعرضش، والشاشة بتقول جملتها", () => {
    const shown = userFacingDetail(new TypeError("x is not a function"));
    expect(shown).toBe("");
    expect(shown).not.toMatch(/[A-Za-z]/);
    // والجملة الافتراضية موجودة على الشاشة.
    expect(ROUTE_ERROR).toContain("حصلت مشكلة في تحميل الصفحة — جرّب تاني.");
  });

  it("رسالة عربية من غير بادئة بتفضل زي ما هي", () => {
    const shown = userFacingDetail({ message: "الشبكة قطعت في النص" });
    expect(shown).toBe("الشبكة قطعت في النص");
  });

  it("الشاشات بتعرض userFacingDetail، والتفاصيل التقنية بتروح للـconsole", () => {
    for (const src of [ROUTE_ERROR, ROOT]) {
      expect(src).toContain("userFacingDetail");
      expect(src).toContain("console.warn");
      /**
       * ٣١ ديسمبر ٢٠٢٦: `${detail}` في نص قالب (مفتاح مقارنة) مش عرض على الشاشة، والفحص القديم
       * `\{detail\}` كان بيمسكه غلط. الممنوع هو عرض `detail` كعقدة في الـJSX.
       */
      expect(src).not.toMatch(/>\s*\{detail\}\s*</);
      expect(src).not.toMatch(/\{detail\}\s*<\//);
    }
  });

  it("errorDetail نفسه لسه بيرجّع التفاصيل للتشخيص", () => {
    expect(errorDetail(new NeedsConnectionError("x"))).toBe("NeedsConnectionError: x");
  });
});
