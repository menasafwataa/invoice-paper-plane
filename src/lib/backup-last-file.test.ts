import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  REMIND_AFTER_DAYS,
  lastBackupDownloadAt,
  lastBackupFileAt,
  lastBackupFileLine,
  markBackupFileSaved,
  needsBackupReminder,
} from "./backup-last-file";

const U = "u-1";
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => localStorage.clear());

describe("آخر نسخة طلّعها المستخدم", () => {
  it("مفيش حاجة قبل أول مرة، والتذكير واجب", () => {
    expect(lastBackupFileAt(U)).toBeNull();
    expect(lastBackupFileLine(U, () => "x")).toBe("لسه ما نزّلتش نسخة على ملف");
    expect(needsBackupReminder(U, 1000)).toBe(true);
  });

  it("التنزيل بيتكتب «نزّلتها» وبيمسح التذكير", () => {
    markBackupFileSaved(U, "download", 1000);
    expect(lastBackupFileLine(U, (ms) => `وقت-${ms}`)).toBe("آخر نسخة نزّلتها: وقت-1000");
    expect(needsBackupReminder(U, 1000 + 3 * DAY)).toBe(false);
  });

  it("المشاركة بتتكتب «طلّعتها» وبس — ما بتوقفش التذكير", () => {
    markBackupFileSaved(U, "share", 1000);
    expect(lastBackupFileLine(U, (ms) => `وقت-${ms}`)).toBe("آخر نسخة طلّعتها: وقت-1000");
    expect(lastBackupDownloadAt(U)).toBeNull();
    expect(needsBackupReminder(U, 1000 + 1 * DAY)).toBe(true);
  });

  it("مشاركة بعد تنزيل: السطر يقول آخر حركة، والتذكير لسه محسوب من التنزيل", () => {
    markBackupFileSaved(U, "download", 1000);
    markBackupFileSaved(U, "share", 2000);
    expect(lastBackupFileLine(U, (ms) => `وقت-${ms}`)).toBe("آخر نسخة طلّعتها: وقت-2000");
    expect(lastBackupDownloadAt(U)).toBe(1000);
    expect(needsBackupReminder(U, 1000 + (REMIND_AFTER_DAYS - 1) * DAY)).toBe(false);
    expect(needsBackupReminder(U, 1000 + REMIND_AFTER_DAYS * DAY)).toBe(true);
  });

  it("آخر تنزيل هو اللي بيتحفظ، مش أول واحد", () => {
    markBackupFileSaved(U, "download", 1000);
    markBackupFileSaved(U, "download", 5000);
    expect(lastBackupFileAt(U)).toBe(5000);
    expect(lastBackupDownloadAt(U)).toBe(5000);
  });

  it("حساب تاني مابيشوفش نسخة حد تاني", () => {
    markBackupFileSaved("u-2", "download", 1000);
    expect(lastBackupFileAt(U)).toBeNull();
  });

  it("قيمة بايظة في التخزين بتتقري كأنها مفيش، مش كرقم مخترع", () => {
    localStorage.setItem(`backup-last-file:${U}`, "مش رقم");
    expect(lastBackupFileAt(U)).toBeNull();
    expect(needsBackupReminder(U, 1000)).toBe(true);
  });
});

/**
 * حماية الصنف: السطر اللي بيقول «آخر نسخة نزّلتها» ما ينفعش يختفي، والنسخ الداخلية ما ينفعش
 * تتعرض من غير ما تقول إنها بتتمسح مع بيانات الموقع — ده اللي بيطمن المستخدم غلط.
 */
describe("شاشة النسخ بتقول الحقيقة (من الكود)", () => {
  const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/backup.tsx"), "utf8");

  it("كل مسار بيطلّع ملف بيسجل نوعه", () => {
    const marks = SRC.split("markBackupFileSaved(").length - 1;
    expect(marks).toBeGreaterThanOrEqual(2);
    // النوع بيتحدد من نتيجة المشاركة/التنزيل نفسها، مش تخمين.
    expect(SRC).toContain('res === "downloaded" ? "download" : "share"');
  });

  it("السطر الثابت والتذكير الأسبوعي موجودين في الشاشة", () => {
    expect(SRC).toContain("lastBackupFileLine(");
    expect(SRC).toContain("needsBackupReminder(");
  });

  it("صفوف «على الموبايل» بتقول إنها بتتمسح مع بيانات الموقع", () => {
    expect(SRC).toContain("بتتمسح مع بيانات الموقع");
  });
});
