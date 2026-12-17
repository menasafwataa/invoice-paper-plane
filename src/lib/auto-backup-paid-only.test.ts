import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { AUTO_BACKUP_INTERVAL_MS, shouldRunAutoBackup, shouldUploadToDrive } from "./auto-backup";

/**
 * النسخة التلقائية ميزة مدفوعة بس (قرار مينا، ١٧ ديسمبر ٢٠٢٦، فويس نوت):
 * «في النسخة العادية يترفع على الدرايف عادي أو على الموبايل نسخة احتياطية، ولكن مش تلقائية —
 * هو اللي يعملها بإيده».
 *
 * يعني: التلقائي (جهاز ودرايف) مقفول على المدفوع، واليدوي على الموبايل ودرايف متاح للكل،
 * والنسخ القديمة بتتقرا وتترجع عادي للمجاني.
 */
const now = Date.parse("2026-12-17T10:00:00Z");

describe("النسخة التلقائية على الموبايل: مدفوعة بس", () => {
  it("المجاني: مرفوضة حتى لو مفعّلة وعمرها ما اشتغلت", () => {
    expect(shouldRunAutoBackup({ enabled: true, paid: false, lastAt: null, now, running: false })).toBe(false);
  });

  it("المدفوع: بتشتغل أول مرة وبعدين بفاصل يوم", () => {
    expect(shouldRunAutoBackup({ enabled: true, paid: true, lastAt: null, now, running: false })).toBe(true);
    expect(shouldRunAutoBackup({ enabled: true, paid: true, lastAt: now - 60_000, now, running: false })).toBe(false);
    expect(
      shouldRunAutoBackup({ enabled: true, paid: true, lastAt: now - AUTO_BACKUP_INTERVAL_MS - 60_000, now, running: false }),
    ).toBe(true);
  });

  it("المقفولة من الشاشة ما بتشتغلش حتى لو مدفوع", () => {
    expect(shouldRunAutoBackup({ enabled: false, paid: true, lastAt: null, now, running: false })).toBe(false);
  });
});

describe("الرفع التلقائي على درايف: مدفوع بس", () => {
  it("المجاني: مرفوض حتى لو درايف متصل وعمره ما رفع", () => {
    expect(shouldUploadToDrive({ paid: false, connected: true, lastAt: null, now, running: false })).toBe(false);
  });

  it("المدفوع: بيرفع أول مرة وبعدين بفاصل يوم", () => {
    expect(shouldUploadToDrive({ paid: true, connected: true, lastAt: null, now, running: false })).toBe(true);
    expect(shouldUploadToDrive({ paid: true, connected: true, lastAt: now - 60_000, now, running: false })).toBe(false);
    expect(
      shouldUploadToDrive({ paid: true, connected: true, lastAt: now - AUTO_BACKUP_INTERVAL_MS - 60_000, now, running: false }),
    ).toBe(true);
  });

  it("من غير درايف متصل: مفيش رفع حتى لو مدفوع", () => {
    expect(shouldUploadToDrive({ paid: true, connected: false, lastAt: null, now, running: false })).toBe(false);
  });
});

describe("النسخة اليدوية والاسترجاع: مفتوحين للكل", () => {
  // الدوال دي متعرّفة جوه المكوّن بمسافة بادئة ٢، واللي جواها ٤+؛ فالنهاية أول "\n  const " جديد.
  const bodyOf = (source: string, start: string) => {
    const from = source.indexOf(start);
    expect(from).toBeGreaterThan(-1);
    const to = source.indexOf("\n  const ", from + start.length);
    return source.slice(from, to === -1 ? undefined : to);
  };

  it("زرار «نسخة على درايف الآن» مش محروس بالدفع", async () => {
    const source = await readFile("src/routes/_authenticated/backup.tsx", "utf8");
    const body = bodyOf(source, "const sendToDriveNow = async () => {");
    expect(body).toContain("uploadToDrive(file)");
    expect(body).not.toContain("isPaid");
  });

  it("ربط درايف مش محروس بالدفع", async () => {
    const source = await readFile("src/routes/_authenticated/backup.tsx", "utf8");
    const body = bodyOf(source, "const connectDrive = async () => {");
    expect(body).toContain("driveConnect()");
    expect(body).not.toContain("isPaid");
  });

  it("الاسترجاع من ملف مش محروس بالدفع: النسخ القديمة بتترجع للمجاني", async () => {
    const source = await readFile("src/routes/_authenticated/backup.tsx", "utf8");
    const body = bodyOf(source, "const onPick = async");
    expect(body).not.toContain("isPaid");
  });
});
