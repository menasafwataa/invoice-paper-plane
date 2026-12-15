import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adsBuiltIn } from "./ads";

/**
 * نسختان من نفس الكوميت: العادية فيها إعلانات، وأمازون من غير أي أثر لإعلان.
 * (أمازون رفضت النسخة اللي فيها مكتبة AdMob — 15 ديسمبر 2026.)
 */
describe("مفتاح الإعلانات في البناء", () => {
  it("VITE_ADS=off ⇒ مفيش إعلانات، وأي قيمة تانية ⇒ إعلانات", () => {
    expect(adsBuiltIn("off")).toBe(false);
    expect(adsBuiltIn(undefined)).toBe(true);
    expect(adsBuiltIn("on")).toBe(true);
  });

  it("build.sh بيعرف الوضعين ويشيل كل أثر في وضع أمازون", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).toContain('ADS_MODE="${ADS:-on}"');
    expect(sh).toContain('export VITE_ADS="off"');
    expect(sh).toContain("play-services-ads");
    expect(sh).toContain("registerPlugin(AdMobPlugin.class)");
    // ونسخة أمازون ما بتتنشرش على صفحة التنزيل
    expect(sh).toContain("ad-free (Amazon) build: kept as a workflow artifact only");
  });

  it("نسخة أمازون release مش debug، وبنفس مفتاح التوقيع", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).toContain("./gradlew assembleRelease --no-daemon");
    expect(sh).toContain("signingConfig signingConfigs.release");
    // ونفس المفتاح: نفس متغيّرات PINNED_*
    expect(sh).toContain('PINNED_KEYSTORE');
  });

  it("ملفات الـplugin بتتشال من مصادر التطبيق في وضع أمازون", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).toContain("android/app/src/main/java/com/almandoub/app/AdMobPlugin.java");
    expect(sh).toContain("AdMobPlugin.java is still in the app sources");
  });

  it("الفحص الآلي موجود وبيدوّر على معرّف الإعلانات", () => {
    const check = readFileSync("android-apk/check-no-ads.mjs", "utf8");
    expect(check).toContain("ca-app-pub-");
    expect(check).toContain("play-services-ads");
  });
});
