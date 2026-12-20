import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * الاستيراد مش بيترجع: ملف غلط = عملاء وأصناف وفواتير مخلوطة. القاعدة اللي البرنامج بيقولها في
 * «حذف بياناتي» — نسخة الأول — لازم تنطبق هنا كمان. الحارس ده بيمنع رجوع العيب.
 */
describe("نسخة قبل الاستيراد", () => {
  const src = readFileSync("src/routes/_authenticated/import-legacy.tsx", "utf8");

  it("بياخد نسخة على الجهاز قبل runImport", () => {
    expect(src).toMatch(/deviceBackupFile\(\)/);
    expect(src).toMatch(/saveLocalBackup\(/);
    expect(src.indexOf("takePreImportBackup()")).toBeLessThan(src.indexOf("runImport(plan"));
  });

  it("لو النسخة فشلت، الاستيراد ما يبدأش", () => {
    // بعد نداء النسخة فيه مسار فشل بيرجّع من غير ما ينادي runImport
    const after = src.slice(src.indexOf("takePreImportBackup()"));
    const catchBlock = after.slice(0, after.indexOf("runImport(plan"));
    expect(catchBlock).toMatch(/catch/);
    expect(catchBlock).toMatch(/return/);
  });

  it("النسخة قبل الاستيراد لازم تكون كاملة — الناقصة مش نسخة", () => {
    // `complete` كانت بتتقرا وتترمي، فملف ناقص (جدول من كاش الموبايل أو جدول ما اتقراش) كان
    // بيتحفظ باسم «قبل-استيراد» ويتقال للمستخدم إن نسخته محفوظة. «حذف بياناتي» بيرفض الناقصة،
    // والقاعدة نفسها بتنطبق هنا (٢٠ ديسمبر ٢٠٢٦).
    expect(src).toMatch(/if \(!built\.complete\) built = await backupFile\(\)/);
    expect(src).toMatch(/if \(!built\.complete\) \{/);
    expect(src).toContain("النسخة ناقصة");
  });

  it("اسم النسخة بيتعرض للمستخدم بعد الاستيراد", () => {
    expect(src).toMatch(/نسخة احتياطية قبل الاستيراد محفوظة على الجهاز/);
  });
});
