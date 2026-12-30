import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const NATIVE = read("android-apk/native/NativePrintPlugin.java");
const NATIVE_APP = read("android/app/src/main/java/com/almandoub/app/NativePrintPlugin.java");
const BRIDGE = read("src/lib/native-bridge.ts");
const DRIVE = read("src/lib/drive.ts");
const PAGE = read("src/routes/_authenticated/backup.tsx");
const AUTO = read("src/lib/auto-backup.ts");

/**
 * قرار مينا (٣٠ ديسمبر ٢٠٢٦): «نسخة احتياطية تلقائية يومية على جوجل درايف + استرجاع بقائمة النسخ
 * من درايف».
 *
 * الرفع كان موجود من قبل؛ اللي ما كانش موجود هو **طريق الرجوع**: مفيش سرد ومفيش تنزيل، فالنسخة على
 * درايف كانت أمانة بلا استرجاع. الحارس ده بيثبّت الطريق كامل: الـplugin بيسرد وبينزّل، والجسر بيعرف
 * الطريقتين، والاسترجاع بيمشي على نفس فحص وتأكيد نسخة الجهاز — مش طريق جديد بيستبدل على طول.
 */
describe("درايف: استرجاع بقائمة النسخ", () => {
  it("الـplugin بيسرد النسخ وبينزّل واحدة", () => {
    for (const source of [NATIVE, NATIVE_APP]) {
      expect(source).toContain("public void driveList(final PluginCall call)");
      expect(source).toContain("public void driveDownload(final PluginCall call)");
      expect(source).toContain("private String findFolder(String token)");
    }
  });

  it("السرد من الأحدث للأقدم، وبيسرد نسخ البرنامج بس", () => {
    expect(NATIVE).toContain("orderBy=createdTime desc");
    expect(NATIVE).toContain('if (!name.startsWith("sales-backup-")) continue;');
  });

  it("السرد ما بيعملش فولدر ولا بيكتب حاجة", () => {
    const list = NATIVE.slice(NATIVE.indexOf("public void driveList("), NATIVE.indexOf("public void driveDownload("));
    expect(list).toContain("findFolder(token)");
    expect(list).not.toContain("ensureFolder(");
    expect(list).not.toContain('"POST"');
    expect(list).not.toContain('"DELETE"');
  });

  it("التنزيل بيرفض ملف مش في فولدر البرنامج", () => {
    expect(NATIVE).toContain('call.reject("not in the app folder", "NOT_OURS");');
    const download = NATIVE.slice(NATIVE.indexOf("public void driveDownload("), NATIVE.indexOf("private static byte[] readBytes("));
    expect(download).toContain("folderId.equals(parents.optString(i))");
    expect(download).toContain("?alt=media");
  });

  it("الجسر بيعرف الطريقتين", () => {
    expect(BRIDGE).toContain('| "driveList"');
    expect(BRIDGE).toContain('| "driveDownload"');
    expect(DRIVE).toContain("export async function listDriveBackups");
    expect(DRIVE).toContain("export async function downloadDriveBackup");
  });

  it("الملف الراجع بيتقري بنفس قارئ النسخة (gzip أو JSON)", () => {
    // نفس المسار اللي نسخة الجهاز بتقرا بيه: مفيش قارئ تاني للدرايف.
    expect(PAGE).toContain("downloadDriveBackup(c.id, c.name).then(readBackupFile)");
  });

  it("الاسترجاع بيمشي على الفحص والتأكيد، مش استبدال على طول", () => {
    expect(PAGE).toContain("startRestore(`drive:${c.id}`");
    // `startRestore` هو اللي بيفحص (`inspectBackup`) وبيفتح نافذة التأكيد (`setConfirm`).
    const start = PAGE.slice(PAGE.indexOf("const startRestore = async"), PAGE.indexOf("const restoreOnPhone"));
    expect(start).toContain("inspectBackup(parsed)");
    expect(start).toContain("setConfirm({");
    // ومفيش أي كتابة على الجهاز قبل موافقة المستخدم من مسار درايف.
    expect(PAGE).not.toMatch(/downloadDriveBackup\([^)]*\)\s*\.then\(\s*restoreToDevice/);
  });

  it("النسخة التلقائية اليومية على درايف لسه شغالة", () => {
    expect(AUTO).toContain("await uploadToDrive(file);");
    expect(AUTO).toContain("shouldUploadToDrive");
  });
});
