import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"), "utf8"));

describe("حفظ الإعدادات: رسالة واحدة، ومش متناقضة", () => {
  it("«تم حفظ الإعدادات» مربوطة بنتيجة الكتابة على الجهاز", () => {
    expect(SRC).toContain('if (stored) toast.success(t("تم حفظ الإعدادات"));');
  });

  it("مفيش «تم حفظ» من غير شرط جنب تحذير إن الجهاز مش قادر يحفظ", () => {
    expect(SRC).not.toContain('\n      toast.success(t("تم حفظ الإعدادات"));');
  });

  it("نتيجة الكتابة بتتقرا مرة واحدة من queueSettings", () => {
    expect(SRC).toContain("const stored = queueSettings(user.id, patch);");
  });
});
