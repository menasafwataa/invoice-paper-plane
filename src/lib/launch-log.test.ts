import { beforeEach, describe, expect, it } from "vitest";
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
