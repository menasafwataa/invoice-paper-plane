// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { saveFailureReason } from "./save-deadline";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس: الحفظ اللي فشل ما يتقالش عليه «اتحفظ» (٢٠ ديسمبر ٢٠٢٦، مينا: «كل اما اعمل سند تدوس حفظ ما حفظش»).
 *
 * السطر اللي كان في `pay()`:
 *     const outcome = done ? await write.catch(() => "saved" as const) : ("saved" as const);
 * أي فشل حقيقي من `writeOrQueue` (`storage full` لما ذاكرة الجهاز تتملى، `no signed-in user` لما
 * الجلسة ما تتقريش) كان بيتحوّل لـ«تم حفظ السند»: النافذة بتقفل، والسند مش في القايمة ولا في
 * الرصيد، ومفيش رسالة تقول ليه. الحارس بيمنع رجوع السطر ده وبيمنع سكوت الرسالة.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("saveFailureReason: السبب بلغة المستخدم", () => {
  it("ذاكرة الجهاز اتملأت", () => {
    expect(saveFailureReason(new Error("storage full: the move is not on the device"))).toContain("مساحة التخزين");
  });

  it("الجلسة مش مقروءة", () => {
    expect(saveFailureReason(new Error("no signed-in user: the move is not on the device"))).toContain("الحساب");
  });

  it("أي سبب تاني بيتقال زي ما هو بدل ما يتشال", () => {
    expect(saveFailureReason(new Error("boom"))).toBe("boom");
  });

  it("سبب فاضي ما يسيبش الرسالة فاضية", () => {
    expect(saveFailureReason(null).length).toBeGreaterThan(0);
  });
});

describe("مسار حفظ السند في كشف الحساب", () => {
  // الكود من غير تعليقات: الملف بيحكي في تعليق إن السطر القديم كان
  // `await write.catch(() => "saved")` — التعليق ده شرح، مش كود، وما ينفعش يوقّع الحارس.
  const src = stripComments(read("src/routes/_authenticated/statement.$kind.$id.tsx"));

  it("الفشل ما بيتحوّلش لـ«saved»", () => {
    expect(src).not.toContain('write.catch(() => "saved"');
  });

  it("الفشل بيتقال بسببه والنافذة بتفضل مفتوحة", () => {
    expect(src).toContain("saveFailureReason(failed)");
    expect(src).toContain('toast.error(t("السند مش على الجهاز — {why}"');
    /**
     * **الرجوع قبل قفل النافذة** — بس القفل بقى في `closeDialog()` (٣٠ ديسمبر ٢٠٢٦): الشاشة مابقتش
     * بتنادي `setPayOpen(false)` جوه الفرع، بترجع من الفرع و`closeDialog` بتتنادى في مسار النجاح
     * بس. الحارس بقى يقيس نفس القاعدة على الشكل الجديد: جوه `if (failed)` في `return`، ومفيش
     * `closeDialog(` قبله — يعني الفشل ما بيقفلش النافذة ولا بيفضّي المبلغ.
     */
    const at = src.indexOf("if (failed) {");
    expect(at).toBeGreaterThan(0);
    const back = src.indexOf("return;", at);
    expect(back).toBeGreaterThan(at);
    const closed = src.indexOf("closeDialog(", at);
    expect(closed === -1 || closed > back, "الفشل بيقفل النافذة قبل ما يرجع").toBe(true);
  });
});

describe("شاشة السندات فيها طريقة تعمل سند", () => {
  const src = read("src/routes/_authenticated/payments.tsx");

  it("زرار سند قبض وسند صرف بيفتحوا اختيار الطرف", () => {
    expect(src).toContain('setPicker("customers")');
    expect(src).toContain('setPicker("suppliers")');
  });

  it("اختيار الطرف بيفتح نافذة السند في كشف حسابه", () => {
    expect(src).toContain("search={{ pay: true }}");
    expect(src).toContain('to="/statement/$kind/$id"');
  });
});
