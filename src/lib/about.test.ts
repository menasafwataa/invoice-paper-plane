import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_VERSION_NAME, FACEBOOK_PAGE_URL, SOCIAL_LINKS } from "./about";

describe("about", () => {
  it("shows the same version the APK is built with", () => {
    const gradle = readFileSync("android/app/build.gradle", "utf8");
    expect(gradle).toContain(`versionName "${APP_VERSION_NAME}"`);
  });
  it("has the three account pages, https, no post links", () => {
    expect(SOCIAL_LINKS.map((l) => l.key)).toEqual(["tiktok", "facebook", "instagram"]);
    for (const l of SOCIAL_LINKS) {
      expect(l.url.startsWith("https://")).toBe(true);
      expect(l.url).not.toMatch(/\/(video|reel|p)\//);
    }
    expect(SOCIAL_LINKS[0].url).toBe("https://www.tiktok.com/@almandoubapp");
    expect(SOCIAL_LINKS[1].url).toContain("1459765480562116");
    expect(SOCIAL_LINKS[2].url).toBe("https://www.instagram.com/almandoubapp/");
  });
  it("the app has one Facebook destination", () => {
    const settings = readFileSync("src/routes/_authenticated/settings.tsx", "utf8");
    expect(settings).not.toContain("facebook.com/");
    expect(settings).toContain("FACEBOOK_PAGE_URL");
    expect(SOCIAL_LINKS[1].url).toBe(FACEBOOK_PAGE_URL);
  });
});
