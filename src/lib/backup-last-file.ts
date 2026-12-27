/**
 * آخر مرة المستخدم **طلّع ملف نسخة احتياطية** — مش آخر نسخة داخلية.
 *
 * ليه ده مش نفس الحاجة: النسخ اللي تحت «النسخ المتاحة للاسترجاع» بتعيش في IndexedDB، وبتتمسح مع
 * بيانات الموقع. فلو التذكير بيقيس النسخة الداخلية، بيطمن المستخدم على حاجة بتختفي في نفس اللحظة
 * اللي هو محتاجها فيها (نفس عيب الورشة).
 *
 * والتنزيل مش زي المشاركة: «اتشارك» معناها الملف طلع في شيت المشاركة، وممكن المستخدم يقفله وميفضلش
 * عنده حاجة. فالتذكير (كل أسبوع) بيتحسب من **التنزيل** بس، والمشاركة بتخلي السطر يبان لكن ما
 * بتوقفش التذكير لوحدها.
 *
 * بيتخزن في localStorage: بيعيش أطول من الكاش والمرايا، وبيتمسح بس لو المستخدم مسح بيانات الموقع
 * بنفسه — وده بالظبط اللحظة اللي المفروض يكون عارف إنه معندوش نسخة بره.
 */
export type BackupFileKind = "download" | "share";

const key = (userId: string) => `backup-last-file:${userId}`;

/** أسبوع: بعد كده التذكير يرجع لو ما نزّلش. */
export const REMIND_AFTER_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

interface Stored {
  at: number;
  kind: BackupFileKind;
  /** آخر تنزيل بالذات — التذكير بيتحسب منه، والمشاركة ما بتمسحوش. */
  downloadAt: number | null;
}

function read(userId: string | null): Stored | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    const at = Number(parsed?.at);
    if (!Number.isFinite(at) || at <= 0) return null;
    const downloadAt = Number(parsed?.downloadAt);
    return {
      at,
      kind: parsed?.kind === "share" ? "share" : "download",
      downloadAt: Number.isFinite(downloadAt) && downloadAt > 0 ? downloadAt : parsed?.kind === "share" ? null : at,
    };
  } catch {
    // قيمة قديمة أو بايظة: مفيش نسخة معروفة — الفشل الآمن إن الشاشة تقول «لسه ما نزّلتش».
    return null;
  }
}

export function markBackupFileSaved(userId: string | null, kind: BackupFileKind, at: number = Date.now()): void {
  if (!userId) return;
  const prev = read(userId);
  const next: Stored = {
    at,
    kind,
    // التنزيل بيحدّث ساعة التذكير؛ المشاركة بتحتفظ بآخر تنزيل زي ما هو.
    downloadAt: kind === "download" ? at : (prev?.downloadAt ?? null),
  };
  try {
    localStorage.setItem(key(userId), JSON.stringify(next));
  } catch {
    /* جهاز مش قادر يتذكر: الشاشة هتقول «لسه ما نزّلتش» — الفشل الآمن */
  }
}

/** آخر مرة طلّع ملف (تنزيل أو مشاركة). */
export function lastBackupFileAt(userId: string | null): number | null {
  return read(userId)?.at ?? null;
}

/** آخر تنزيل بالذات — ده اللي التذكير بيتحسب منه. */
export function lastBackupDownloadAt(userId: string | null): number | null {
  return read(userId)?.downloadAt ?? null;
}

/** السطر الثابت في شاشة النسخ. */
export function lastBackupFileLine(userId: string | null, format: (ms: number) => string): string {
  const st = read(userId);
  if (!st) return "لسه ما نزّلتش نسخة على ملف";
  return st.kind === "download" ? `آخر نسخة نزّلتها: ${format(st.at)}` : `آخر نسخة طلّعتها: ${format(st.at)}`;
}

/**
 * التذكير الأسبوعي: بيتحسب من آخر **تنزيل**. مشاركة لوحدها ما بتأجّلوش.
 */
export function needsBackupReminder(userId: string | null, now: number = Date.now()): boolean {
  const at = lastBackupDownloadAt(userId);
  if (at === null) return true;
  return now - at >= REMIND_AFTER_DAYS * DAY;
}

/**
 * الحالة اللي الشاشة بتعرضها من التذكير.
 *
 * `none` = مفيش تذكير خالص، `never` = «لسه ما نزّلتش نسخة على ملف»، `due` = «عدّى أسبوع».
 */
export type BackupReminderState = "none" | "never" | "due";

/**
 * **جهاز جديد مابيتقالّوش «عدّى أسبوع»** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: التذكير ظهر على جهاز/بروفايل
 * جديد ومفيش عليه نسخة سابقة).
 *
 * الشرط القديم في الشاشة كان `lastFileLine !== null` — وده **دايمًا صح**، لأن السطر بيرجع جملة
 * («لسه ما نزّلتش…») مش `null`. فالبوابة ما كانتش بتحجب حاجة، والتذكير كان بيطلع على أي جهاز حتى لو
 * عمره دقيقة. القاعدة: التذكير مالوش معنى إلا لو فيه حاجة تتحفظ — ملف طلّعه المستخدم قبل كده، أو نسخة
 * على الجهاز نفسه. من غير الاتنين، الشاشة ما تقولش ولا كلمة.
 */
export function backupReminderState(
  userId: string | null,
  opts: { localCopies: number; now?: number },
): BackupReminderState {
  const hasFileHistory = lastBackupFileAt(userId) !== null;
  const hasLocalCopies = opts.localCopies > 0;
  // جهاز جديد: لا ملف ولا نسخة داخلية — مفيش حاجة نطالبه بيها.
  if (!hasFileHistory && !hasLocalCopies) return "none";
  if (!needsBackupReminder(userId, opts.now ?? Date.now())) return "none";
  // عمره ما نزّل ملف: الجملة على قد حاله.
  return lastBackupDownloadAt(userId) === null ? "never" : "due";
}
