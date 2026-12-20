import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const JAVA = readFileSync(resolve(process.cwd(), "android/app/src/main/java/com/almandoub/app/NativePrintPlugin.java"), "utf8");

/**
 * قرار مينا (٦ ديسمبر): «آخر ١٠ نسخ على درايف، والأقدم بيتمسح».
 *
 * مراجعة قالت إن التنفيذ ناقص (مفيش list ولا delete) — الكود موجود جوه الـplugin، والتنقية
 * `pruneOld` بتشتغل بعد كل رفع. الحارس ده بيثبّت السلوك ده وبيمنع رجوعه.
 */
describe("درايف: آخر ١٠ نسخ", () => {
  it("العدد ١٠ ثابت في الـplugin", () => {
    expect(JAVA).toContain("private static final int DRIVE_KEEP = 10;");
  });

  it("بيسرد من الأحدث للأقدم وبيمسح اللي بعد العاشر", () => {
    expect(JAVA).toContain("orderBy=createdTime desc");
    expect(JAVA).toContain("if (kept <= DRIVE_KEEP) continue;");
    expect(JAVA).toContain('open("https://www.googleapis.com/drive/v3/files/" + f.getString("id"), token, "DELETE")');
  });

  it("بينده بعد الرفع، وفشل التنقية ما بيكسرش النسخة", () => {
    expect(JAVA).toContain("pruneOld(token, folderId);");
    expect(JAVA).toContain("// Tidying up must never fail a backup.");
  });
});
