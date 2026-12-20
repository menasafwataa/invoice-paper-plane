import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SETTINGS = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"), "utf8");

/**
 * #15: «نسخة البرنامج · وقت البناء · آخر مزامنة» كانت تلاتتهم «غير معروف» على نسخة ما كتبتش
 * الـcommit (نسخة الويب أو APK قديم). كل سطر بقى بيقول حاجة صحيحة من الجهاز.
 */
describe("سطور نسخة البرنامج في الإعدادات", () => {
  it("رقم النسخة دايمًا موجود، والـcommit جنبه لو البناء كتبه", () => {
    expect(SETTINGS).toContain("import { APP_VERSION_NAME } from \"@/lib/about\";");
    expect(SETTINGS).toContain("const versionLabel = commit ? `${APP_VERSION_NAME} (${commit})` : APP_VERSION_NAME;");
    expect(SETTINGS).toContain("{versionLabel}");
  });

  it("وقت البناء بيرجع لاسم الباندل لما البناء ما يكتبش وقت", () => {
    expect(SETTINGS).toContain("const bundle = appBuildId();");
    expect(SETTINGS).toContain("const buildLabel =");
    expect(SETTINGS).toContain("{buildLabel || t(\"غير معروف\")}");
  });

  it("آخر مزامنة بترجع لآخر رد من السيرفر", () => {
    expect(SETTINGS).toContain("lastLiveAtSnapshot()");
    expect(SETTINGS).toContain("{syncLabel || t(\"غير معروف\")}");
  });
});
