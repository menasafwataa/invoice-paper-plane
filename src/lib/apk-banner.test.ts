import { beforeEach, describe, expect, it } from "vitest";
import { isAndroidBrowser, isPublicCustomerPath, rememberDismissed, shouldShowApkBanner, wasDismissed } from "./apk-banner";

const PHONE = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const base = { path: "/", native: false, dismissed: false };

describe("apk banner", () => {
  beforeEach(() => localStorage.clear());
  it("shows on an Android phone browser", () => {
    expect(shouldShowApkBanner({ ...base, ua: PHONE })).toBe(true);
  });
  it("hides on desktop and on iPhone (an APK cannot install there)", () => {
    expect(shouldShowApkBanner({ ...base, ua: DESKTOP })).toBe(false);
    expect(shouldShowApkBanner({ ...base, ua: IPHONE })).toBe(false);
    expect(isAndroidBrowser(IPHONE)).toBe(false);
  });
  it("hides inside the installed app", () => {
    expect(shouldShowApkBanner({ ...base, ua: PHONE, native: true })).toBe(false);
  });
  it("hides on customer-facing pages", () => {
    expect(isPublicCustomerPath("/order/abc")).toBe(true);
    expect(isPublicCustomerPath("/privacy")).toBe(true);
    expect(isPublicCustomerPath("/orders")).toBe(false);
    expect(shouldShowApkBanner({ ...base, ua: PHONE, path: "/order/abc" })).toBe(false);
  });
  it("remembers a dismissal on the device", () => {
    expect(wasDismissed()).toBe(false);
    rememberDismissed();
    expect(wasDismissed()).toBe(true);
    expect(shouldShowApkBanner({ ...base, ua: PHONE, dismissed: wasDismissed() })).toBe(false);
  });
});
