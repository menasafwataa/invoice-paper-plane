import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStoreChannel, needsInstallerPermission, storeCopyOf } from "./store-channel";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("قناة المتجر في البناء", () => {
  it("نسخة أمازون بتعرف نفسها من وقت البناء", () => {
    vi.stubEnv("VITE_STORE", "amazon");
    expect(buildStoreChannel()).toBe("amazon");
  });

  it("النسخة المباشرة مالها متجر", () => {
    vi.stubEnv("VITE_STORE", "");
    expect(buildStoreChannel()).toBe("");
  });

  it("نسخة المتجر بتفضل نسخة متجرها حتى لو أندرويد ما قالش مصدر التثبيت", () => {
    vi.stubEnv("VITE_STORE", "amazon");
    expect(storeCopyOf(undefined)).toBe("amazon");
    expect(storeCopyOf("play")).toBe("amazon");
  });

  it("النسخة المباشرة بتسأل مصدر التثبيت", () => {
    vi.stubEnv("VITE_STORE", "");
    expect(storeCopyOf("amazon")).toBe("amazon");
    expect(storeCopyOf(undefined)).toBe("");
  });

  it("إذن تثبيت التطبيقات مطلوب للنسخة المباشرة بس", () => {
    expect(needsInstallerPermission("amazon")).toBe(false);
    expect(needsInstallerPermission("play")).toBe(false);
    expect(needsInstallerPermission("")).toBe(true);
  });
});
