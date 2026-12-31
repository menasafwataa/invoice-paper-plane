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
    expect(sh).toContain("ad-free (Amazon) build: built versionCode");
  });

  it("نسخة أمازون release مش debug، وبنفس مفتاح التوقيع", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    // ٣١ ديسمبر ٢٠٢٦: `-x lintVitalRelease` اتضاف (lint مش عيب في الملف، والملف بيقيس بعدين).
    expect(sh).toContain("./gradlew assembleRelease -x lintVitalRelease --no-daemon");
    expect(sh).toContain("signingConfig signingConfigs.release");
    // ونفس المفتاح: نفس متغيّرات PINNED_*
    expect(sh).toContain('PINNED_KEYSTORE');
  });

  it("رقم النسخة مصدره الملفّان، مفيش رقم مكتوب في السكربت", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).not.toMatch(/^VERSION_CODE=[0-9]+$/m);
    expect(sh).not.toMatch(/^VERSION_NAME=[0-9]/m);
    expect(sh).toContain('VERSION_CODE=$(tr -cd \'0-9\' < "$VERSION_FILE")');
    expect(sh).toContain('VERSION_NAME=$(tr -d');
    // وحماية الترقية: الرقم لازم يكون أعلى من أعلى رقم اتبنى قبل كده
    expect(sh).toContain("is not above $SEEN_MAX");
  });

  it("توقيع أمازون بيتم عند مكان المفتاح بالشهادة التاريخية", () => {
    const sh = readFileSync("android-apk/sign-amazon.sh", "utf8");
    expect(sh).toContain("CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE");
    expect(sh).toContain("apksigner");
    expect(sh).toContain("debuggable");
    expect(sh).toContain("trap wipe EXIT");
  });

  it("السكربت بيرجع لجذر الريبو قبل كتابة سجل الإصدار", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    const afterGradle = sh.indexOf("./gradlew assemble");
    const back = sh.indexOf('cd "$REPO_ROOT" || { echo "::error::could not go back', afterGradle);
    const history = sh.indexOf("version-history.txt", afterGradle);
    expect(back).toBeGreaterThan(afterGradle);
    expect(history).toBeGreaterThan(back);
  });

  it("وضع التجربة الجاف ما بيكتبش سجل ولا عدّاد وما بينشرش", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    const dry = sh.indexOf("BUILD_DRY_RUN");
    expect(dry).toBeGreaterThan(0);
    expect(sh.indexOf("version-history.txt", dry)).toBeGreaterThan(dry);
    // نسخة أمازون ما بتزوّدش العدّاد
    const amazonExit = sh.indexOf("ad-free (Amazon) build: built versionCode");
    expect(amazonExit).toBeGreaterThan(0);
    expect(amazonExit).toBeLessThan(sh.indexOf("version-history.txt", dry));
  });

  it("نسخة أمازون بتستهدف شهادة الرفع التاريخية CB:29:EE:45", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).toContain("AMAZON_CERT_SHA256");
    expect(sh).toContain("CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE");
    expect(sh).toContain('USE_RELEASE_KEYSTORE="${USE_RELEASE_KEYSTORE:-1}"');
  });

  it("نسخة أمازون من غير إذن تثبيت التطبيقات، والنسخة العادية محتفظة بيه", () => {
    const sh = readFileSync("android-apk/build.sh", "utf8");
    expect(sh).toContain('export VITE_STORE="amazon"');
    expect(sh).toContain('REQUEST_INSTALL_PACKAGES removed: the store updates this copy');
    // النص الحالي للرسالة (كان «… ad-free (store) build»).
    expect(sh).toContain("REQUEST_INSTALL_PACKAGES is still granted in the manifest of a store build");
    // والمانيفست الأصلي (النسخة العادية) لسه فيه الإذن
    expect(readFileSync("android/app/src/main/AndroidManifest.xml", "utf8")).toContain("REQUEST_INSTALL_PACKAGES");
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
