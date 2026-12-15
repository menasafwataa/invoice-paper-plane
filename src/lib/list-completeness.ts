/**
 * علامة «القايمة دي كاملة» بتتكتب من نفس محاولة التحميل اللي جابت الصفوف.
 *
 * الرصيد بيتحسب من مستندات الجهاز، فلو سند واحد ناقص عميل متقفل بيبان مديون. العلامة بتقول إن
 * القايمة وصلت بعدد الصفوف اللي السيرفر قال عليه، وبتتحفظ مع نوع القايمة والشركة والفرع ونسخة
 * البيانات — عشان ما تتقراش علامة قايمة تانية، ولا علامة فرع تاني، ولا علامة نسخة بيانات قديمة.
 */
export type CompletenessList = "invoices" | "payments";

export interface CompleteMark {
  list: CompletenessList;
  companyId: string;
  /** الفرع اللي القايمة اتجابت له. null = كل فروع الشركة. */
  branchId: string | null;
  /** نسخة بيانات الشركة وقت التحميل (epoch). */
  dataVersion: string;
  /** الصفوف اللي وصلت. */
  rows: number;
  /** نافذة زمنية أو حد أقصى للصفوف: مش كاملة للحساب حتى لو الأعداد طابقت. */
  windowed: boolean;
  /**
   * إيه اللي أثبت الاكتمال: عدّاد السيرفر، أو تطابق أرصدة كل طرف. التطابق بالأرصدة بيثبت إن
   * أرقام الأرصدة هي أرقام السيرفر — مش إن كل تفاصيل كل مستند على الجهاز مطابقة.
   */
  proof?: "count" | "balances";
  at: number;
}

export interface Scope {
  list: CompletenessList;
  companyId: string;
  branchId: string | null;
  dataVersion: string;
  rows: number;
}

const key = (userId: string, list: CompletenessList) => `list-complete-v1:${userId}:${list}`;

export function saveCompleteMark(userId: string, mark: CompleteMark): void {
  try {
    localStorage.setItem(key(userId, mark.list), JSON.stringify(mark));
  } catch {
    /* a phone with no storage still works; it just cannot prove completeness */
  }
}

export function readCompleteMark(userId: string, list: CompletenessList): CompleteMark | null {
  try {
    const raw = localStorage.getItem(key(userId, list));
    if (!raw) return null;
    const m = JSON.parse(raw) as CompleteMark;
    return m && m.list === list ? m : null;
  } catch {
    return null;
  }
}

export function clearCompleteMark(userId: string, list: CompletenessList): void {
  try {
    localStorage.removeItem(key(userId, list));
  } catch {
    /* nothing to clear */
  }
}

/** هل العلامة دي بتخص نفس القايمة ونفس النطاق ونفس نسخة البيانات وبنفس عدد الصفوف؟ */
export function markCovers(mark: CompleteMark | null, want: Scope): boolean {
  if (!mark) return false;
  if (mark.list !== want.list) return false;
  if (mark.companyId !== want.companyId) return false;
  if ((mark.branchId ?? null) !== (want.branchId ?? null)) return false;
  if (mark.dataVersion !== want.dataVersion) return false;
  if (mark.windowed) return false;
  return mark.rows === want.rows;
}

/**
 * القايمتين لازم يكونوا كاملين لنفس النطاق ونفس النسخة، وبعدد صفوف مطابق لما هو على الجهاز.
 * لو واحدة منهم ناقصة، الرقم مش مؤكد.
 */
export function bothListsComplete(input: {
  userId: string;
  companyId: string;
  branchId: string | null;
  dataVersion: string;
  invoicesRows: number;
  paymentsRows: number;
}): boolean {
  const base = { companyId: input.companyId, branchId: input.branchId, dataVersion: input.dataVersion };
  return (
    markCovers(readCompleteMark(input.userId, "invoices"), { ...base, list: "invoices", rows: input.invoicesRows }) &&
    markCovers(readCompleteMark(input.userId, "payments"), { ...base, list: "payments", rows: input.paymentsRows })
  );
}

/**
 * نتيجة محاولة تحميل: كاملة (وصلت بعدد صفوف السيرفر) أو ناقصة.
 * الناقصة بتمسح العلامة القديمة — نسخة أقصر ما ينفعش تورث علامة نسخة أكبر.
 */
export function noteFetchResult(userId: string, mark: CompleteMark | null, complete: boolean): void {
  if (!userId) return;
  if (!complete) {
    if (mark) clearCompleteMark(userId, mark.list);
    return;
  }
  if (mark) saveCompleteMark(userId, { ...mark, at: Date.now() });
}

/**
 * القايمتين كاملين وبنفس نسخة البيانات، من غير ما الشاشة تعرف الـepoch الحالي بنفسها:
 * العلامتين لازم يتفقوا على نسخة واحدة، وعلى نفس الشركة والفرع، وعلى عدد الصفوف اللي على الجهاز.
 */
