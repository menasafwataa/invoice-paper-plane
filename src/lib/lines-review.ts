/**
 * **قايمة مراجعة البنود** (٢٨ ديسمبر ٢٠٢٦).
 *
 * المستند بإجمالي وصفر بند **ما بيتشالش** — لأنه بيأثر على رصيد العميل، ورميه تغيير في فلوسه. بيتكتب
 * زي ما هو، وبيتدخل القايمة دي، والشاشة تقراها وتعرضها. القايمة بتفضل بعد إغلاق البرنامج، و«تم»
 * بيقفلها من العرض بس — ما بيمسحهاش.
 *
 * مفتاح محلي، نفس أسلوب `queue-rejected-rows-v1`: مفيش أي تغيير في schema القاعدة.
 */
export interface LinesReviewRow {
  /** رقم الفاتورة زي ما هو على الشاشة. */
  number: string | null;
  /** إجمالي الفاتورة المخزّن. */
  total: number;
  /** مجموع البنود المخزّنة (صفر في الحالة اللي جوه القايمة دي). */
  linesSum: number;
  /** نوع المستند (cash_sale · credit_sale · purchase …). */
  type: string | null;
  /** تاريخ المستند (ISO) لو معروف. */
  at: string | null;
  /** من فين جت: استيراد أو استرجاع. */
  from: "import" | "restore";
}

interface Stored {
  at: number;
  rows: LinesReviewRow[];
  /** آخر مرة المستخدم دوس «تم» — العرض بس، الصفوف بتفضل. */
  dismissedAt?: number;
}

const KEY = (userId: string) => `lines-review-v1:${userId}`;
const MAX = 2000;

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function read(userId: string): Stored {
  try {
    const raw = store()?.getItem(KEY(userId));
    if (!raw) return { at: 0, rows: [] };
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    const rows = Array.isArray(parsed?.rows) ? (parsed!.rows as LinesReviewRow[]) : [];
    return { at: Number(parsed?.at) || 0, rows, ...(parsed?.dismissedAt ? { dismissedAt: parsed.dismissedAt } : {}) };
  } catch {
    return { at: 0, rows: [] };
  }
}

/** بيضيف صفوف للقايمة (بلا تكرار بالرقم + النوع). بيرجّع العدد الكلي. */
export function noteLinesReview(userId: string, rows: LinesReviewRow[]): number {
  if (!userId || rows.length === 0) return read(userId).rows.length;
  const current = read(userId);
  const seen = new Set(current.rows.map((r) => `${r.from}|${r.number ?? ""}|${r.total}|${r.at ?? ""}`));
  const merged = [...current.rows];
  for (const row of rows) {
    const key = `${row.from}|${row.number ?? ""}|${row.total}|${row.at ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(row);
  }
  const next: Stored = { at: Date.now(), rows: merged.slice(-MAX), ...(current.dismissedAt ? { dismissedAt: current.dismissedAt } : {}) };
  try {
    store()?.setItem(KEY(userId), JSON.stringify(next));
  } catch {
    /* التخزين مقفول: القايمة دي مساعدة، مش بيانات */
  }
  return next.rows.length;
}

/** القايمة كلها (حتى لو المستخدم قفلها من العرض). */
export function linesReview(userId: string): LinesReviewRow[] {
  return read(userId).rows;
}

/** اللي المفروض يتعرض دلوقتي: كل حاجة ما اتقفلتش من العرض. */
export function visibleLinesReview(userId: string): LinesReviewRow[] {
  const s = read(userId);
  if (!s.dismissedAt) return s.rows;
  // اللي اتضاف بعد آخر «تم» بس — الجديد ما يتخبّاش ورا إقفال قديم.
  return s.rows.filter((r) => {
    const at = r.at ? Date.parse(r.at) : 0;
    return at > s.dismissedAt!;
  });
}

/** «تم» — يقفل العرض بس، ما بيمسحش ولا صف. */
export function dismissLinesReview(userId: string): void {
  const s = read(userId);
  try {
    store()?.setItem(KEY(userId), JSON.stringify({ ...s, dismissedAt: Date.now() }));
  } catch {
    /* مش مشكلة */
  }
}
