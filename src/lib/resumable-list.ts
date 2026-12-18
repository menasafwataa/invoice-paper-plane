/**
 * تنزيل القوايم الكبيرة على شبكة الموبايل: جزء جزء، بيكمّل من حيث وقف.
 *
 * طلب واحد لجدول فيه 10,695 فاتورة على شبكة ضعيفة بيفشل (مهلة أو انقطاع)، وكل مرة كان بيبدأ من
 * الأول — فالتنزيل عمره ما بيخلص. هنا كل جزء عدد صفوف صغير، بيتحفظ على الجهاز بعد كل كام جزء،
 * والمحاولة الجاية بتكمّل من آخر صف وصل بدل ما تبدأ من الصفر.
 */
export interface ResumeMarker {
  rows: number;
  expected: number | null;
  at: number;
}

const KEY = (userId: string, list: string) => `dl-resume-v1:${userId}:${list}`;

export function readResumeMarker(userId: string, list: string): ResumeMarker | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(KEY(userId, list));
    if (!raw) return null;
    const m = JSON.parse(raw) as ResumeMarker;
    if (!m || typeof m.rows !== "number") return null;
    return m;
  } catch {
    return null;
  }
}

export function writeResumeMarker(userId: string, list: string, marker: ResumeMarker): void {
  if (!userId) return;
  try {
    localStorage.setItem(KEY(userId, list), JSON.stringify(marker));
  } catch {
    /* مش قادر يحفظ التقدّم: التنزيل بيكمل في الجلسة دي بس */
  }
}

export function clearResumeMarker(userId: string, list: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(KEY(userId, list));
  } catch {
    /* مفيش حاجة تتمسح */
  }
}

/**
 * من فين نبدأ: عدد الصفوف اللي محفوظة على الجهاز لو المسودة بتاعتهم بتخص نفس العدّاد، وإلا من الأول.
 * تغيّر العدّاد (صف اتضاف أو اتمسح) معناه نبدأ من جديد، عشان ما نبنيش قايمة من نصين مختلفين.
 */
export function resumeFrom(marker: ResumeMarker | null, savedRows: number, expected: number | null): number {
  if (!marker) return 0;
  if (marker.rows !== savedRows) return 0;
  if (marker.expected !== null && expected !== null && marker.expected !== expected) return 0;
  return savedRows;
}

/** التقدّم مقروء: «نزّل ٣٬٠٠٠ من ١٠٬٦٩٥». */
export function progressText(rows: number, expected: number | null): string {
  if (!expected || expected <= 0) return `${rows}`;
  return `${rows} / ${expected}`;
}
