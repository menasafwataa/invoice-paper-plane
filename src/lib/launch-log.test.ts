import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LAUNCH_LOG_KEY, LAUNCH_LOG_MAX, clearLaunchLog, draftOpenNow, logLaunch, readLaunchLog, resetLaunchLogForTests } from "./launch-log";

/**
 * **سجل إعادة التشغيل** (٢٠ ديسمبر ٢٠٢٦): سجل الأخطاء طلع فاضي، فالخروج مش استثناء — أندرويد بيقتل
 * الـWebView. السجل ده بيسجّل الشاشة والمسودة في كل مرة البرنامج بيتخبّى أو يبدأ، عشان لما يرجع
 * نعرف كان فين.
 */
describe("سجل إعادة التشغيل", () => {
  beforeEach(() => {
    localStorage.clear();
    resetLaunchLogForTests();
  });

  it("بيسجل الشاشة والوقت ونوع الحدث", () => {
    logLaunch("start", "/new-invoice?type=sale");
    const rows = readLaunchLog();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe("start");
    expect(rows[0]!.screen).toBe("/new-invoice?type=sale");
    expect(rows[0]!.at).toBeGreaterThan(0);
  });

  it("بيعرف إن فيه مسودة مفتوحة", () => {
    expect(draftOpenNow()).toBe(false);
    localStorage.setItem("invoice-draft-v1:abc", JSON.stringify({ version: 1 }));
    expect(draftOpenNow()).toBe(true);
    logLaunch("hidden", "/new-invoice");
    expect(readLaunchLog()[0]!.draft).toBe(true);
  });

  it("بيسجل فتحة الكيبورد", () => {
    logLaunch("keyboard", "/new-invoice");
    expect(readLaunchLog()[0]!.kind).toBe("keyboard");
  });

  it(`بيسيب آخر ${LAUNCH_LOG_MAX} سطر بس`, () => {
    for (let i = 0; i < LAUNCH_LOG_MAX + 3; i += 1) logLaunch("start", `/s${i}`);
    const rows = readLaunchLog();
    expect(rows).toHaveLength(LAUNCH_LOG_MAX);
    expect(rows[rows.length - 1]!.screen).toBe(`/s${LAUNCH_LOG_MAX + 2}`);
  });

  it("تخزين بايظ ما بيوقعش", () => {
    localStorage.setItem(LAUNCH_LOG_KEY, "مش جيسون");
    expect(readLaunchLog()).toEqual([]);
    expect(logLaunch("start", "/")).not.toBeNull();
  });

  it("المسح بيشيل كل حاجة", () => {
    logLaunch("start", "/");
    clearLaunchLog();
    expect(readLaunchLog()).toEqual([]);
  });
});

/**
 * **AndroidManifest**: إعادة إنشاء الـActivity = إعادة تحميل الويب فيو، والبرنامج يبان كأنه قفل.
 * الحارس بيتأكد إن كل مفاتيح `configChanges` اللي بتمنع الإعادة موجودة، وإن الكيبورد مضبوط.
 */
describe("إعدادات أندرويد اللي بتمنع إعادة الإنشاء", () => {
  const MANIFEST = readFileSync(resolve(process.cwd(), "android/app/src/main/AndroidManifest.xml"), "utf8");

  it("كل مفاتيح configChanges موجودة", () => {
    for (const key of [
      "orientation",
      "keyboardHidden",
      "keyboard",
      "screenSize",
      "screenLayout",
      "smallestScreenSize",
      "uiMode",
      "density",
      "fontScale",
    ]) {
      expect(MANIFEST).toContain(key);
    }
  });

  it("الكيبورد بيعمل resize مش إعادة رسم", () => {
    expect(MANIFEST).toContain('android:windowSoftInputMode="adjustResize"');
  });

  it("singleTask — مفيش Activity جديدة لكل فتحة", () => {
    expect(MANIFEST).toContain('android:launchMode="singleTask"');
  });
});

describe("حجم قاعدة الجهاز في سجل التشغيل", () => {
  it("بيسجل حجم ملف القاعدة مع السطر", async () => {
    const { noteDbBytes, localDbBytes } = await import("./local-db");
    noteDbBytes(9_227_000);
    expect(localDbBytes()).toBe(9_227_000);
    const entry = logLaunch("start");
    expect(entry?.dbMB).toBe(8.8);
  });
});
