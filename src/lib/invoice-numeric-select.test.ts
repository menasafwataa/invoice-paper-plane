import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **دوسة على خانة رقم بتحدد القيمة القديمة** (قاعدة مينا، ٨ ديسمبر ٢٠٢٦).
 *
 * «لما أدوس على خانة السعر أو الكمية القيمة القديمة تتحدد، وأكتب على طول». الشاشة كانت بتسيب المؤشر
 * جنب الرقم: خانة السعر جاية «42» من الصنف، والكتابة بتعمل «425» — والرقم الغلط بيتحفظ في الفاتورة.
 * السلوك ده موجود في `NumberField` من زمان؛ الحارس هنا بيمنع رجوعه في خانات الفاتورة المكتوبة
 * كـ`Input` عادي، وبيمنع كمان النسخة الساذجة (تحديد في `onFocus` لوحده) اللي المتصفح بيلغيه.
 */
const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
const hook = readFileSync(resolve(process.cwd(), "src/lib/select-on-focus.ts"), "utf8");

describe("خانات الأرقام في الفاتورة", () => {
  it("في هوك واحد بيرجّع معالجين (تحديد + منع رفعة الإصبع)", () => {
    expect(hook).toMatch(/export function useSelectAllOnFocus/);
    expect(hook).toMatch(/el\.select\(\)/);
    // التحديد في onFocus لوحده بيتلغي: لازم إعادة في الإطار اللي بعده.
    expect(hook).toMatch(/requestAnimationFrame\(again\)/);
    expect(hook).toMatch(/onMouseUp[\s\S]{0,120}preventDefault\(\)/);
  });

  it("الكمية والسعر (سطر الإضافة وتعديل السطر) واخدين الهوك", () => {
    expect((screen.match(/\{\.\.\.selectOnFocus\}/g) ?? []).length).toBe(4);
    expect(screen).toMatch(/value=\{pickQty\}\s*\n\s*\{\.\.\.selectOnFocus\}/);
    expect(screen).toMatch(/value=\{pickPrice\}\s*\n\s*\{\.\.\.selectOnFocus\}/);
    expect(screen).toMatch(/value=\{rowQty\}\s*\n\s*\{\.\.\.selectOnFocus\}/);
    expect(screen).toMatch(/value=\{rowPrice\}\s*\n\s*\{\.\.\.selectOnFocus\}/);
  });

  it("النسخة الساذجة ما ترجعش", () => {
    expect(screen).not.toMatch(/onFocus=\{\(e\) => e\.currentTarget\.select\(\)\}/);
    expect(screen).not.toMatch(/onFocus=\{selectAllOnFocus\}/);
  });

  it("الهوك بيتنادى فوق أي `return` مبكر في الشاشة", () => {
    const hookAt = screen.indexOf("const selectOnFocus = useSelectAllOnFocus();");
    const firstEarlyReturn = screen.indexOf("if (return_of && returnsFailed)");
    expect(hookAt).toBeGreaterThan(0);
    expect(firstEarlyReturn).toBeGreaterThan(hookAt);
  });
});
