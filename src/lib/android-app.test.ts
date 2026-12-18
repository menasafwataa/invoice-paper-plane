import { describe, expect, it, afterEach } from "vitest";
import { AMAZON_STORE_URL, ANDROID_APK_URL, isNativeApp } from "@/lib/android-app";

const w = window as unknown as { Capacitor?: unknown };

afterEach(() => {
  w.Capacitor = undefined;
});

describe("لينك تنزيل البرنامج", () => {
  it("بيروح لقايمة أمازون — القناة الرسمية — مش صفحة إصدارات قديمة", () => {
    expect(ANDROID_APK_URL).toBe(AMAZON_STORE_URL);
    expect(ANDROID_APK_URL).toContain("amazon.com/gp/mas/dl/android?p=com.almandoub.app");
    // صفحة التنزيل القديمة كانت بتدي نسخة ١٣ ديسمبر ٢٠٢٦ (عصر 1.6.11).
    expect(ANDROID_APK_URL).not.toContain("github.com");
    expect(ANDROID_APK_URL).not.toContain("app-release.apk");
  });
});

describe("isNativeApp", () => {
  it("is false in the browser", () => {
    expect(isNativeApp()).toBe(false);
  });

  it("is true inside the Android app", () => {
    w.Capacitor = { isNativePlatform: () => true };
    expect(isNativeApp()).toBe(true);
  });

  it("does not crash on a partial bridge", () => {
    w.Capacitor = {};
    expect(isNativeApp()).toBe(false);
  });
});
