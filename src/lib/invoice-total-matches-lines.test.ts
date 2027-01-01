import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **حارس تطابق الإجمالي مع البنود وقت الحفظ** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس).
 *
 * CR-60625: `subtotal = total = ١٬٨٨٩٫٠٠`، خصم ٠، `extra_total` ٠، ومجموع الـ١١ سطر ٩٬٥٠١٫٠٠ —
 * فرق ٤٢٩ (٣ × ١٤٣، سعر الموزريلا في نفس الطلبية). يعني سطر اتشال أو اتعدّل والإجمالي ما اتعادش
 * حسابه، والفاتورة اتحفظت بالفرق.
 */
const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8"));

describe("الإجمالي = مجموع البنود قبل الحفظ", () => {
  it("الحارس موجود ومقارنته على مجموع إجماليات السطور", () => {
    expect(SRC).toContain("let savedLinesSum = round2(savedItems.reduce((sum, it) => sum + round2(Number(it.total) || 0), 0));");
    // الفرق القديم ما يوقفش البيع: اللقطة لو اختلفت عن الشاشة، البنود بتيجي من الشاشة.
    expect(SRC).toContain('orderTrace("save:lines-from-live"');
    expect(SRC).toContain("savedItems = (items ?? []).map((it) => ({");
    expect(SRC).toContain("if (Math.abs(savedLinesSum - round2(subtotal)) > 0.05) {");
  });

  it("وبيرفض الحفظ برسالة فيها الرقمين، مش بيكتب", () => {
    expect(SRC).toContain('t("مجموع البنود {a} مش مطابق لإجمالي الفاتورة {b} — راجع البنود قبل الحفظ"');
    const at = SRC.indexOf("if (Math.abs(savedLinesSum - round2(subtotal)) > 0.05) {");
    const body = SRC.slice(at, at + 2500);
    // الرفض بيوقف الكتابة...
    expect(body).toContain("return;");
    expect(body).toContain('orderTrace("save:total-mismatch"');
    // ...وبيرجّع الزرار شغال (الفرع الطويل بتاع «فرق قديم» زوّد المسافة، فالنافذة أوسع).
    expect(body.indexOf("setSaving(false);")).toBeGreaterThan(-1);
    expect(body.indexOf("setSaving(false);")).toBeLessThan(body.indexOf("return;"));
  });

  it("وشبكة أمان: زرار الحفظ بيرجع شغال في كل الحالات", () => {
    // كل فرع رفض بينضّف `saving` بنفسه؛ الغلاف ده بيمسك أي فرع ينسى.
    expect(SRC).toContain('timed("save", "حفظ كامل", () => saveInner().finally(() => setSaving(false)), 0)');
  });
});
