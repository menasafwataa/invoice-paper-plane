import { beforeEach, describe, expect, it } from "vitest";
import {
  bannerHidden,
  hideBanner,
  isDeviceOnlyAccount,
  markPromptShown,
  shouldPromptAboutDeviceOnly,
  showBannerAgain,
} from "./anon-notice";

describe("who counts as a device-only account", () => {
  it("is anyone with no email and no phone", () => {
    expect(isDeviceOnlyAccount({ email: "", phone: "" })).toBe(true);
    expect(isDeviceOnlyAccount({ email: null })).toBe(true);
    expect(isDeviceOnlyAccount({ email: "   " })).toBe(true);
    expect(isDeviceOnlyAccount({ is_anonymous: true })).toBe(true);
  });

  it("is nobody who has a way back to the account", () => {
    expect(isDeviceOnlyAccount({ email: "a@b.c" })).toBe(false);
    expect(isDeviceOnlyAccount({ email: "", phone: "+2010" })).toBe(false);
    expect(isDeviceOnlyAccount({ email: "a@b.c", is_anonymous: false })).toBe(false);
    expect(isDeviceOnlyAccount(null)).toBe(false);
    expect(isDeviceOnlyAccount(undefined)).toBe(false);
  });
});

describe("the fuller prompt", () => {
  const id = "user-1";
  beforeEach(() => {
    localStorage.clear();
  });

  it("waits until there is a document to lose", () => {
    // A man who has not typed anything yet is being asked to protect nothing.
    expect(shouldPromptAboutDeviceOnly({ userId: id, deviceOnly: true, hasDocuments: false })).toBe(false);
    expect(shouldPromptAboutDeviceOnly({ userId: id, deviceOnly: true, hasDocuments: true })).toBe(true);
  });

  it("never shows for an account that has an email", () => {
    expect(shouldPromptAboutDeviceOnly({ userId: id, deviceOnly: false, hasDocuments: true })).toBe(false);
  });

  it("is felt once, not on every open", () => {
    expect(shouldPromptAboutDeviceOnly({ userId: id, deviceOnly: true, hasDocuments: true })).toBe(true);
    markPromptShown(id);
    expect(shouldPromptAboutDeviceOnly({ userId: id, deviceOnly: true, hasDocuments: true })).toBe(false);
  });

  it("مرة واحدة على الجهاز — حساب تاني على نفس الجهاز ما يفتحش المودال تاني", () => {
    /**
     * القرار (٢٥ ديسمبر ٢٠٢٦): التحذير مطلوب، والتكرار لأ. المودال كان بيتكرر لأنه مربوط بمعرّف
     * المستخدم، والجهاز كان بيغيّر معرّفه. بقى مربوط بالجهاز كمان، فمرة واحدة تكفي.
     */
    expect(shouldPromptAboutDeviceOnly({ userId: "u1", deviceOnly: true, hasDocuments: true })).toBe(true);
    markPromptShown("u1");
    expect(shouldPromptAboutDeviceOnly({ userId: "u1", deviceOnly: true, hasDocuments: true })).toBe(false);
    expect(shouldPromptAboutDeviceOnly({ userId: "u2", deviceOnly: true, hasDocuments: true })).toBe(false);
  });
});

describe("the banner", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("stays until he hides it, and can be brought back", () => {
    expect(bannerHidden("u1")).toBe(false);
    hideBanner("u1");
    expect(bannerHidden("u1")).toBe(true);
    showBannerAgain("u1");
    expect(bannerHidden("u1")).toBe(false);
  });
});
