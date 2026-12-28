import { DEVICE_COPIES } from "./backup";

export interface RestoreProgress {
  at: number;
  label: string;
  done: string[];
  remaining: string[];
  total: number;
}

const KEY = (userId: string) => `restore-progress-v1:${userId}`;

export function restoreTables(): string[] {
  return [...Object.keys(DEVICE_COPIES), "invoice_items", "app_settings", "branches"];
}

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readRestoreProgress(userId: string): RestoreProgress | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RestoreProgress;
    if (!parsed || !Array.isArray(parsed.remaining) || !Array.isArray(parsed.done)) return null;
    if (parsed.remaining.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeRestoreProgress(userId: string, progress: RestoreProgress): void {
  if (!userId) return;
  try {
    store()?.setItem(KEY(userId), JSON.stringify(progress));
  } catch {
    /* الحالة مساعدة، مش شرط للاسترجاع */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function clearRestoreProgress(userId: string): void {
  if (!userId) return;
  try {
    store()?.removeItem(KEY(userId));
  } catch {
    /* noop */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function restoreProgressText(p: RestoreProgress): string {
  return `اتعمل ${p.done.length} من ${p.total}`;
}

/**
 * **نتيجة آخر استرجاع محفوظة** (٢٨ ديسمبر ٢٠٢٦، البوابة: «الشاشة ما بتتغيرش ٧٨ ثانية، ومفيش سجل
 * إن الاسترجاع خلص»). الحالة اللي بتتبعت للشاشة بتضيع مع التوست، والحالة اللي في
 * `restore-progress-v1` بتتشال أول ما يخلص — فمفيش حاجة على الجهاز تقول إن الاسترجاع جرى ولا
 * إيه اللي نزل. السجل ده بيفضل بعد الخلاص، وبيتقري في شاشة النسخة الاحتياطية وفي أي قياس.
 */
export interface RestoreResult {
  at: number;
  /** كام مللي ثانية من أول الكتابة لآخر قراءة راجعة. */
  ms: number;
  verified: boolean;
  complete: boolean;
  totalRows: number;
  tables: number;
  documents: number;
  /** جداول الملف اللي ما نزلتش، بعدد صفوفها. */
  notLanded: Array<{ table: string; rows: number }>;
  failed: Array<{ table: string; rows: number }>;
  missing: string[];
  diffs: string[];
}

const RESULT_KEY = (userId: string) => `restore-result-v1:${userId}`;

export function writeRestoreResult(userId: string, result: RestoreResult): void {
  if (!userId) return;
  try {
    store()?.setItem(RESULT_KEY(userId), JSON.stringify(result));
  } catch {
    /* السجل مساعد، مش شرط للاسترجاع */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function readRestoreResult(userId: string): RestoreResult | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(RESULT_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RestoreResult;
    if (!parsed || typeof parsed.at !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** سطر واحد يقول الحكم بالعدد: متطابق، أو ناقص بالاسم. */
export function restoreResultText(r: RestoreResult): string {
  const gaps = [...r.notLanded, ...r.failed];
  if (r.verified) return `آخر استرجاع: ${r.totalRows} سجل في ${r.tables} جدول — مطابق للملف`;
  if (gaps.length)
    return `آخر استرجاع: ${r.totalRows} سجل — ما نزلش: ${gaps.map((g) => `${g.table}: ${g.rows}`).join("، ")}`;
  if (r.diffs.length) return `آخر استرجاع: ${r.totalRows} سجل — فروق: ${r.diffs.slice(0, 3).join("، ")}`;
  return `آخر استرجاع: ${r.totalRows} سجل في ${r.tables} جدول`;
}

/**
 * **علامة «الاسترجاع بدأ»** (٢٨ ديسمبر ٢٠٢٦، البوابة: تدوس «استرجاع» وما يتكتبش أي حاجة ٥٠ ثانية،
 * ومش باين إن الدوسة وصلت). العلامة دي بتتكتب **أول سطر** في أي مسار استرجاع، وبتتشال لما النتيجة
 * تتكتب — فدوسة ما عملتش حاجة بتبان مختلفة عن دوسة شغالة.
 */
export interface RestoreStarted {
  at: number;
  path: "device" | "server";
}

const STARTED_KEY = (userId: string) => `restore-started-v1:${userId}`;

export function markRestoreStarted(userId: string, path: RestoreStarted["path"]): void {
  if (!userId) return;
  try {
    store()?.setItem(STARTED_KEY(userId), JSON.stringify({ at: Date.now(), path }));
  } catch {
    /* العلامة مساعدة */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}

export function readRestoreStarted(userId: string): RestoreStarted | null {
  if (!userId) return null;
  try {
    const raw = store()?.getItem(STARTED_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RestoreStarted;
    return parsed && typeof parsed.at === "number" ? parsed : null;
  } catch {
    return null;
  }
}

export function clearRestoreStarted(userId: string): void {
  if (!userId) return;
  try {
    store()?.removeItem(STARTED_KEY(userId));
  } catch {
    /* noop */
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("restore-progress-change"));
}
