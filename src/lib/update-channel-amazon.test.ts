import { describe, expect, it } from "vitest";
import { newestRelease } from "./update-check";

/**
 * مسار التحديث المباشر مبيعرضش أبدًا نسخة أقدم من اللي على الموبايل.
 *
 * صفحة التنزيل القديمة كان آخر إصدار عليها 2026-12-13 (عصر 1.6.11). أي مستخدم على vc53 لو اتعرض
 * عليه الملف ده، أندرويد بيرفض التركيب ويبقى شكل التحديث «بايظ» (مني، 15 ديسمبر 2026).
 */

const release = (tag: string, build = "2026-12-13T10:11:18Z") => ({
  tag_name: tag,
  name: tag,
  html_url: `https://example.invalid/${tag}`,
  body: `build: ${build}`,
  assets: [{ name: "app-release.apk", browser_download_url: `https://example.invalid/${tag}/app-release.apk` }],
});

describe("تحديث النسخة المباشرة", () => {
  it("إصدار أحدث إصداره vc45 والمركّب vc53 ⇒ مفيش تحديث", () => {
    expect(newestRelease([release("vc45-release")], 53)).toBeNull();
  });

  it("إصدار vc54 والمركّب vc53 ⇒ هو التحديث", () => {
    expect(newestRelease([release("vc54-release")], 53)?.tag_name).toBe("vc54-release");
  });

  it("من غير رقم مركّب معروف، السلوك القديم زي ما هو (بالوقت)", () => {
    expect(newestRelease([release("vc45-release")], null)?.tag_name).toBe("vc45-release");
  });

  it("تاج من غير رقم (v1.0.0) ميتفلترش بالرقم", () => {
    expect(newestRelease([release("v1.0.0")], 53)?.tag_name).toBe("v1.0.0");
  });
});
