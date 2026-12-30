import { withDeadline } from "@/lib/offline-errors";
import { recordDiag } from "@/lib/diagnostics";
import { useEffect } from "react";
import { useWarmState } from "@/lib/warmup";
import { draftOpenNow } from "@/lib/launch-log";
import { backupFile, deviceBackupFile, saveLocalBackup } from "./backup";
import { driveStatus, uploadToDrive } from "./drive";
import { logBoundaryError } from "./boundary-log";
import { isPaid } from "./license";
import { isLocalOnly } from "./local-only";

/**
 * النسخة الاحتياطية التلقائية على الموبايل.
 *
 * كانت بتشتغل جوه شاشة النسخ الاحتياطي بس: «مرة كل يوم لما تفتح الشاشة». وده مش نسخة — مينا ممكن
 * يقعد أسبوعين ما يفتحش الشاشة دي. والبرنامج رايح يبقى محلي بالكامل، فالنسخة على الموبايل هي كل
 * الأمان اللي عنده: لازم تتعمل لوحدها أول ما البرنامج يفتح، مرة كل يوم، من غير أي نداء شبكة.
 *
 * الملف بيتحفظ في نفس مخزن الشاشة (IndexedDB) وبيتقص على آخر عشر نسخ (`KEEP_LOCAL`، قرار مينا ٦ ديسمبر:
 * آخر ١٠ نسخ يومية)، ووقت آخر نسخة بيتسجل على الجهاز عشان اليوم اللي بعده ما يعملهاش تاني.
 */
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

const enabledKey = (userId: string) => `auto-backup:${userId}`;
const lastKey = (userId: string) => `auto-backup-last:${userId}`;
const driveKey = (userId: string) => `last-drive-backup:${userId}`;

/**
 * مفعّلة بشكل افتراضي.
 *
 * «مفيش نسخة» مش حالة مبدئية مقبولة في برنامج كل بياناته على الموبايل؛ اللي يقفلها لازم يقفلها
 * بنفسه من الشاشة.
 */
export function autoBackupEnabled(userId: string): boolean {
  try {
    return localStorage.getItem(enabledKey(userId)) !== "0";
  } catch {
    return true;
  }
}

export function setAutoBackupEnabled(userId: string, on: boolean): void {
  try {
    localStorage.setItem(enabledKey(userId), on ? "1" : "0");
  } catch {
    /* جهاز من غير تخزين: النسخة نفسها مش هتشتغل، مفيش فايدة من العلامة */
  }
}

