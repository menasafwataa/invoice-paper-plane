import { useEffect } from "react";
import { deviceBackupFile, saveLocalBackup } from "./backup";
import { isPaid } from "./license";

/**
 * النسخة الاحتياطية التلقائية على الموبايل.
 *
 * كانت بتشتغل جوه شاشة النسخ الاحتياطي بس: «مرة كل يوم لما تفتح الشاشة». وده مش نسخة — مينا ممكن
 * يقعد أسبوعين ما يفتحش الشاشة دي. والبرنامج رايح يبقى محلي بالكامل، فالنسخة على الموبايل هي كل
 * الأمان اللي عنده: لازم تتعمل لوحدها أول ما البرنامج يفتح، مرة كل يوم، من غير أي نداء شبكة.
 *
 * الملف بيتحفظ في نفس مخزن الشاشة (IndexedDB) وبيتقص على آخر نسختين (`KEEP_LOCAL`)، ووقت آخر نسخة
 * بيتسجل على الجهاز عشان اليوم اللي بعده ما يعملهاش تاني.
 */
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

const enabledKey = (userId: string) => `auto-backup:${userId}`;
const lastKey = (userId: string) => `auto-backup-last:${userId}`;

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

export type AutoBackupReason = "off" | "unpaid" | "recent" | "running" | "saved" | "failed";

export interface AutoBackupResult {
  ran: boolean;
  reason: AutoBackupReason;
  complete?: boolean;
  bytes?: number;
}

let running = false;

/** بتعمل نسخة واحدة على الجهاز لو الدور عليها. مفيش أي نداء شبكة في أي مسار هنا. */
export async function runAutoBackup(userId: string, opts: { now?: number } = {}): Promise<AutoBackupResult> {
  const now = opts.now ?? Date.now();
  const enabled = autoBackupEnabled(userId);
  const paid = isPaid();
  if (!shouldRunAutoBackup({ enabled, paid, lastAt: lastAutoBackupAt(userId), now, running })) {
    return { ran: false, reason: !enabled ? "off" : !paid ? "unpaid" : running ? "running" : "recent" };
  }
  running = true;
  try {
    const built = await deviceBackupFile();
    await saveLocalBackup(built.file);
    try {
      localStorage.setItem(lastKey(userId), String(now));
    } catch {
      /* لو الوقت ما اتسجلش، النسخة الجاية هتعمل نسخة زيادة — مش خسارة */
    }
    return { ran: true, reason: "saved", complete: built.complete, bytes: built.file.size };
  } catch {
    return { ran: false, reason: "failed" };
  } finally {
    running = false;
  }
}

/**
 * خطاف التشغيل: بيتنادى مرة عند فتح البرنامج بعد ما المستخدم يبقى معروف.
 *
 * مش بيستنى أي كويري ولا شبكة: بيبني الملف من مرايا الجهاز. ولو المستخدم لسه ما دخلش، ما بيعملش حاجة.
 */
export function useAutoBackup(userId: string | null | undefined): void {
  useEffect(() => {
    if (!userId) return;
    void runAutoBackup(userId);
  }, [userId]);
}