export function bothListsCompleteSameVersion(input: {
  userId: string;
  companyId: string;
  branchId: string | null;
  invoicesRows: number;
  paymentsRows: number;
  /** نسخة البيانات اللي التطبيق شايفها في الجلسة دي. لو معروفة، العلامة لازم تكون عليها. */
  dataVersion?: string;
}): boolean {
  const inv = readCompleteMark(input.userId, "invoices");
  const pay = readCompleteMark(input.userId, "payments");
  if (!inv || !pay) return false;
  // علامة من غير نسخة بيانات (اتكتبت والسيرفر لسه ما اتقراش) مش دليل على حاجة.
  if (!inv.dataVersion) return false;
  if (inv.dataVersion !== pay.dataVersion) return false;
  // نسخة البيانات اللي في الجلسة معروفة؟ يبقى العلامة لازم تكون على نفس النسخة. علامة من نسخة
  // تانية (استيراد حصل بعدها) مش دليل، حتى لو العدّاد طابق.
  if (input.dataVersion && inv.dataVersion !== input.dataVersion) return false;
  const scope = { companyId: input.companyId, branchId: input.branchId, dataVersion: inv.dataVersion };
  return (
    markCovers(inv, { ...scope, list: "invoices", rows: input.invoicesRows }) &&
    markCovers(pay, { ...scope, list: "payments", rows: input.paymentsRows })
  );
}

/** نسخة بيانات الشركة الحالية كما عرفها التطبيق في هذه الجلسة (epoch). */
let currentVersion = "";
export function setCurrentDataVersion(v: string | null | undefined): void {
  currentVersion = v ?? "";
}
export function getCurrentDataVersion(): string {
  return currentVersion;
}

/**
 * القايمة اللي على الجهاز كاملة، والدليل سؤال صغير للسيرفر: عدّاده بيطابق عدد الصفوف المحفوظة،
 * والنسخة دي من نفس نسخة بيانات الشركة. السؤال ده رخيص (عدّاد بس، مش تنزيل القايمة)، وعشان كده
 * يقدر يرجّع الأرصدة على جهاز اتحدّث من نسخة قديمة من غير ما ينزّل القوايم كلها تاني.
 *
 * العدّاد لوحده مش دليل كامل: صف اتمسح وصف تاني اتضاف بيخلّي العدّاد زي ما هو. عشان كده النسخة
 * لازم تكون متطابقة النسخة (epoch) — أي تغيير بيانات بيرفع الـepoch، والنسخة القديمة بتترمي.
 */
export function countProvesCopyComplete(input: {
  rows: number;
  serverCount: number | null;
  /** نسخة بيانات الشركة اللي السؤال ده اتعمل عليها. لازم تكون مقروءة، مش فاضية. */
  dataVersion: string;
  /** النطاق اللي العدّاد اتحسب عليه = نفس نطاق القايمة. */
  scopeMatches: boolean;
  windowed: boolean;
}): boolean {
  if (input.windowed) return false;
  // عدّاد من غير نسخة بيانات معروفة مش دليل: مش عارفين البيانات دي بتاعة أنهي شركة/أنهي لحظة.
  if (!input.dataVersion) return false;
  if (!input.scopeMatches) return false;
  if (input.serverCount === null) return false;
  if (input.rows <= 0) return false;
  return input.rows === input.serverCount;
}

/**
 * ملخص الأرصدة المؤكد من السيرفر (نداء واحد، مش تنزيل تاريخ) بيتعرض إمتى؟
 *
 * - مالك أو مدير بس: المندوب شغله مستنداته، والدالة نفسها بتخفي عنه الافتتاحي.
 * - النطاق لازم يكون «كل الفروع»: مفيش مصدر أرصدة بنطاق فرع، فملخص الشركة ما ينفعش يتسمّى فرع.
 * - ولو الأرقام المحلية موثوقة، مش محتاجينه: الشاشة بتعرض الرقم الحقيقي أصلًا.
 */
export function serverSummaryAllowed(input: {
  role: string | null | undefined;
  branchId: string | null;
  localTrusted: boolean;
}): boolean {
  if (input.localTrusted) return false;
  if (input.role !== "owner" && input.role !== "manager") return false;
  if (input.branchId !== null) return false;
  return true;
}

/** إجماليات ملخص السيرفر: لكل ناحية، والصافي = موردين − عملاء (موجب = لنا). */
export function serverSummaryTotals(rows: Array<{ party_type: string; balance: number }>): {
  customers: number;
  suppliers: number;
  net: number;
  parties: number;
} {
  let customers = 0;
  let suppliers = 0;
  for (const r of rows) {
    const v = Number(r.balance) || 0;
    if (r.party_type === "supplier") suppliers += v;
    else customers += v;
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return { customers: round2(customers), suppliers: round2(suppliers), net: round2(suppliers - customers), parties: rows.length };
}
