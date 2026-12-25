import { getLocale } from "@/lib/i18n";
/**
 * علامة «القايمة دي كاملة» بتتكتب من نفس محاولة التحميل اللي جابت الصفوف.
 *
 * الرصيد بيتحسب من مستندات الجهاز، فلو سند واحد ناقص عميل متقفل بيبان مديون. العلامة بتقول إن
 * القايمة وصلت بعدد الصفوف اللي السيرفر قال عليه، وبتتحفظ مع نوع القايمة والشركة والفرع ونسخة
 * البيانات — عشان ما تتقراش علامة قايمة تانية، ولا علامة فرع تاني، ولا علامة نسخة بيانات قديمة.
 */
export type CompletenessList = "invoices" | "payments";

/**
 * نطاق البيانات اللي القوايم دي بتتنزّل عليه: الشركة كلها.
 *
 * الفواتير والسندات بتتنزّل للشركة كلها (مفيش فلتر فرع في الكويري)، فالعلامة لازم تتكتب بنفس
 * النطاق ده. كانت بتتكتب بفرع الشاشة وقت التنزيل، والفحص بيطلب تطابق تام مع الفرع الحالي — فأي
 * تغيير في الفرع المختار كان بيبطّل الدليل ويخلّي كل الأرصدة «غير متاح» على بيانات مظبوطة.
 */
export const COMPANY_WIDE_BRANCH: string | null = null;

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
  /**
   * **بصمة نسخة البيانات على الجهاز وقت ما العلامة اتكتبت** (٢٥ ديسمبر ٢٠٢٦، قياس vc316).
   *
   * العلامة كانت مفتاحها **عدد الصفوف**، والعدد مش بيقول حاجة عن إن البيانات اتغيرت: بعد استرجاع
   * ١٢ فاتورة، الصف الـ١٣ بيتكتب في الطابور والقايمة فاكرة إن «١٢ = كاملة» فما بتعرضهوش. البصمة
   * عدّاد كتابة واحد بيزيد مع أي كتابة أو استرجاع — فأي تغيير بيبطّل العلامة، وأول ما البيانات
   * تفضل زي ما هي العلامة تفضل شغالة.
   */
  seq?: number;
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
const seqKey = (userId: string) => `write-seq-v1:${userId}`;

