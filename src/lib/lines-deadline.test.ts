import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { LINES_BEFORE_BACKUP_MS, withinDeadline } from "@/lib/lines-deadline";

/**
 * **زرار «نسخة احتياطية» ما يقعدش مستني تنزيل ما بيخلصش** (٢٦ ديسمبر ٢٠٢٦).
 *
 * مينا واقف على الشاشة: بيدوس نسخة احتياطية → التنزيل يبدأ → السيرفر ميت → كل صفحة تفشل وتعيد →
 * مفيش ملف. والزرار اللي جانبه («إيقاف») كان بيحط علامة إيقاف ومسار تنزيل واحد بس هو اللي بيقراها.
 *
 * التست بيقيس الحاجتين اللي بيتوقف عليهم ده: السقف الزمني نفسه (بمؤقت حقيقي، مش ساعة وهمية)، وإن
 * مسار النسخة بيمرّر علامة الإيقاف لنفس الدالة. سطر الشاشة الكامل محتاج راوتر وجلسة، فبيتأكد من
 * المصدر — والمصدر هو اللي بيتغير لو حد رجّع العيب.
 */
const BACKUP = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/backup.tsx"), "utf8");

describe("التنزيل قبل النسخة: سقف زمني وزرار إيقاف واحد", () => {
  it("تنزيل ما بيرجعش أبدًا: السقف بيرجع في ٥ ثواني والملف بيكمّل", async () => {
    const onExpire = vi.fn();
    // سيرفر ميت: الوعد ده ما بيتحلّش ولا بيترفض.
    const hanging = new Promise<never>(() => {});
    const started = Date.now();
    const finished = await withinDeadline(hanging, LINES_BEFORE_BACKUP_MS, onExpire);
    const ms = Date.now() - started;

    expect(LINES_BEFORE_BACKUP_MS).toBe(5000);
    expect(finished).toBe(false);
    expect(onExpire).toHaveBeenCalledTimes(1);
    // مش ٢٠ ثانية مهلة الصفحة، ولا ٦٠: خمسة، وبعدها الملف بيطلع.
    expect(ms).toBeGreaterThanOrEqual(4800);
    expect(ms).toBeLessThan(6000);
  }, 12_000);

  it("تنزيل خلص بسرعة: السقف ما بيستناش ولا بيعمل حاجة", async () => {
    const onExpire = vi.fn();
    const started = Date.now();
    const finished = await withinDeadline(Promise.resolve("ok"), LINES_BEFORE_BACKUP_MS, onExpire);

    expect(finished).toBe(true);
    expect(onExpire).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("تنزيل رفض: السقف بيرجع فورًا مش بيعلّق", async () => {
    const onExpire = vi.fn();
    const started = Date.now();
    const finished = await withinDeadline(Promise.reject(new Error("السيرفر ميت")), LINES_BEFORE_BACKUP_MS, onExpire);

    expect(finished).toBe(false);
    expect(onExpire).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("زرار «إيقاف» بيوصل للتنزيل اللي بدأ من زرار النسخة", () => {
    const start = BACKUP.indexOf("const work = syncInvoiceLines(");
    expect(start).toBeGreaterThan(-1);
    const call = BACKUP.slice(start, BACKUP.indexOf("timedOut = !(", start));
    expect(call).toContain("shouldStop: () => stopLines.current");
  });

  it("مسار النسخة ما بيرجعش بلا ملف لما البنود ناقصة", () => {
    const start = BACKUP.indexOf("const buildForScope");
    expect(start).toBeGreaterThan(-1);
    const scope = BACKUP.slice(start, BACKUP.indexOf("const makeAndShare", start));
    expect(scope).not.toContain("throw new Error");
    expect(scope).toContain("deviceBackupFile");
  });
});
