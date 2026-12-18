import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";

/**
 * الخطوط كانت بتتنزّل من Google Fonts قبل رسم النص (٢٩٠ كيلوبايت على نت ضعيف). بقت جوّه البيلد —
 * والحارس ده بيمنع رجوعها للشبكة أو ضياع ملف خط.
 */
describe("الخطوط محليّة", () => {
  const css = readFileSync("src/fonts.css", "utf8");

  it("مفيش أي رابط لـGoogle Fonts في كود التطبيق", () => {
    for (const f of ["src/routes/__root.tsx", "src/styles.css", "src/lib/share.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/fonts\.googleapis\.com/);
    }
  });

  it("كل خط مذكور في الـCSS موجود في public/fonts", () => {
    const files = readdirSync("public/fonts");
    for (const m of css.matchAll(/url\('\/fonts\/([^']+)'\)/g)) {
      expect(files).toContain(m[1]);
    }
  });

  it("نسخة الطباعة (public/fonts.css) مطابقة للمصدر", () => {
    expect(existsSync("public/fonts.css")).toBe(true);
    expect(readFileSync("public/fonts.css", "utf8")).toBe(css);
  });
});
