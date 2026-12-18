import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * التوكن في شريط العنوان بيفضل في تاريخ المتصفح. اللي يفتح التاريخ بياخد جلسة كاملة (مراجعة ١٩).
 * الحارس ده بيمنع رجوع العيب: الـhash لازم يتشال بعد ما الجلسة تثبت، وقبل أي تنقّل.
 */
describe("تنضيف توكن الدخول من العنوان", () => {
  const src = readFileSync("src/integrations/supabase/client.ts", "utf8");

  it("بيشيل الـhash بـreplaceState مش بتغيير location.hash", () => {
    const fn = src.slice(src.indexOf("function stripAuthHash"));
    expect(fn).toMatch(/history\.replaceState\(null, "", window\.location\.pathname \+ window\.location\.search\)/);
    // `location.hash = ""` بتضيف مدخل في التاريخ وبتشغّل hashchange — ممنوعة هنا.
    expect(fn).not.toMatch(/location\.hash\s*=/);
  });

  it("بيتشال بعد ما الجلسة تثبت، مش قبلها", () => {
    expect(src).toMatch(/onAuthStateChange\(/);
    expect(src).toMatch(/SIGNED_IN/);
    // الترتيب: إنشاء العميل الأول، وبعده ربط المستمع.
    expect(src.indexOf("createClient<Database>")).toBeLessThan(src.indexOf("onAuthStateChange("));
  });

  it("بيغطي الحالة اللي العميل فيها قرا الـhash قبل ربط المستمع", () => {
    expect(src).toMatch(/setTimeout\(stripAuthHash, 0\)/);
  });
});
