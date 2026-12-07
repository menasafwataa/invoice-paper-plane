import { describe, expect, it, afterEach } from "vitest";
import { ANDROID_APK_URL, isNativeApp } from "@/lib/android-app";

const w = window as unknown as { Capacitor?: unknown };

afterEach(() => {
  w.Capacitor = undefined;
});

describe("android download link", () => {
  it("points at the newest release, not a fixed version tag", () => {
    expect(ANDROID_APK_URL).toContain("/releases/latest/download/");
    expect(ANDROID_APK_URL).not.toMatch(/releases\/download\/vc\d+/);
  });

  it("asks for the asset name every release carries", () => {
    expect(ANDROID_APK_URL.endsWith("/app-release.apk")).toBe(true);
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
