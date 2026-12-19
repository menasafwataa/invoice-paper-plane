import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **الشريط السفلي الثابت ما يغطّيش آخر المحتوى** (١٩ ديسمبر ٢٠٢٦).
 *
 * شريط الحفظ في شاشة الفاتورة `fixed inset-x-0 bottom-0` بارتفاع ~١٣٠ بكسل، والصفحة ما كانش ليها
 * مساحة تحته: آخر صفوف جدول الأصناف (وفيها زر «أضف») كانت تحته، فالضغط عليها بيروح للشريط —
 * وأدوات الفحص بتقول «obscured». أي زر في آخر الصفحة كان مش قابل للضغط على الموبايل.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("شريط الفاتورة الثابت", () => {
  it("فيه مساحة (h-36) قبل الشريط الثابت", () => {
    const spacer = SRC.indexOf('<div className="h-36" aria-hidden />');
    const bar = SRC.indexOf('<div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-2 shadow-float safe-bottom">');
    expect(spacer).toBeGreaterThan(0);
    expect(bar).toBeGreaterThan(0);
    expect(spacer).toBeLessThan(bar);
  });
});
