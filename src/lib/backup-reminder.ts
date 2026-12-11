/**
 * تذكير النسخة الاحتياطية: مرة كل أسبوع، وفي إيده زرار واحد ياخد نسخة.
 *
 * ده اللي بيغطي الحالة اللي التبنّي مش بيغطيها: بيانات الموقع نفسها اتمسحت، أو الموبايل ضاع.
 * مفيش حساب، مفيش سيرفر — ملف على جهازه هو الطريق الوحيد لشغل رجع تاني.
 *
 * القاعدة: بيظهر لو عنده شغل، وعدّى أسبوع على آخر نسخة خدها (أو ماخدش ولا واحدة)، وماقالش
 * «بعدين» النهاردة. ومابيمنعش أي شغل.
 */
export const BACKUP_EVERY_DAYS = 7;
/** بعد «بعدين» مايرجعش قبل يوم كامل: تنبيه بيجيله تاني بعد ساعة هو تنبيه بيضايق. */
export const BACKUP_SNOOZE_HOURS = 24;

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const lastKey = (userId: string) => `backup-last-at:${userId}`;
const snoozeKey = (userId: string) => `backup-snoozed-at:${userId}`;

function readNumber(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // A device that cannot remember asks again next open; that is the safe way to fail.
  }
}

export function readLastBackup(userId: string): number | null {
  return readNumber(lastKey(userId));
}

/** A copy was actually taken: the clock starts from the real thing, not from install. */
export function noteBackupTaken(userId: string, now = Date.now()): void {
  writeNumber(lastKey(userId), now);
  try {
    localStorage.removeItem(snoozeKey(userId));
  } catch {
    /* ignore */
  }
}

export function snoozeBackupReminder(userId: string, now = Date.now()): void {
  writeNumber(snoozeKey(userId), now);
}

export function shouldRemindAboutBackup(input: {
  userId: string;
  now: number;
  hasDocuments: boolean;
  /** A copy on this device or on the account, taken outside the reminder (the backup screen). */
  lastBackupAt?: number | null;
}): boolean {
  if (!input.hasDocuments) return false;
  const taken = input.lastBackupAt ?? readLastBackup(input.userId);
  if (taken !== null && input.now - taken < BACKUP_EVERY_DAYS * DAY) return false;
  const snoozed = readNumber(snoozeKey(input.userId));
  if (snoozed !== null && input.now - snoozed < BACKUP_SNOOZE_HOURS * HOUR) return false;
  return true;
}
