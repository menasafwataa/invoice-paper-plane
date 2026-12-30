import { blobToBase64, isNativeApp, nativeCall, nativeCallJson } from "./native-bridge";

/**
 * Google Drive backup. The Android app signs in once with the Google account that should hold the
 * copies, and then writes each backup into a folder called Almandoub in that Drive. In a browser
 * none of this exists, and the app keeps the file on the device and the share sheet.
 */

export interface DriveStatus {
  connected: boolean;
  email: string;
}

export async function driveStatus(): Promise<DriveStatus> {
  if (!isNativeApp()) return { connected: false, email: "" };
  try {
    return await nativeCallJson<DriveStatus>("driveStatus");
  } catch {
    return { connected: false, email: "" };
  }
}

export async function driveConnect(): Promise<DriveStatus> {
  if (!isNativeApp()) throw new Error("only in the app");
  return nativeCallJson<DriveStatus>("driveConnect");
}

export async function driveDisconnect(): Promise<void> {
  if (!isNativeApp()) return;
  await nativeCall("driveDisconnect", {});
}

export async function uploadToDrive(file: File): Promise<{ id: string; name: string; size: number }> {
  if (!isNativeApp()) throw new Error("only in the app");
  return nativeCallJson("driveUpload", {
    base64: await blobToBase64(file),
    name: file.name,
    mime: "application/gzip",
  });
}

/** نسخة واحدة على درايف زي ما السرد بيرجعها. */
export interface DriveBackup {
  id: string;
  name: string;
  createdTime: string;
  size: number;
}

/** آخر سبب فشل محفوظ على الجهاز من الـplugin (ربط / رفع / سرد / تنزيل). */
export async function nativeDriveError(): Promise<string> {
  if (!isNativeApp()) return "";
  try {
    const res = await nativeCallJson<{ error?: string }>("driveLastError");
    return String(res?.error ?? "");
  } catch {
    return "";
  }
}

/**
 * **سبب فشل ربط درايف بالنص الحقيقي** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتقول «تعذر ربط درايف. جرّب تاني.» وخلاص. أرقام جوجل ليها معنى، والمعنى هو اللي
 * بيقول الإعداد الغلط فين: ١٠ = DEVELOPER_ERROR (package أو SHA-1 مش مطابق)، ١٢٥٠٠ = فشل تسجيل
 * الدخول. من غير الرقم ده التشخيص كله تخمين.
 */
const DRIVE_CODES: Record<string, string> = {
  "4": "SIGN_IN_REQUIRED — محتاج تسجيل دخول",
  "7": "NETWORK_ERROR — مفيش نت",
  "8": "INTERNAL_ERROR — خطأ داخلي من جوجل",
  "10": "DEVELOPER_ERROR — إعداد OAuth مش مطابق (package أو SHA-1)",
  "12500": "SIGN_IN_FAILED — تسجيل الدخول فشل (إعداد أو حساب)",
  "12501": "SIGN_IN_CANCELLED — اتلغى",
  "12502": "SIGN_IN_CURRENTLY_IN_PROGRESS — محاولة شغالة بالفعل",
};

export function driveFailureText(error: unknown): string {
  const e = error as { message?: unknown; code?: unknown } | null;
  const raw = String(e?.message ?? error ?? "").trim();
  const matched = raw.match(/code=(\d+)/) ?? raw.match(/failed:\s*(\d+)/);
  const code = String(matched?.[1] ?? e?.code ?? "");
  const known = DRIVE_CODES[code];
  const text = known ? `${code} · ${known}` : raw || String(e?.code ?? "");
  return text.slice(0, 200);
}

/**
 * النسخ اللي على درايف، من الأحدث للأقدم (٣٠ ديسمبر ٢٠٢٦، مينا: «استرجاع بقائمة النسخ من درايف»).
 *
 * قراءة بس: ما بترفعش حاجة وما بتنشئش فولدر. في البراوزر مفيش درايف، فبترجع ليستة فاضية — والشاشة
 * بتقول إن درايف في التطبيق بس.
 */
export async function listDriveBackups(): Promise<DriveBackup[]> {
  if (!isNativeApp()) return [];
  const res = await nativeCallJson<{ files?: unknown }>("driveList");
  const files = Array.isArray(res?.files) ? (res.files as DriveBackup[]) : [];
  return files
    .filter((f) => !!f && typeof f.id === "string" && f.id.length > 0)
    .map((f) => ({
      id: String(f.id),
      name: String(f.name ?? ""),
      createdTime: String(f.createdTime ?? ""),
      size: Number(f.size ?? 0),
    }))
    .sort((a, b) => (b.createdTime || "").localeCompare(a.createdTime || ""));
}

/**
 * بتنزّل نسخة من درايف كملف، بنفس الشكل اللي `readBackupFile` بيقراه (gzip أو JSON).
 *
 * التنزيل ما بيكتبش أي حاجة في البرنامج: اللي بيسترجعه هو اللي بيمشي على فحص الملف وتأكيد
 * المستخدم في شاشة النسخة.
 */
export async function downloadDriveBackup(id: string, name = "sales-backup.json.gz"): Promise<File> {
  if (!isNativeApp()) throw new Error("only in the app");
  const res = await nativeCallJson<{ base64?: string; name?: string }>("driveDownload", { id, name });
  const base64 = res?.base64 ?? "";
  if (!base64) throw new Error("empty backup file");
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let at = 0; at < bin.length; at++) bytes[at] = bin.charCodeAt(at);
  return new File([bytes], res?.name || name, { type: "application/gzip" });
}
