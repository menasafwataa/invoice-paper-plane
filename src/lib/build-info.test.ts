import { afterEach, describe, expect, it, vi } from "vitest";
import { buildInfo, buildTimeLabel, hasBuildStamp } from "./build-info";

describe("build marker", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads the commit and the build time the APK build stamped in", () => {
    vi.stubEnv("VITE_COMMIT", "4d6a20e");
    vi.stubEnv("VITE_BUILD_TIME", "2026-12-04T14:05:00Z");
    const info = buildInfo();
    expect(info.commit).toBe("4d6a20e");
    expect(info.builtAt).toBe(Date.parse("2026-12-04T14:05:00Z"));
    expect(hasBuildStamp(info)).toBe(true);
  });

  it("shows the build time in the app's own words, never as an ISO string", () => {
    vi.stubEnv("VITE_COMMIT", "4d6a20e");
    vi.stubEnv("VITE_BUILD_TIME", "2026-12-04T14:05:00Z");
    const label = buildTimeLabel();
    expect(label).not.toContain("T14:05");
    expect(label).toContain("٢٠٢٦");
    expect(label).toContain("،");
  });

  it("says nothing rather than inventing a time when the build did not stamp one", () => {
    vi.stubEnv("VITE_COMMIT", "");
    vi.stubEnv("VITE_BUILD_TIME", "");
    expect(buildTimeLabel()).toBe("");
    expect(hasBuildStamp()).toBe(false);
    expect(buildInfo().commit).toBe("");
  });

  it("treats a broken stamp as unknown instead of a 1970 build", () => {
    vi.stubEnv("VITE_COMMIT", "4d6a20e");
    vi.stubEnv("VITE_BUILD_TIME", "not a date");
    expect(buildTimeLabel()).toBe("");
    expect(hasBuildStamp()).toBe(false);
  });
});
