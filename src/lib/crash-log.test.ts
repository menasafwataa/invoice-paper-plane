import { beforeEach, describe, expect, it } from "vitest";
import {
  CRASH_LOG_KEY,
  CRASH_LOG_MAX,
  DEATH_BEAT_KEY,
  clearCrashLog,
  installCrashLog,
  logCrash,
  readCrashLog,
  readDeathBeat,
  resetCrashLogForTests,
  resetDeathWatchForTests,
  startDeathWatch,
} from "./crash-log";

/**
 * **سجل الأخطاء على الجهاز** (٢٠ ديسمبر ٢٠٢٦): البرنامج كان بيقفل بلا أثر، وكل تشخيص كان تخمين.
 * الحارس بيتأكد إن آخر ٢٠ خطأ بيتسجلوا بالشاشة والوقت، وإن السجل ما بيكبرش ولا بيقع على تخزين بايظ.
 */
describe("سجل الأخطاء على الجهاز", () => {
  beforeEach(() => {
    localStorage.clear();
    resetCrashLogForTests();
  });

  it("بيسجل الخطأ بالشاشة والوقت", () => {
    const row = logCrash({ kind: "error", message: "Cannot read properties of undefined", screen: "/new-invoice" });
    expect(row).not.toBeNull();
    const rows = readCrashLog();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.message).toContain("Cannot read properties");
    expect(rows[0]!.screen).toBe("/new-invoice");
    expect(rows[0]!.at).toBeGreaterThan(0);
  });

  it(`بيسيب آخر ${CRASH_LOG_MAX} بس`, () => {
    for (let i = 0; i < CRASH_LOG_MAX + 5; i += 1) logCrash({ kind: "error", message: `خطأ ${i}` });
    const rows = readCrashLog();
    expect(rows).toHaveLength(CRASH_LOG_MAX);
    expect(rows[rows.length - 1]!.message).toBe(`خطأ ${CRASH_LOG_MAX + 4}`);
    expect(rows[0]!.message).toBe("خطأ 5");
  });

  it("بيقص الستاك الطويل بدل ما يملّي التخزين", () => {
    logCrash({ kind: "error", message: "طويل", stack: "x".repeat(5_000) });
    const rows = readCrashLog();
    expect(rows[0]!.stack!.length).toBeLessThan(2_100);
  });

  it("تخزين بايظ ما بيوقعش السجل", () => {
    localStorage.setItem(CRASH_LOG_KEY, "مش جيسون");
    expect(readCrashLog()).toEqual([]);
    expect(logCrash({ kind: "rejection", message: "وعد مرفوض" })).not.toBeNull();
  });

  it("المسح بيشيل كل حاجة", () => {
    logCrash({ kind: "error", message: "خطأ" });
    clearCrashLog();
    expect(readCrashLog()).toEqual([]);
  });

  it("بيسمع خطأ JS والوعد المرفوض من المتصفح نفسه", () => {
    installCrashLog();
    window.dispatchEvent(new ErrorEvent("error", { message: "خطأ من المتصفح" }));
    const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
    rejection.reason = new Error("وعد مرفوض من المتصفح");
    window.dispatchEvent(rejection);
    const rows = readCrashLog();
    expect(rows.some((r) => r.kind === "error" && r.message.includes("خطأ من المتصفح"))).toBe(true);
    expect(rows.some((r) => r.kind === "rejection" && r.message.includes("وعد مرفوض من المتصفح"))).toBe(true);
  });
});

describe("علامة الموت", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDeathWatchForTests();
    resetCrashLogForTests();
  });

  it("نبضة من غير إغلاق نضيف = البرنامج اتقتل، والسطر بيقول الشاشة والرام", () => {
    // ٢٢ ديسمبر ٢٠٢٦: أندرويد قتل العملية ومفيش خطأ JS — النبضة اللي على الجهاز هي الدليل الوحيد.
    localStorage.setItem(DEATH_BEAT_KEY, JSON.stringify({ at: Date.now() - 30_000, screen: "/new-invoice", usedMB: 291.4, peakMB: 368 }));
    startDeathWatch(60_000);
    const rows = readCrashLog();
    expect(rows.length).toBe(1);
    expect(rows[0]!.kind).toBe("killed");
    expect(rows[0]!.screen).toBe("/new-invoice");
    expect(rows[0]!.message).toContain("291.4");
    expect(rows[0]!.message).toContain("368");
    resetDeathWatchForTests();
  });

  it("نبضة متعلّمة «قفل نضيف» مش موت — مفيش سطر", () => {
    localStorage.setItem(DEATH_BEAT_KEY, JSON.stringify({ at: Date.now() - 30_000, screen: "/invoices", usedMB: 150, clean: true }));
    startDeathWatch(60_000);
    expect(readCrashLog().length).toBe(0);
    resetDeathWatchForTests();
  });

  it("النبضة نفسها بتتكتب على الجهاز، وبتشيل الشاشة", () => {
    startDeathWatch(60_000);
    const beat = readDeathBeat();
    expect(beat).not.toBeNull();
    expect(typeof beat!.at).toBe("number");
    resetDeathWatchForTests();
  });
});
