import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **سجل الأخطاء في ضغطة واحدة** (٢٠ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من الفاتورة لوحده»).
 *
 * السجل كان جوّا «قياسات التنقل» — واللي بيقول «البرنامج بيقفل» مش هيدوّر في قياسات. بقى مربع
 * على الشبكة الرئيسية، ورقم النسخة بقى تحت اسم «الإعدادات» على طول (الدعم بيسأل عنه كتير).
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/settings.tsx"), "utf8");

describe("الإعدادات: سجل الأخطاء ورقم النسخة", () => {
  it("«سجل الأخطاء» مربع على الشبكة الرئيسية", () => {
    expect(SRC).toContain('key: "errors"');
    expect(SRC).toContain('title: "سجل الأخطاء"');
    expect(SRC).toContain('{sec === "errors" && <CrashLogBlock />}');
  });

  it("مش مخبّي جوّا قياسات التنقل", () => {
    expect(stripComments(SRC)).not.toContain("<NavTimingPanel />\n            <CrashLogBlock />");
    expect(SRC).toContain('{sec === "perf" && <NavTimingPanel />}');
  });

  it("رقم النسخة تحت اسم الإعدادات", () => {
    const header = SRC.indexOf('title={t("الإعدادات")}');
    const version = SRC.indexOf("{versionLabel}");
    const firstSection = SRC.indexOf('{sec === "general" &&');
    expect(header).toBeGreaterThan(-1);
    // رقم النسخة جوه عنوان الإعدادات نفسه، قبل أي قسم من الأقسام.
    expect(version).toBeGreaterThan(header);
    expect(version).toBeLessThan(firstSection);
  });
});