export function lastAutoBackupAt(userId: string): number | null {
  try {
    const raw = localStorage.getItem(lastKey(userId));
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** القرار لوحده، بلا آثار جانبية، عشان يتختبر من غير تشغيل نسخة حقيقية. */
export function shouldRunAutoBackup(input: {
  enabled: boolean;
  paid: boolean;
  lastAt: number | null;
  now: number;
  running: boolean;
}): boolean {
  if (!input.enabled || !input.paid || input.running) return false;
  if (input.lastAt === null) return true;
  return input.now - input.lastAt >= AUTO_BACKUP_INTERVAL_MS;
}

/** وقت آخر نسخة اترفعت على درايف مينا، أو null لو ما اترفعتش. */
export function lastDriveUploadAt(userId: string): number | null {
  try {
    const raw = localStorage.getItem(driveKey(userId));
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * النسخة اللي على نفس الموبايل مش حماية من ضياع الموبايل. لما درايف متصل، النسخة اليومية بتطلع
 * بره الجهاز كمان — بنفس القرار، ومستقلة عن نسخة الجهاز.
 *
 * **النسخة على درايف مش ميزة مدفوعة** (٢٩ ديسمبر ٢٠٢٦): كانت مشروطة بـ`paid`، ومينا مش مدفوع،
 * فبياناته على تليفونه بس. دي تأمين زي نسخة الجهاز بالحرف — الشرط الوحيد إن درايف متصل.
 */
export function shouldUploadToDrive(input: {
  connected: boolean;
  lastAt: number | null;
  now: number;
  running: boolean;
}): boolean {
  if (!input.connected || input.running) return false;
  if (input.lastAt === null) return true;
  return input.now - input.lastAt >= AUTO_BACKUP_INTERVAL_MS;
}

/**
 * **سبب فشل آخر رفع على درايف** (٢٩ ديسمبر ٢٠٢٦). الرفع كان بيرجع `"failed"` في سكوت، فالشاشة
 * تقول «متصل» ومفيش ملف على درايف ومحدش يعرف ليه. السبب بيتسجل هنا ويتعرض في شاشة النسخة.
 */
const driveErrorKey = (userId: string) => `drive-last-error:${userId}`;

export function lastDriveError(userId: string): string | null {
  try {
    return localStorage.getItem(driveErrorKey(userId));
  } catch {
    return null;
  }
}

function noteDriveError(userId: string, reason: string): void {
  try {
    localStorage.setItem(driveErrorKey(userId), reason.slice(0, 200));
  } catch {
    /* التخزين رفض: الفشل نفسه اتسجل في سجل الأخطاء */
  }
  logBoundaryError(new Error(`drive upload: ${reason}`), "drive-upload");
}

export type AutoBackupReason = "off" | "unpaid" | "recent" | "running" | "saved" | "incomplete" | "failed";

export interface AutoBackupResult {
  ran: boolean;
  reason: AutoBackupReason;
  complete?: boolean;
  bytes?: number;
  /** النسخة اللي بره الجهاز: درايف. */
  drive?: { uploaded: boolean; reason: "off" | "recent" | "incomplete" | "failed" | "uploaded" };
}

let running = false;

/**
 * **تسجيل مؤقّت: ليه النسخة التلقائية ما اتحفظتش** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد).
 *
 * الشاشة كانت بتقول «آخر نسخة تلقائية ٢٨/١٢» والتحذير الأحمر شغّال، والكود بيرجع `incomplete`
 * في سكوت. السطر هنا بيسمّي السبب والجداول الناقصة بالاسم، وما بيغيّرش أي سلوك. مرة واحدة لكل
 * حالة في الجلسة عشان ما يغرقش الكونسول.
 */
const notedAuto = new Set<string>();
function noteAuto(tag: string, extra: Record<string, unknown> = {}): void {
  try {
    const key = `${tag}:${JSON.stringify(extra).slice(0, 200)}`;
    if (notedAuto.has(key)) return;
    notedAuto.add(key);
    console.log(`[auto-backup] ${tag} ${JSON.stringify(extra)}`);
    recordDiag(`auto-backup:${tag}`, extra);
  } catch {
    /* التسجيل ما يكسرش حاجة */
  }
}

/** بتعمل نسخة واحدة على الجهاز لو الدور عليها. مفيش أي نداء شبكة في أي مسار هنا. */
export async function runAutoBackup(userId: string, opts: { now?: number } = {}): Promise<AutoBackupResult> {
  const now = opts.now ?? Date.now();
  const enabled = autoBackupEnabled(userId);
  /**
   * **النسخة الاحتياطية مش ميزة مدفوعة — دي تأمين** (٢٣ ديسمبر ٢٠٢٦، مني): البرنامج محلي بالكامل
   * والنسخة الوحيدة هي التأمين. ربطها بالترخيص معناه صفر نسخ لحد ما يدفع. في الوضع المحلي بتشتغل
   * من غير ترخيص، و`license.ts` ما اتلمسش.
   */
  const paid = isPaid() || isLocalOnly();
  const lastAt = lastAutoBackupAt(userId);
  if (!shouldRunAutoBackup({ enabled, paid, lastAt: lastAutoBackupAt(userId), now, running })) {
    const skip = !enabled ? "off" : !paid ? "unpaid" : running ? "running" : "recent";
    noteAuto("skip", { reason: skip, lastAt, ageHours: lastAt === null ? null : Math.round(((now - lastAt) / 3_600_000) * 10) / 10 });
    return { ran: false, reason: skip };
  }
  running = true;
  try {
    const built = await deviceBackupFile();
    noteAuto("built", {
      complete: built.complete,
      missing: built.missing,
      skipped: built.skipped,
      pendingUnread: built.pendingUnread,
      bytes: built.file.size,
      name: built.file.name,
    });
    // **النسخة الناقصة ما تاخدش مكان كاملة**: `saveLocalBackup` بيسيب آخر نسختين بس، فالنسخة
    // التلقائية كانت بتكتب ملف ناقص (جداول مش منزّلة) فوق آخر نسخة كاملة — بعد يومين على موبايل
    // من غير ما حد يلمس حاجة، **آخر نسخة كاملة تختفي**. الشاشة اليدوية بتحفظ لو `complete` بس،
    // والتلقائية بقت زيها (١٨ ديسمبر ٢٠٢٦).
    if (built.complete) await saveLocalBackup(built.file);
    /**
     * **محاولة ناقصة ما تقفلش اليوم.** كان الوقت بيتسجل في الحالتين، فجهاز فيه جدول مش منزّل
     * (زي `wanted_items` اللي مرايته عمرها ما بتتكتب) كان «بينجح» كل يوم من غير ما يحفظ ملف،
     * ويقفل ٢٤ ساعة على محاولة فاشلة — مستخدم مدفوع، ٣٦٥ يوم، صفر نسخ تلقائية وصفر تحذير
     * (١٨ ديسمبر ٢٠٢٦). الناقصة ترجع `incomplete` وتسيب اليوم مفتوح، فالمحاولة الجاية بعد
     * ما الجدول ينزل تلاقي يومها لسه محتاج نسخة.
     */
    if (!built.complete) {
      noteAuto("incomplete", { missing: built.missing, skipped: built.skipped, pendingUnread: built.pendingUnread, bytes: built.file.size });
      return { ran: true, reason: "incomplete", complete: false, bytes: built.file.size, drive: await uploadDaily(userId, built, now) };
    }
    try {
      localStorage.setItem(lastKey(userId), String(now));
    } catch {
      /* لو الوقت ما اتسجلش، النسخة الجاية هتعمل نسخة زيادة — مش خسارة */
    }
    noteAuto("saved", { bytes: built.file.size, at: now, name: built.file.name });
    const drive = await uploadDaily(userId, built, now);
    return { ran: true, reason: "saved", complete: built.complete, bytes: built.file.size, drive };
  } catch (e) {
    noteAuto("failed", { error: String((e as Error)?.message ?? e) });
    return { ran: false, reason: "failed" };
  } finally {
    running = false;
  }
}

/**
 * نسخة بره الجهاز: بترفع ملف كامل بس.
 *
 * نسخة ناقصة على درايف أخطر من مفيش نسخة: واحد بيحسب نفسه متأمّن وهو مش متأمّن. لو ملف الجهاز
 * ناقص وفيه نت، بناخد نسخة السيرفر الكاملة للرفع؛ ولو مفيش نت، الرفع بيستنى بكرة.
 */
async function uploadDaily(
  userId: string,
  built: { file: File; complete: boolean },
  now: number,
): Promise<{ uploaded: boolean; reason: "off" | "recent" | "incomplete" | "failed" | "uploaded" }> {
  /**
   * **مهلة على `driveStatus`** (٣٠ ديسمبر ٢٠٢٦، مينا: زرار النسخة الاحتياطي ميت). السيرفر ميت من
   * ٢٦ ديسمبر، والنداء من غير مهلة بيفضل معلّق، والنسخة التلقائية بتحبس `busy` طول الجلسة.
   */
  const status = (await withDeadline(driveStatus(), 8_000).catch(() => null)) ?? { connected: false, email: "" };
  if (!status.connected) {
    // مش متصل: بيتقال في الشاشة (زرار «اربط درايف»)، ومسجل هنا كمان عشان يبان السبب.
    noteDriveError(userId, "drive is not connected");
    return { uploaded: false, reason: "off" };
  }
  if (!shouldUploadToDrive({ connected: true, lastAt: lastDriveUploadAt(userId), now, running: false })) {
    return { uploaded: false, reason: "recent" };
  }
  let file: File | null = built.complete ? built.file : null;
  if (!file) {
    try {
      const full = await backupFile();
      file = full.complete ? full.file : null;
    } catch {
      file = null;
    }
  }
  if (!file) return { uploaded: false, reason: "incomplete" };
  try {
    await uploadToDrive(file);
    try {
      localStorage.setItem(driveKey(userId), String(now));
      localStorage.removeItem(driveErrorKey(userId));
    } catch {
      /* أسوأ حاجة نسخة زيادة */
    }
    return { uploaded: true, reason: "uploaded" };
  } catch (e) {
    // **ممنوع الفشل الصامت**: السبب بيتسجل ويتعرض، مش `catch { return "failed" }` وخلاص.
    noteDriveError(userId, String((e as { message?: string } | null)?.message ?? e ?? "upload failed"));
    return { uploaded: false, reason: "failed" };
  }
}

/**
 * خطاف التشغيل: بيتنادى مرة عند فتح البرنامج بعد ما المستخدم يبقى معروف.
 *
 * مش بيستنى أي كويري ولا شبكة: بيبني الملف من مرايا الجهاز. ولو المستخدم لسه ما دخلش، ما بيعملش حاجة.
 */
export function useAutoBackup(userId: string | null | undefined): void {
  const warm = useWarmState();
  useEffect(() => {
    if (!userId) return;
    /**
     * **مش على مسار الفتح** (٢٠ ديسمبر ٢٠٢٦): `runAutoBackup` بيبني نسخة الجهاز كلها — بيقرا
     * ~٢٥ جدول من IndexedDB واحد ورا التاني وبعدين `gzip(JSON.stringify(...))` — على الخيط الرئيسي،
     * على الفريم اللي البرنامج بيحاول يرسم فيه. ولما البناء ما يكملش بيرجع من غير ما يختم، فيتعاد
     * في كل فتحة. بقى بيتأخر لما الشاشة تكون خلصت.
     */
    // الدورة شغّالة؟ نستنى سكونها. بناء النسخة (٢٥ جدول + gzip) على الخيط الرئيسي وسط التنزيل
    // هو نفس التعليق اللي بنشيله (٢٠ ديسمبر ٢٠٢٦).
    if (warm.running) return;
    /**
     * **مش وهي بيكتب فاتورة** (٢٢ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من نفسه ويقفل»). بناء النسخة
     * بيمر على كل جداول الجهاز؛ لو فيه مسودة فاتورة مفتوحة بنستنى ٥ دقايق ونسأل تاني، بدل ما
     * نحطّ الحمل في نفس اللحظة اللي بيكتب فيها.
     */
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        if (cancelled) return;
        if (draftOpenNow()) {
          schedule(AUTO_BACKUP_RETRY_MS);
          return;
        }
        void runAutoBackup(userId);
      }, delay);
    };
    schedule(AUTO_BACKUP_DELAY_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [userId, warm.running]);
}

/** تأخير النسخة التلقائية عن سكون الدورة. */
export const AUTO_BACKUP_DELAY_MS = 60_000;

/** فيه مسودة مفتوحة؟ نستنى ده ونشوف تاني. */
export const AUTO_BACKUP_RETRY_MS = 5 * 60_000;
