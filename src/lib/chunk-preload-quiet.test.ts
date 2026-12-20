import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTE = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");

/**
 * أكواد كل الشاشات كانت بتنزل بعد ٢.٥ ثانية من الفتح على نفس الرابط اللي الشاشة بتقرا منه —
 * فالبرنامج يبقى تقيل طول ما فيه نت (شكوى مينا، ٢٠ ديسمبر ٢٠٢٦). بقت على خط كويس بس، وبعد ما
 * التنزيل الخلفي يخلص.
 */
describe("تنزيل أكواد الشاشات", () => {
  it("مش على خط ضعيف ومش أثناء التنزيل الخلفي", () => {
    expect(ROUTE).toContain("if (navigator.onLine && !isSlowLink() && !downloadModeOn()) await preloadRouteChunks(router);");
  });

  it("الاستيرادات موجودة", () => {
    expect(ROUTE).toContain("isSlowLink");
    expect(ROUTE).toContain("downloadModeOn");
  });
});
