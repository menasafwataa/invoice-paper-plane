import { describe, expect, it, vi } from "vitest";
import { humanError, screenText } from "./screen-text";

/**
 * **حاجز النص الواحد** (٢٣ ديسمبر ٢٠٢٦).
 *
 * تلات حالات شافها مينا بعينه على الشاشة: «error code: 1016»، «Minified React error #310;
 * visit https://react.dev/errors/310»، و«upstream_unreachable». كلهم نص موجّه لمطوّر.
 */
describe("screenText — نص الخطأ اللي بيوصل للشاشة", () => {
  const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("جملة عربية بتفضل زي ما هي", () => {
    expect(screenText("الشبكة قطعت في النص", "تعذر")).toBe("الشبكة قطعت في النص");
  });

  it("كود الخطأ الملزوق في جملة عربية بيتشال", () => {
    const warn = quiet();
    const shown = screenText("تعذر الاتصال بالسيرفر — error code: 1016", "تعذر");
    expect(shown).not.toContain("1016");
    expect(shown).not.toMatch(/[A-Za-z]/);
    expect(shown).toContain("تعذر الاتصال");
    warn.mockRestore();
  });

  it("upstream_unreachable لوحده بيبقى جملة الشاشة", () => {
    const warn = quiet();
    expect(screenText("upstream_unreachable", "تعذر الحفظ")).toBe("تعذر الحفظ");
    warn.mockRestore();
  });

  it("نص React المصغّر ما بيوصلش للشاشة", () => {
    const warn = quiet();
    const shown = screenText("Minified React error #310; visit https://react.dev/errors/310 for the full message", "حدث خطأ");
    expect(shown).toBe("حدث خطأ");
    warn.mockRestore();
  });

  it("اسم نوع الاستثناء بيتشال والباقي بيفضل", () => {
    const shown = screenText("NeedsConnectionError: بنود الفواتير لسه ما نزلتش", "تعذر");
    expect(shown).toBe("بنود الفواتير لسه ما نزلتش");
  });

  it("مفيش حالة ترجع نص فاضي", () => {
    const warn = quiet();
    expect(screenText("", "تعذر")).toBe("تعذر");
    expect(screenText(undefined, "تعذر")).toBe("تعذر");
    expect(screenText("Failed to fetch", "تعذر")).toBe("تعذر");
    warn.mockRestore();
  });

  it("humanError بتقرا الرسالة من Error ومن كائن السيرفر", () => {
    const warn = quiet();
    expect(humanError(new Error("الاسم موجود بالفعل"), "تعذر")).toBe("الاسم موجود بالفعل");
    expect(humanError({ message: "duplicate key value violates unique constraint" }, "تعذر")).toBe("تعذر");
    expect(humanError(null, "تعذر")).toBe("تعذر");
    warn.mockRestore();
  });
});
