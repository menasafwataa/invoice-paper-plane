import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_VERSION_NAME, FACEBOOK_PAGE_URL, SOCIAL_LINKS } from "./about";
import { stripComments } from "@/test/strip-comments";

describe("about", () => {
  it("بيقرا النسخة من نفس الملف اللي البناء بيكتب منه — مش رقم ثابت", () => {
    // مصدر واحد: android-apk/VERSION_NAME (وبناء الـAPK بيكتبه في gradle).
    const file = readFileSync("android-apk/VERSION_NAME", "utf8").trim();
    expect(APP_VERSION_NAME).toBe(file);
    expect(APP_VERSION_NAME).toMatch(/^\d+\.\d+\.\d+$/);
    const build = readFileSync("android-apk/build.sh", "utf8");
    expect(build).toContain('VERSION_NAME_FILE="android-apk/VERSION_NAME"');
    // والرقم القديم ما يرجعش في الكود.
    expect(readFileSync("src/lib/about.ts", "utf8")).not.toMatch(/APP_VERSION_NAME\s*=\s*"/);
  });
  it("has the three account pages, https, no post links", () => {
    expect(SOCIAL_LINKS.map((l) => l.key)).toEqual(["tiktok", "facebook", "instagram", "youtube"]);
    for (const l of SOCIAL_LINKS) {
      expect(l.url.startsWith("https://")).toBe(true);
      expect(l.url).not.toMatch(/\/(video|reel|p)\//);
    }
    expect(SOCIAL_LINKS[0].url).toBe("https://www.tiktok.com/@almandoubapp");
    expect(SOCIAL_LINKS[1].url).toContain("1459765480562116");
    expect(SOCIAL_LINKS[2].url).toBe("https://www.instagram.com/almandoubapp/");
    expect(SOCIAL_LINKS[3].url).toBe("https://www.youtube.com/@icegoldapp");
  });
  it("the app has one Facebook destination", () => {
    const settings = readFileSync("src/routes/_authenticated/settings.tsx", "utf8");
    expect(stripComments(settings)).not.toContain("facebook.com/");
    expect(settings).toContain("FACEBOOK_PAGE_URL");
    expect(SOCIAL_LINKS[1].url).toBe(FACEBOOK_PAGE_URL);
  });
});
