/**
 * **حالة النسخة الاحتياطية، زي حالة الاسترجاع** (٢٨ ديسمبر ٢٠٢٦، مينا: «سواء رافع نسخة أو تنزيل
 * نسخة عشان نعرف وصل لحد فين»).
 *
 * العدّاد كان `useState` جوه الشاشة: يختفي لما تخرج منها، وما بيسيبش أثر لو الشاشة اتقفلت أو العملية
 * وقفت. الاتنين بقوا في مفاتيح محلية — مقروءة من بره، وبيفضلوا بعد ما الشاشة تتقفل.
 */
export interface BackupProgress {
  at: number;
  /** starting = بدأت ولسه ما كتبتش أول جدول · running = بتمشي · stopped = وقفت قبل الآخر. */
  state: "starting" | "running" | "stopped";
  table: string;
  rows: number;
  done: number;
  total: number;
}

export interface BackupResult {
  at: number;
  ms: number;
  /** إجمالي السجلات في الملف. */
  rows: number;
  tables: number;
  ok: boolean;
  /** آخر جدول كان بيتكتب لما وقفت — بيقول «وقفت على إيه». */
  stoppedOn: string | null;
}

const PROGRESS_KEY = (userId: string) => `backup-progress-v1:${userId}`;
const RESULT_KEY = (userId: string) => `backup-result-v1:${userId}`;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function writeBackupProgress(userId: string, progress: BackupProgress): void {
  if (!userId) return;
  try {
    store()?.setItem(PROGRESS_KEY(userId), JSON.stringify(progress));
  } catch {
    /* الحالة مساعدة، مش شرط للنسخة */
  }
}

export function readBackupProgress(userId: string): BackupProgress | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(PROGRESS_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackupProgress;
    return parsed && typeof parsed.at === "number" ? parsed : null;
  } catch {
    return null;
  }
}

export function clearBackupProgress(userId: string): void {
  if (!userId) return;
  try {
    store()?.removeItem(PROGRESS_KEY(userId));
  } catch {
    /* noop */
  }
}

export function writeBackupResult(userId: string, result: BackupResult): void {
  if (!userId) return;
  try {
    store()?.setItem(RESULT_KEY(userId), JSON.stringify(result));
  } catch {
    /* السجل مساعد */
  }
}

export function readBackupResult(userId: string): BackupResult | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(RESULT_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackupResult;
    return parsed && typeof parsed.at === "number" ? parsed : null;
  } catch {
    return null;
  }
}

/** سطر «آخر نسخة»: بالعدد والحكم، مش «تم» بلا رقم. */
export function backupResultText(r: BackupResult): string {
  if (!r.ok && r.stoppedOn) return `آخر نسخة وقفت على ${r.stoppedOn} — ${r.rows} سجل في ${r.tables} جدول`;
  if (!r.ok) return `آخر نسخة ما كملتش — ${r.rows} سجل في ${r.tables} جدول`;
  return `آخر نسخة: ${r.rows} سجل في ${r.tables} جدول`;
}
