import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asksGithub,
  checkGithubUpdate,
  dismissGithubUpdate,
  releaseDownloadUrl,
  releaseVersionCode,
} from "@/lib/github-release";

/**
 * **النسخة العادية بتشوف إشعار التحديث، ونسخة أمازون لأ** (٢٠ ديسمبر ٢٠٢٦).
 *
 * القرار القديم («التليفون بيتحدّث من أمازون وبس») كان صح لنسخة المتجر واتطبّق على النسخة العادية
 * كمان — فمين نزّل الـAPK من صفحة الإصدارات ما بقاش يعرف إن فيه أحدث.
 */
const release = {
  tag_name: "vc167-release",
  name: "المندوب 1.9.25 (versionCode 167)",
  html_url: "https://github.com/menasafwataa/Almandoub-app/releases/tag/vc167-release",
  assets: [{ name: "app-release.apk", browser_download_url: "https://example.test/app-release.apk" }],
};

afterEach(() => {
  try {
    sessionStorage.clear();
  } catch {
    /* no storage in this environment */
  }
});

describe("قراءة رقم النسخة من الـrelease", () => {
  it("بياخد versionCode من اسم الـrelease", () => {
    expect(releaseVersionCode(release)).toBe(167);
  });
  it("وبعده من التاج vc21-…", () => {
    expect(releaseVersionCode({ tag_name: "vc21-release-pinned", name: "المندوب 1.6.11" })).toBe(21);
  });
  it("وبعده آخر رقم في التاج", () => {
    expect(releaseVersionCode({ tag_name: "v1.9.24", name: null })).toBe(24);
  });
  it("release بلا رقم ⇒ صفر (مش «أحدث»)", () => {
    expect(releaseVersionCode({ tag_name: "latest", name: "بدون رقم" })).toBe(0);
  });
  it("رابط التنزيل هو ملف الـAPK", () => {
    expect(releaseDownloadUrl(release)).toBe("https://example.test/app-release.apk");
  });
});

describe("مين بيسأل GitHub", () => {
  it("النسخة العادية (مفيش متجر) في التطبيق ⇒ بتسأل", () => {
    expect(asksGithub("", true)).toBe(true);
  });
  it("نسخة أمازون ⇒ ما بتسألش أبدًا", () => {
    expect(asksGithub("amazon", true)).toBe(false);
    expect(asksGithub("play", true)).toBe(false);
  });
  it("المتصفح ⇒ ما بيسألش (بيتحدّث بإعادة تحميل)", () => {
    expect(asksGithub("", false)).toBe(false);
  });

  it("من غير ما حد يقول native، نسخة الويب في المتصفح ما بتسألش", async () => {
    const fetchJson = vi.fn(async () => release);
    // في بيئة التست مفيش Capacitor، يعني إحنا في المتصفح.
    expect(await checkGithubUpdate({ store: "", installed: 166, fetchJson })).toBeNull();
    expect(fetchJson).not.toHaveBeenCalled();
  });
});

describe("فحص التحديث", () => {
  const json = (value: unknown) => vi.fn(async () => value);

  it("النسخة العادية بتشوف إشعار لما فيه release أحدث", async () => {
    const found = await checkGithubUpdate({ store: "", native: true, installed: 166, fetchJson: json(release) });
    expect(found).toEqual({
      versionCode: 167,
      tag: "vc167-release",
      url: "https://example.test/app-release.apk",
    });
  });

  it("نسخة أمازون ما بتشوفهوش أبدًا — ومش بتسأل الشبكة أصلًا", async () => {
    const fetchJson = json(release);
    const found = await checkGithubUpdate({ store: "amazon", native: true, installed: 166, fetchJson });
    expect(found).toBeNull();
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it("مفيش أحدث ⇒ مفيش إشعار", async () => {
    expect(await checkGithubUpdate({ store: "", native: true, installed: 167, fetchJson: json(release) })).toBeNull();
    expect(await checkGithubUpdate({ store: "", native: true, installed: 200, fetchJson: json(release) })).toBeNull();
  });

  it("الفحص فشل (نت مقطوع) ⇒ مفيش إشعار ومفيش رمي", async () => {
    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(checkGithubUpdate({ store: "", native: true, installed: 166, fetchJson: failing })).resolves.toBeNull();
  });

  it("«بعدين» بيسكته للجلسة دي بس", async () => {
    dismissGithubUpdate(167);
    expect(await checkGithubUpdate({ store: "", native: true, installed: 166, fetchJson: json(release) })).toBeNull();
    sessionStorage.clear();
    expect(await checkGithubUpdate({ store: "", native: true, installed: 166, fetchJson: json(release) })).not.toBeNull();
  });
});