/** بصمة الكتابة الحالية على الجهاز. أي كتابة أو استرجاع بيزيدها، وكل العلامات القديمة بتبطل. */
export function currentWriteSeq(userId: string): number {
  try {
    const raw = localStorage.getItem(seqKey(userId));
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** **الكتابة بتغيّر البصمة** — العلامة اللي اتكتبت قبلها مالهاش قيمة بعدها. */
export function bumpWriteSeq(userId: string): void {
  try {
    localStorage.setItem(seqKey(userId), String(currentWriteSeq(userId) + 1));
  } catch {
    /* مفيش تخزين: العلامة أصلاً مش محفوظة */
  }
}

export function saveCompleteMark(userId: string, mark: CompleteMark): void {
  /**
   * **علامة على شركة فاضية مش علامة** (٢٥ ديسمبر ٢٠٢٦، مقاس: `list-complete-v1:…:invoices` =
   * `{"companyId":"","rows":0,"windowed":false}` — القايمة اتنفّذت قبل ما الـscope يتحل، رجعت صفر،
   * واتخزنت كإنها كاملة، فالشاشة فضلت تقول «مفيش فواتير» والبيانات في الكاش).
   *
   * علامة بلاش شركة بتقول «صفر صف» على أي شركة — فما تتكتبش خالص.
   */
  if (!userId || !mark.companyId) return;
  try {
    localStorage.setItem(key(userId, mark.list), JSON.stringify({ ...mark, seq: currentWriteSeq(userId) }));
  } catch {
    /* a phone with no storage still works; it just cannot prove completeness */
  }
}

export function readCompleteMark(userId: string, list: CompletenessList): CompleteMark | null {
  try {
    const raw = localStorage.getItem(key(userId, list));
    if (!raw) return null;
    const m = JSON.parse(raw) as CompleteMark;
    if (!m || m.list !== list) return null;
    /**
     * **البصمة اختلفت يعني البيانات اتغيرت بعد العلامة** — القايمة ما تعتبرش نفسها كاملة، وتنزّل
     * تاني. ده اللي بيمنع الصف الجديد إنه يتخبى ورا عدد قديم.
     */
    if ((m.seq ?? -1) !== currentWriteSeq(userId)) return null;
    return m;
  } catch {
    return null;
  }
}

/**
 * **أي كتابة على الجهاز بتبطّل «القايمة كاملة»** (٢٥ ديسمبر ٢٠٢٦، مقاس على الكاش).
 *
 * العلامة كانت بتتكتب بعد الاسترجاع بعدد صفوف الاسترجاع (١٢ فاتورة · ٤ سند)، وبعد كده كل مستند
 * جديد بيتكتب في الطابور وما بيظهرش في القايمة، لأن القايمة فاكرة إنها «خلاص كاملة». الطابور جزء
 * من البيانات، مش مرحلة انتقالية — فأول ما الجهاز يتكتب فيه حاجة، العلامة تتشال.
 */
export function invalidateListMarks(userId: string): void {
  for (const list of ["invoices", "payments"] as const) clearCompleteMark(userId, list);
  bumpWriteSeq(userId);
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
  // علامة بلا شركة (أو سؤال بلا شركة) ما تغطّيش حاجة — دي كانت بتخلّي «صفر» يلزق بعد الريفريش.
  if (!mark.companyId || !want.companyId) return false;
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
export type GateCode =
  | "ok"
  /** الأرقام من نسخة الجهاز: مفيش دليل من السيرفر، والصفوف اللي على الجهاز هي اللي العلامة وصفتها. */
  | "ok-device"
  | "missing-mark"
  | "no-version"
  | "version-mismatch"
  | "session-version"
  | "company"
  | "branch"
  | "windowed"
  | "rows";

/** أي شرط فشل بالظبط، وبأي أرقام — عشان الشاشة تقول السبب بدل كلمة «غير متاح». */
export interface GateReason {
  code: GateCode;
  /** الجملة اللي تتقال على الشاشة، بالأرقام. */
  detail: string;
}

const LIST_WORD: Record<CompletenessList, string> = { invoices: "فواتير", payments: "سندات" };

// نفس إعداد الأرقام اللي باقي البرنامج بيستخدمه (ar-EG-u-nu-latn): أرقام لاتينية بفواصل عربية.
const num = (n: number) => new Intl.NumberFormat(getLocale()).format(n);

export function figuresGateReason(input: {
  userId: string;
  companyId: string;
  branchId: string | null;
  /** طول القايمة اللي الشاشة شايفاها دلوقتي (ممكن تكون صفحة معروضة، مش النسخة كلها). */
  invoicesRows: number;
  paymentsRows: number;
  /**
   * عدد الصفوف **المحفوظة على الجهاز** لكل قايمة، لو معروف.
   *
   * الفحص بيسأل سؤال واحد: «هل النسخة المنزّلة كاملة؟» — مش «هل طول القايمة اللي على الشاشة
   * يساوي العلامة؟». الاتنين كانوا واحد، فجهاز شايل النسخة كاملة واللي معروض منها صفحة (أو نسخة
   * جزئية في نص تنزيل) كان بيطلع «غير متاح» أونلاين، وأوفلاين بيعدّي — وده اللي مينا شافه
   * (16 ديسمبر 2026: «لو النت مفتوح البرنامج بيجيب رصيد غير متاح، من غير نت شغال كويس»).
   */
  savedRows?: { invoices: number; payments: number } | undefined;
  /** نسخة البيانات اللي التطبيق شايفها في الجلسة دي. لو معروفة، العلامة لازم تكون عليها. */
  dataVersion?: string;
}): GateReason {
  const marks = {
    invoices: readCompleteMark(input.userId, "invoices"),
    payments: readCompleteMark(input.userId, "payments"),
  } as const;
  const missing = (Object.keys(marks) as CompletenessList[]).filter((list) => !marks[list]);
  if (missing.length) {
    return {
      code: "missing-mark",
      detail: `التنزيل ما سجّلش اكتمال ${missing.map((l) => LIST_WORD[l]).join(" و")} على الجهاز`,
    };
  }
  const inv = marks.invoices!;
  const pay = marks.payments!;
  /**
   * نسخة البيانات: لو الطرفين عندهم نسخة لازم يتفقوا. لكن «مفيش نسخة في الجلسة» مش سبب لرفض
   * الرقم: البرنامج بيشتغل من غير نت، والسيرفر بقى اختياري. اللي بيحكم على الرقم هو الصفوف
   * (تحت) والشركة والفرع — مش قدرة السيرفر على الرد.
   */
  if (inv.dataVersion && pay.dataVersion && inv.dataVersion !== pay.dataVersion) {
    return {
      code: "version-mismatch",
      detail: `الفواتير والسندات من نسختين مختلفتين (${inv.dataVersion} / ${pay.dataVersion})`,
    };
  }
  const deviceOnly =
    !input.dataVersion || !inv.dataVersion || !pay.dataVersion || inv.dataVersion !== input.dataVersion;
  for (const [list, m] of [["invoices", inv], ["payments", pay]] as const) {
    const onScreen = list === "invoices" ? input.invoicesRows : input.paymentsRows;
    // النسخة المحفوظة هي اللي بتتحاكم. لو مش معروفة، بنستخدم اللي على الشاشة — وأي حال من
    // الأحوال القايمة الأقصر من العلامة مش دليل نقص: دي صفحة معروضة، مش تنزيل ناقص.
    const want = input.savedRows ? (list === "invoices" ? input.savedRows.invoices : input.savedRows.payments) : Math.max(onScreen, m.rows);
    if (m.companyId !== input.companyId) {
      return { code: "company", detail: `${LIST_WORD[list]}: العلامة لشركة تانية` };
    }
    if ((m.branchId ?? null) !== (input.branchId ?? null)) {
      return {
        code: "branch",
        detail: `${LIST_WORD[list]}: العلامة على نطاق ${m.branchId ?? "كل الفروع"} والشاشة على ${input.branchId ?? "كل الفروع"}`,
      };
    }
    if (m.windowed) {
      return { code: "windowed", detail: `${LIST_WORD[list]}: نزلت بنافذة جزئية` };
    }
    /**
     * **الأكتر من العلامة مش نقص** (٢٣ ديسمبر ٢٠٢٦): الجهاز بيكتب سندات وفواتير محليًا والعلامة
     * بتتكتب بعد كده، فـ«على الجهاز ١ صف والعلامة على ٠» هي الحالة الطبيعية بعد أول سند — وكانت
     * بتطلع للمستخدم كتحذير «النسخة ناقصة». التحذير بقى لما **الجهاز أقل** من العلامة بس، لأن ده
     * الوحيد اللي معناه إن صفوف ضاعت.
     */
    if (want < m.rows) {
      return {
        code: "rows",
        detail: `${LIST_WORD[list]}: على الجهاز ${num(want)} صف، والعلامة على ${num(m.rows)}`,
      };
    }
  }
  if (deviceOnly) {
    return {
      code: "ok-device",
      detail: `الأرقام من نسخة الجهاز (${num(input.invoicesRows)} فاتورة و${num(input.paymentsRows)} سند)`,
    };
  }
  return { code: "ok", detail: "" };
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
  dataVersion?: string;
}): boolean {
  const code = figuresGateReason(input).code;
  return code === "ok" || code === "ok-device";
}

/**
 * حكم مقارنة أرصدة الجهاز بأرصدة السيرفر: تلات حالات، مش اتنين.
 *
 * «مش عارف» (الشبكة قطعت، النداء أخد أكتر من مهلة، الرد مش قايمة) مش دليل على إن الجهاز غلط.
 * لما الحالتين كانوا واحد، كل بطء شبكة كان بيمسح علامة الاكتمال ويقفل الشاشة على بيانات مظبوطة.
 */
export type ProofOutcome = "match" | "mismatch" | "unknown";

export function proofOutcome(input: {
  error: { message?: string } | null | undefined;
  data: unknown;
  disagreements: number;
}): ProofOutcome {
  if (input.error) return "unknown";
  if (!Array.isArray(input.data)) return "unknown";
  return input.disagreements > 0 ? "mismatch" : "match";
}

const noteKey = (userId: string) => `list-gate-note-v1:${userId}`;

/** آخر سبب مسجّل لرفض الأرصدة، بيتعرض على الشاشة عشان السبب يبان على الموبايل نفسه. */
export function saveGateNote(userId: string, note: string): void {
  try {
    localStorage.setItem(noteKey(userId), note);
  } catch {
    /* مفيش تخزين: السبب يفضل في اللوج بدل الشاشة */
  }
}

export function readGateNote(userId: string): string {
  try {
    return localStorage.getItem(noteKey(userId)) ?? "";
  } catch {
    return "";
  }
}

export function clearGateNote(userId: string): void {
  try {
    localStorage.removeItem(noteKey(userId));
  } catch {
    /* تجاهل */
  }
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
