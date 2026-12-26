import type { QueryClient } from "@tanstack/react-query";
import { fillInvoiceItemsMirror } from "@/lib/backup";
import { isLocalOnly } from "./local-only";
import { isCancellation, isOfflineNow, lastAbortReason } from "./offline-errors";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  expensesQuery,
  chequesQuery,
  invoicesFirstPageQuery,
  downloadInvoicesInBackground,
  invoicesQuery,
  ordersQuery,
  priceListsQuery,
  partiesQuery,
  partyBalancesQuery,
  categoriesQuery,
  paymentsQuery,
  productsQuery,
  recentInvoicesQuery,
  promotionsQuery,
  quotationsQuery,
  stockQuery,
  targetsQuery,
  partyAgingQuery,
  docCountsQuery,
  activityQuery,
  teamQuery,
  transfersQuery,
  advancesQuery,
  homeSummaryQuery,
  notificationsQuery,
  settingsQuery,
  visitsQuery,
  warehousesQuery,
  warmLinesMirror,
  lastLinesMirrorError,
  priceListPricesQuery,
  LINES_WINDOW_DAYS,
} from "./data";
import {
  downloadRequestCount,
  probeDownloadStats,
  resetDownloadBudget,
  saveStepTraces,
  type StepTrace,
} from "./download-stats";
import type { OfflineKey } from "./offline-cache";
import { flushOfflineCache, isNotLoaded, servedCopiesSnapshot, setDownloadMode, setWalkClient } from "./offline-cache";
import { t } from "./i18n";
import { lastNavigationAt } from "./nav-timing";

/**
 * Filling the device on purpose, instead of hoping he opens every screen once while online.
 *
 * The app is built to work with no connection, but the store only holds what has already been
 * fetched. A rep who installs the app and drives off gets empty screens, and the screens used to
 * say «لا توجد فواتير» for it. This runs once after the first login, and again whenever he asks,
 * so every list is on the phone before he needs it without a signal.
 *
 * The full invoice history is last: the newest page, the parties, the items and the receipts are
 * what a day's work needs, and the heavy list only makes search over old invoices work offline.
 */
export interface WarmStep {
  key: OfflineKey;
  /** Arabic key, translated where it is shown. */
  label: string;
  ensure: (qc: QueryClient, userId: string) => Promise<unknown>;
  /**
   * A step that downloads a lot. On a weak connection it is left for later instead of running while
   * the app is in use: the phone cannot carry it and the screen he is on at the same time, and the
   * heavy run is what kept every list on the device copy.
   */
  heavy?: boolean;
  /**
   * The lists this step is responsible for, checked after it runs. Empty for a step that saves
   * something other than a list (the 90-day invoice lines), which reports for itself.
   */
  covers?: OfflineKey[];
  /**
   * A step that saves page by page as it goes, so a deadline in the middle costs one page and the
   * next run carries on from there. Such a step gets NO whole-step deadline: on a 5 KB/s link a year
   * of invoice lines is minutes of transfer, and killing it at three minutes meant it could never
   * finish - every run failed the step and kept a little more. The per-page deadline is what bounds
   * it now (DOWNLOAD_WAIT_MS in offline-cache).
   */
  resumable?: boolean;
}

export const WARM_STEPS: WarmStep[] = [
  { key: "settings", label: "الإعدادات", ensure: (qc) => qc.ensureQueryData(settingsQuery()) },
  { key: "products", label: "الأصناف", ensure: (qc) => qc.ensureQueryData(productsQuery()) },
  // شاشة الاستيراد بتقراها بـ`useSuspenseQuery`، فمن غير الخطوة دي جهاز جديد أوفلاين بيفتحها فاضية
  // (نفس حكاية party_aging وactivity).
  { key: "product_categories", label: "أقسام الأصناف", ensure: (qc) => qc.ensureQueryData(categoriesQuery()) },
  {
    key: "customers",
    label: "العملاء",
    ensure: (qc) => qc.ensureQueryData(partiesQuery("customers")),
  },
  {
    key: "suppliers",
    label: "الموردين",
    ensure: (qc) => qc.ensureQueryData(partiesQuery("suppliers")),
  },
  {
    key: "invoices_page",
    label: "آخر الفواتير",
    ensure: async (qc) => {
      if (isLocalOnly()) return;
      await qc.ensureQueryData(invoicesFirstPageQuery());
    },
  },
  // resumable: السندات كانت الخطوة الوحيدة الكبيرة اللي تحت سقف ١٨٠ ثانية. على نت الموبايل ٣٨٩٧
  // سند ما بيخلصوش في ٣ دقايق، فالخطوة كانت بتتقطع عند ٢٠٠٠ صف (٤ صفحات)، وكل محاولة تبدأ من الأول
  // وتتقطع في نفس المكان — فالقايمة ما بتكملش أبدًا، والشاشة تقول «ناقص 1897 مستند» (مينا، 16 ديسمبر).
  // الاستكمال بيرجّعها من آخر صفحة وصلت. مش heavy: السندات جزء من الأرصدة، ما ينفعش تتأجل على نت بطيء.
  { key: "payments", label: "السندات", resumable: true, ensure: (qc) => qc.ensureQueryData(paymentsQuery()) },
  // A cheque and an order are lists he opens in the street too, and a list that was never fetched
  // here is a screen that asks for the network once - the same defect as the customers list.
  { key: "cheques", label: "الشيكات", ensure: (qc) => qc.ensureQueryData(chequesQuery()) },
  { key: "orders", label: "الطلبات", ensure: (qc) => qc.ensureQueryData(ordersQuery()) },
  { key: "price_lists", label: "قوائم الأسعار", ensure: (qc) => qc.ensureQueryData(priceListsQuery()) },
  { key: "expenses", label: "المصروفات", ensure: (qc) => qc.ensureQueryData(expensesQuery()) },
  {
    key: "quotations",
    label: "عروض الأسعار",
    ensure: (qc) => qc.ensureQueryData(quotationsQuery()),
  },
  { key: "visits", label: "الزيارات", ensure: (qc) => qc.ensureQueryData(visitsQuery()) },
  {
    key: "promotions",
    label: "عروض الكميات",
    ensure: (qc) => qc.ensureQueryData(promotionsQuery()),
  },
  { key: "warehouses", label: "المخازن", ensure: (qc) => qc.ensureQueryData(warehousesQuery()) },
  { key: "product_stock", label: "أرصدة المخازن", ensure: (qc) => qc.ensureQueryData(stockQuery()) },
  { key: "stock_transfers", label: "تحويلات المخازن", ensure: (qc) => qc.ensureQueryData(transfersQuery()) },
  { key: "team", label: "الفريق", ensure: (qc) => qc.ensureQueryData(teamQuery()) },
  { key: "targets", label: "التارجت", ensure: (qc) => qc.ensureQueryData(targetsQuery()) },
  { key: "advances", label: "العهدة", ensure: (qc) => qc.ensureQueryData(advancesQuery()) },
  { key: "notifications", label: "التنبيهات", ensure: (qc) => qc.ensureQueryData(notificationsQuery()) },
  // The reports screen reads the aging table with useSuspenseQuery: with no copy it threw, the route
  // boundary showed an empty page, and the phone said nothing at all - no figure, no note.
  // An empty activity log and a log that was never downloaded looked the same: «لا يوجد نشاط مسجل
  // بعد». The list is small, so it is downloaded with the rest.
  { key: "activity", label: "سجل النشاط", ensure: (qc) => qc.ensureQueryData(activityQuery()) },
  // A price list has to price a sale with no signal: the whole table is small and is kept once.
  { key: "price_list_prices", label: "أسعار القوايم", ensure: (qc) => qc.ensureQueryData(priceListPricesQuery()) },
  {
    key: "invoices_recent",
    label: "أحدث الفواتير",
    ensure: async (qc) => {
      if (isLocalOnly()) return;
      await qc.ensureQueryData(recentInvoicesQuery());
    },
  },
  { key: "home_summary", label: "ملخص الرئيسية", ensure: (qc) => qc.ensureQueryData(homeSummaryQuery()) },
  // A year of invoices with their items, so an invoice and every report inside the year open
  // offline without having been opened online first. Not forced: a copy that is fresh and already
  // reaches the whole year is not downloaded again, which matters at about 20 MB a time.
  // The invoice rows without their lines come BEFORE the lines, and before the server's balance
  // tables: every balance, report and list on the device is counted from these rows, and the rows
  // are a fifth of the bytes of the lines. With them the numbers are right over the whole history
  // while the lines are still arriving (Mena, 14 December 2026).
  // resumable: السقف ١٨٠ ثانية كان بيقطع القايمة الكبيرة في النص على شبكة الموبايل. الاستكمال
  // بيخلّي السقف لكل جزء (٥٠٠ صف، ٣ محاولات) بدل سقف واحد للجدول كله.
  // الشاشة ما بتستناش القايمة (بترسم فاضي وبتنزّل في الخلفية)، فالخطوة دي بتستنى التنزيل نفسه
  // عشان الشريط يقول الحقيقة، والشاشات تقراها أول ما تخلص.
  { key: "invoices", label: "كل الفواتير", heavy: true, resumable: true, ensure: async (qc, userId) => {
    // الشركة ذات المستخدم الواحد: مفيش سحب فواتير خالص (٢٠ ديسمبر ٢٠٢٦).
    if (isLocalOnly()) return;
    const finished = await downloadInvoicesInBackground(userId);
    await qc.invalidateQueries({ queryKey: ["invoices"] });
    // تنزيل ما خلصش = الخطوة فشلت: `failed` بيزيد، و`markWarmed` ما بيتنادىش، والجهاز ما بيتعلّمش
    // إنه مكتمل وهو ناقص (٢٠ ديسمبر ٢٠٢٦).
    if (!finished) throw new Error("invoices list did not finish downloading");
  } },
  // Server-side aggregates last: the device counts balances and aging from the invoice rows now, so
  // these are a cross-check, not the source. They used to run before the invoices and delayed the
  // numbers he actually reads.
  {
    key: "party_balances",
    label: "الأرصدة",
    ensure: (qc) => qc.ensureQueryData(partyBalancesQuery()),
  },
  { key: "doc_counts", label: "عدد المستندات", ensure: (qc) => qc.ensureQueryData(docCountsQuery()) },
  { key: "party_aging", label: "أعمار الديون", ensure: (qc) => qc.ensureQueryData(partyAgingQuery()) },
  // Lines last: a year of them is the heaviest thing the phone keeps, and everything above works
  // without them.
  // مفتاح مختلف عن «كل الفواتير»: نفس المفتاح كان بيخلّي removeQueries بتاع الخطوة دي يلغي
  // قراءة الخطوة التانية اللي شغالة في نفس اللحظة.
  { key: "invoice_items", label: "أصناف فواتير آخر سنة", heavy: true, resumable: true, ensure: async (_qc, userId) => {
    // البنود ١٤ ميجا على السيرفر — مفيش سحب في الوضع المحلي (٢٠ ديسمبر ٢٠٢٦).
    if (isLocalOnly()) return;
    const saved = await warmLinesMirror(userId, LINES_WINDOW_DAYS, false, (rows, total) => {
      setWarmDetail(total > 0 ? `بنود الفواتير — ${rows} / ${total}` : `بنود الفواتير — ${rows}`);
    });
    if (!saved) throw new Error(`lines mirror not saved — ${lastLinesMirrorError() ?? "السبب غير مسجل"}`);
    /**
     * **وباقي البنود كلها، مرة واحدة** (٢٣ ديسمبر ٢٠٢٦، مينا: «البرنامج اللي مش بيفتح فاتورة قديمة
     * من غير نت مش محلي»). `warmLinesMirror` بتحفظ نافذة سنة، والميرور بيحفظ بنود الفواتير اللي
     * اتفتحت. هنا بنكمّل **كل** البنود من السيرفر صفحة ورا صفحة (بلا سقف) وبتتخزن على الجهاز،
     * فبعد كده مفيش سؤال للسيرفر: لا في فتح فاتورة قديمة، ولا في النسخة الاحتياطية.
     */
    const filled = await fillInvoiceItemsMirror((rows, total) => {
      setWarmDetail(total > 0 ? `بنود كل الفواتير — ${rows} / ${total}` : `بنود كل الفواتير — ${rows}`);
    }).catch(() => null);
    if (filled && filled.rows < filled.expected) {
      throw new Error(`invoice items incomplete — ${filled.rows} / ${filled.expected}`);
    }
  }, covers: [] },
];

/**
 * v2: v1 recorded a run that had left the heavy downloads for a better connection as a filled
 * phone, so every device that ran it is holding a mark that is not true. A new key costs those
 * devices one walk of the light steps and gives them back the truth — and the card with the button
 * that downloads the rest.
 */
const WARMED_KEY = "mandoob-warm:v2";

/**
 * A connection the phone should not be asked to carry a big download over.
 *
 * His link runs at about 6 KB/s. The Network Information API says so on Android; where it is not
 * available, or where it is optimistically wrong, the heavy steps are still kept off the startup
 * run and wait for a better moment instead of competing with the screen he is on.
 */
/**
 * مرة واحدة في الجلسة: `sessionStorage` بيفضل مع التنقل وبيتصفّر لما البرنامج يتقفل ويتفتح.
 * لو التخزين مقفول، بنسمح بالرسالة (أحسن من إنها تختفي خالص).
 */
function noticeOnceThisSession(): boolean {
  try {
    if (typeof sessionStorage === "undefined") return true;
    if (sessionStorage.getItem("warm-notice-v1")) return false;
    sessionStorage.setItem("warm-notice-v1", "1");
    return true;
  } catch {
    return true;
  }
}

export function isSlowLink(): boolean {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as unknown as {
    connection?: { effectiveType?: string; saveData?: boolean; downlink?: number };
  }).connection;
  // **«مش عارف» معناها «بطيء»** (٢٠ ديسمبر ٢٠٢٦): نفس عيب `isSlowNetwork` في data.ts. كان بيرجّع
  // false، فـWebView من غير Network Information API كان بيشغّل ٤ عمال والخطوات الثقيلة على ٦ كيلو/ث.
  if (!c) return true;
  if (c.saveData) return true;
  if (c.effectiveType === "slow-2g" || c.effectiveType === "2g") return true;
  return typeof c.downlink === "number" && c.downlink > 0 && c.downlink < 0.5;
}

/**
 * هل نمسح قايمة المفتاح ده من الكاش قبل ما الخطوة تنزّلها؟
 *
 * المسح (`removeQueries`) هو الطريقة اللي بنجبر بيها `ensureQueryData` إنه يسأل السيرفر بدل ما
 * يرجّع الفاضي اللي في الكاش. بس **المسح بيلغي أي قراءة شغالة على نفس المفتاح من جوه react-query**
 * — وعلى جهاز جديد التنزيل بيبدأ مع أول فتح، فالشاشة بتقرا نفس القايمة في نفس اللحظة، وقراءتها
 * تتلغى بـ`AbortError`، والقراءة الملغية ترجع `[]` والشاشة تقول «لا توجد أصناف» والصنف موجود على
 * السيرفر (١٩ ديسمبر ٢٠٢٦).
 *
 * فالشرط: **مافيش حد بيقرا المفتاح ده دلوقتي** — ولا شاشة معلّقة عليه، ولا قراءة في الهوا. ساعتها
 * بس المسح آمن، والتنزيل بيمشي على حاله.
 */
const LOCAL_NO_FETCH = new Set(["invoices_page", "invoices", "invoice_items"]);

export function stepRunsHere(step: { key: string }): boolean {
  return !(isLocalOnly() && LOCAL_NO_FETCH.has(step.key));
}

export function dropBeforeDownload(qc: QueryClient, key: string): boolean {
  const query = qc.getQueryCache().find({ queryKey: [key] });
  if (!query) return false;
  // شاشة معلّقة على القايمة: المسح كان بيرجّع الغلاف ينزّل التاريخ كله من جديد.
  if (query.getObserversCount() > 0) return false;
  // قراءة شغالة (الشاشة أو refetch): مسحها = إلغاؤها، والإلغاء هو العطل نفسه.
  if (query.state.fetchStatus === "fetching") return false;
  return isNotLoaded(key) || servedCopiesSnapshot().some((copy) => copy.key === key);
}

export interface WarmState {
  running: boolean;
  done: number;
  total: number;
  /** Arabic key of the step running now. */
  label: string;
  failed: number;
  /**
   * The steps that did not land, by name. A count alone let the app say «الباقي هيكمل» without ever
   * saying which list was missing, so the man saw «قائمة العملاء لسه مش على الموبايل» with no idea
   * that the download had quietly lost it (Mena, 14 December 2026).
   */
  failedLabels: string[];
  /** الخطوات اللي فشلت بأرقامها: «الخطوة ٢٥ من ٢٩ — كل الفواتير». */
  failedSteps?: Array<{ n: number; label: string }>;
  /** آخر سبب فشل بالحرف، عشان الشاشة تقوله بدل ما تسكت. */
  lastError?: string | undefined;
  /** سطر تفصيلي للخطوة اللي شغالة (مثلًا: بنود الفواتير — ١٢٠٠٠ من ٦٧٩٥٤). */
  detail?: string;
  /**
   * The lists a day's work needs are on the phone: settings, items, customers, suppliers, balances.
   * From here the app can make an invoice and print it with no connection, so the card stops saying
   * «بينزل» and says what he can do now while the rest arrives (Mena, 14 December 2026).
   */
  usable: boolean;
  /**
   * The steps that finished in the last walk, by name. One word for three different states is how a
   * phone that can sell and a phone that only has the settings looked the same: «جاهز للبيع أوفلاين»
   * is the core lists, «السجل نزل» is the invoice history, «النسخة كاملة» is the lines.
   */
  finishedLabels: string[];
  /** Heavy steps left for a better connection, not failures. */
  deferred: number;
  finishedAt: number;
}

/**
 * How long one step may hold the whole walk.
 *
 * A step that never answers is worse than one that fails: the walk sits on it for ever, every later
 * list is never tried, and the card says «بينزل» with a percentage that never moves. One endpoint
 * that accepts the connection and says nothing was enough to freeze the download on a real phone
 * (Mena, 14 December 2026). Past this limit the step counts as failed, by name, and the walk goes on.
 */
/**
 * **سقف الخطوة، ومؤقّته بيتشال مهما حصل** (٢٢ ديسمبر ٢٠٢٦، مراجعة المدفوعات #٧): الخطوة اللي بتخلص
 * قبل السقف كانت بتسيب مؤقّت شغال بيرفض وعد محدش بيستناه — وعد مرفوض بلا معالج، ومؤقّت زيادة مع كل
 * خطوة. الـ`finally` بيضمن إن المؤقّت بيتشال في النجاح والفشل والسقف.
 */
export async function withStepDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timed = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`step timeout: ${label}`)), ms);
  });
  try {
    return await Promise.race([work, timed]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const STEP_LIMIT_MS = 180_000;

/**
 * قد إيه لازم يعدي من غير تنقل قبل ما قايمة كبيرة تتنزّل في الخلفية (٢٠ ثانية)، وقايمة واحدة كبيرة
 * في المرة: اتنين معناهم إن الرابط ما بيفضاش لأي شاشة.
 */
export const HEAVY_QUIET_MS = 20_000;
let heavyRunning = 0;
/**
 * **دور الخطوة الثقيلة: واحد في المرة، والتاني يستنى — مش يتأجل** (٢٠ ديسمبر ٢٠٢٦).
 *
 * البوابة كانت `heavyRunning > 0 ⇒ defer`، والعمّال أربعة: `invoices` (#٢٦) بتبدأ، و`invoice_items`
 * (#٣٠) بتوصل بسرعة مع اللي بعدها فتلاقي `heavyRunning = 1` ⇒ **بتتأجل كل تشغيل**، ومفيش دورة تانية
 * للخطوات المؤجلة، فبنود الفواتير ما نزلتش أبدًا و`needsWarmUp` فضل `true` فكل فتحة برنامج بتعيد
 * تنزيل الـ٢٨ خطوة الخفيفة. الطابور ده بيديها دورها بدل ما يضيّعها.
 */
let heavyTurn: Promise<void> = Promise.resolve();
/** أقصى انتظار لدور الخطوة الثقيلة قبل ما تتأجل للدورة الجاية. */
export const HEAVY_TURN_WAIT_MS = 90_000;

/** How many lists download at the same time. */
const WARM_CONCURRENCY = 4;
/** رابط بطيء: عامل واحد. أربعة عمال على ٦ كيلو/ث معناها كل واحد بياخد ١٫٥ كيلو/ث ومحدش بيخلص. */
const WARM_CONCURRENCY_SLOW = 1;
/** قياس الرابط بيتأخر عن مسار الفتح. */
const PROBE_DELAY_MS = 30_000;

/** The steps that make the app usable with no connection. The rest is history and extras. */
const CORE_KEYS: ReadonlySet<string> = new Set(["settings", "products", "customers", "suppliers", "party_balances"]);

const IDLE: WarmState = {
  running: false,
  done: 0,
  total: WARM_STEPS.length,
  label: "",
  failed: 0,
  failedLabels: [],
  usable: false,
  finishedLabels: [],
  deferred: 0,
  finishedAt: 0,
};

let state: WarmState = IDLE;
const listeners = new Set<() => void>();

function setState(next: WarmState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** سطر تفصيلي تحت شريط التنزيل، بيتحدّث من الخطوة اللي شغالة. */
export function setWarmDetail(detail: string): void {
  if (!state.running) return;
  state = { ...state, detail };
  for (const listener of listeners) listener();
}

export function warmStateSnapshot(): WarmState {
  return state;
}

export function subscribeWarmState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWarmState(): WarmState {
  return useSyncExternalStore(subscribeWarmState, warmStateSnapshot, warmStateSnapshot);
}

/** True until this device has filled itself once for this account. */
/** Every list this step is responsible for. */
function keysOf(step: WarmStep): OfflineKey[] {
  return step.covers && step.covers.length ? step.covers : [step.key];
}

/** The first step whose lists are not on the device at all: a walk starts there, not at the top. */
export function firstMissingStep(): number {
  for (let i = 0; i < WARM_STEPS.length; i += 1) {
    if (keysOf(WARM_STEPS[i]!).some((key) => isNotLoaded(key))) return i;
  }
  return 0;
}

/**
 * Whether this device still owes itself a download — a run it never finished, or a list that is
 * missing from it. The second half is new: a phone marked «خلص» in an older build never looked
 * again, so every list added after that build stayed off it for good.
 */
export function needsAnyDownload(userId: string): boolean {
  if (needsWarmUp(userId) || leftUndone(userId)) return true;
  // **الخطوة الثقيلة المؤجلة عن قصد مش «ناقصة»** (٢٠ ديسمبر ٢٠٢٦): على شبكة بطيئة الخطوات الثقيلة
  // بتتأجل بالتصميم، فوجودها «مش على الجهاز» كان بيخلّي `needsAnyDownload` true للأبد ⇒ الدورة
  // تتعاد كل ١٥/٦٠/٣٠٠ ثانية وبعدها كل ٥ دقايق، وكل مرة بوضع تنزيل كامل.
  const slow = isSlowLink();
  return WARM_STEPS.some((step) => {
    if (slow && step.heavy) return false;
    return keysOf(step).some((key) => isNotLoaded(key));
  });
}


/**
 * الناقص من الجهاز هو القوايم الثقيلة بس (فواتير/أصنافها)؟ الدورة الكاملة ما تتعادش عليهم.
 *
 * الثقيل بيتنزّل من الكارت أو من الشاشة اللي بتطلبه، بسقف وبتكميل — مش بدورة تنزيل كاملة في كل فتحة.
 */
export function heavyOnlyMissing(userId: string): boolean {
  if (needsWarmUp(userId)) return false;
  let heavyMissing = false;
  for (const step of WARM_STEPS) {
    const missing = keysOf(step).some((key) => isNotLoaded(key));
    if (step.heavy) {
      if (missing) heavyMissing = true;
      continue;
    }
    if (missing) return false;
  }
  return heavyMissing;
}

export function needsWarmUp(userId: string): boolean {
  try {
    return !localStorage.getItem(`${WARMED_KEY}:${userId}`);
  } catch {
    /**
     * **الشك معناه «لسه محتاج تنزيل»** (٢٠ ديسمبر ٢٠٢٦). التخزين المقفول (وضع خاص، مساحة ممتلئة،
     * صلاحية مرفوضة) كان بيرجّع `false`، فالشاشة تقول «خلص التنزيل» والبيانات ما نزلتش، والنتيجة
     * «لا توجد بيانات» بدل «لسه بتنزّل». مش عارفين ⇒ اعتبرها محتاجة تنزيل.
     */
    return true;
  }
}

/**
 * True only when a run has actually finished on this device and left something undone. A device
 * that has not run yet (a brand-new account in its first seconds) is not "incomplete": there is
 * nothing it failed to download, and saying so on the first screen is a warning about nothing.
 */
const LEFT_KEY = "mandoob-warm-left:v2";
export function leftUndone(userId: string): boolean {
  try {
    return localStorage.getItem(`${LEFT_KEY}:${userId}`) === "1";
  } catch {
    return false;
  }
}

function setLeftUndone(userId: string, left: boolean): void {
  try {
    if (left) localStorage.setItem(`${LEFT_KEY}:${userId}`, "1");
    else localStorage.removeItem(`${LEFT_KEY}:${userId}`);
  } catch {
    // Not remembering it only hides the card until the next run says so again.
  }
}

/**
 * How long to wait before trying again after a run that did not fill the phone. The first try is
 * immediate, then it backs off: a link that dropped for a moment is back before the next try, and
 * one that is gone for an hour is not asked every few seconds.
 */
const RETRY_MS = [0, 15_000, 60_000, 300_000] as const;

interface WarmSchedule {
  qc: QueryClient;
  userId: string;
  timer: ReturnType<typeof setTimeout> | null;
  attempt: number;
}

let schedule: WarmSchedule | null = null;

/**
 * Where the next walk starts. A run that lost a step remembers it, so the retry carries on from
 * there instead of downloading the settings and the items again on every attempt — which on a 6 KB/s
 * link is most of the bandwidth it has.
 */
let resumeAt = 0;

/** For tests: the step the next walk will start from. */
export function resumeStep(): number {
  return resumeAt;
}

export function resetResume(): void {
  resumeAt = 0;
}

function linkIsUp(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

/**
 * Fills the phone on its own, wherever the app learns that the link is up: opening it, the network
 * coming back, a login, or a sync that just landed.
 *
 * The one-shot run this replaces asked once at startup and gave up silently when the app was opened
 * with no signal - which is how a rep opens it, in the street. He then found every list empty and a
 * line saying it needed the network once, with no way back except reopening the app. A run that
 * leaves something behind now comes back on its own until the lists are on the phone.
 */
export function scheduleWarmUp(qc: QueryClient, userId: string): void {
  if (!userId) return;
  schedule = { qc, userId, timer: schedule?.timer ?? null, attempt: schedule?.attempt ?? 0 };
  if (state.running) return;
  if (!needsAnyDownload(userId)) return;
  // **الناقص هو القوايم الثقيلة بس** ⇒ مفيش دورة كاملة تتعاد في كل فتحة وكل رجوع للتطبيق.
  // زرار التنزيل بيفضل في الكارت (`heavyMissing`)، والدورة الكاملة بتيجي لما يبقى فيه سبب حقيقي.
  if (heavyOnlyMissing(userId)) return;
  // Nothing to do while the link is down: the online listener calls back the moment it is up.
  if (!linkIsUp()) return;
  if (schedule.timer !== null) return;
  const delay = RETRY_MS[Math.min(schedule.attempt, RETRY_MS.length - 1)]!;
  schedule.timer = setTimeout(() => {
    void warmNow();
  }, delay);
}

async function warmNow(): Promise<void> {
  const current = schedule;
  if (!current) return;
  if (current.timer !== null) {
    clearTimeout(current.timer);
    current.timer = null;
  }
  if (state.running || !linkIsUp()) return;
  await startWarmUp(current.qc, current.userId);
  if (needsAnyDownload(current.userId)) {
    current.attempt += 1;
    scheduleWarmUp(current.qc, current.userId);
  } else {
    current.attempt = 0;
  }
}

/** Forgets a pending retry: the screen that asked is gone, or a test is done with it. */
export function stopWarmUpSchedule(): void {
  if (schedule?.timer != null) clearTimeout(schedule.timer);
  schedule = null;
}

if (typeof window !== "undefined") {
  // The fast path: the network came back. A WebView that misses this event is covered by the
  // retries above, so nothing depends on it arriving.
  window.addEventListener("online", () => {
    if (schedule) scheduleWarmUp(schedule.qc, schedule.userId);
  });
}

export function markWarmed(userId: string): void {
  try {
    localStorage.setItem(`${WARMED_KEY}:${userId}`, new Date().toISOString());
  } catch {
    // Not being able to remember it only means it runs again next start.
  }
}

/**
 * Fetches every list once, one at a time so the phone is not asked for ten requests at once.
 * A step that fails does not stop the rest: half the data on the device is worth more than none.
 */
export async function startWarmUp(
  qc: QueryClient,
  userId: string,
  /** He asked for it: run the heavy steps even on a weak link. */
  opts: { force?: boolean; from?: number; steps?: WarmStep[]; stepLimitMs?: number } = {},
): Promise<void> {
  if (state.running) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  setState({ ...IDLE, running: true });
  let failed = 0;
  const failedLabels: string[] = [];
  const failedSteps: Array<{ n: number; label: string }> = [];
  /** خطوات اتلغت (مش فشلت) — بتتعاد في الجولة الجاية، ومش بتتحسب فشل. */
  let cancelled = 0;
  let lastError: string | undefined;
  const traces: StepTrace[] = [];
  const finishedLabels: string[] = [];
  let deferred = 0;
  const steps = opts.steps ?? WARM_STEPS;
  /** سقف الخطوة الواحدة. بيتغيّر في التست بس، عشان الحارس ما ياخدش ٣ دقايق. */
  const limit = opts.stepLimitMs ?? STEP_LIMIT_MS;
  const slow = isSlowLink() && !opts.force;
  // Every read in this walk may take its time: the deadline a screen uses is far too short for a
  // page on a slow link, and losing it is what left the phone without a customer list.
  setDownloadMode(true);
  // الدورة بتقول مفاتيحها: التمديد بيهم بس، مش لكل قراءة في البرنامج.
  setWalkClient(qc);
  // A fresh count for this walk: the cap is about what this run puts on the phone.
  resetDownloadBudget();
  // What the link actually carries, once per run: the sizes in the plan for a slow connection are
  // estimates until a phone reports its own. Sizes and headers only, and it never blocks the walk.
  // القياس مش على مسار الفتح: كان بيبعت طلب ٢٠٠ صف بلا مهلة في أول كل دورة، قبل أي خطوة.
  if (!opts.steps) setTimeout(() => void probeDownloadStats(), PROBE_DELAY_MS);
  const startAt = opts.from ?? Math.max(resumeAt, opts.steps ? 0 : firstMissingStep());
  /**
   * One step, start to finish: drop a stale cache entry, download, and record a miss by name.
   *
   * Written as a function so the walk can run several of them at once. On a link where each request
   * carries seconds of waiting, one list after another made a first download take the better part of
   * an hour (29 steps, each waiting its turn); the lists do not depend on each other, so four at a
   * time is the same data in a quarter of the waiting.
   */
  const runStep = async (i: number): Promise<void> => {
    const step = steps[i]!;
    const startedAt = Date.now();
    const requestsBefore = downloadRequestCount();
    let stepFailed = false;
    // A big download on a weak link does not run while he is using the app: it never finishes, and
    // it takes the bandwidth of the screen he is on with it.
    //
    // وحتى على شبكة سريعة: القايمة الكبيرة ما بتشتغلش وهو بيتنقل. طلب واحد منها ٢٠ ميجا، وعلى
    // ٦ كيلو/ث بياكل الرابط كله دقايق — وده اللي بيخلي الشاشة الجديدة تستنى وراه. بنستنى سكون
    // حقيقي، ومحاولة كبيرة واحدة في المرة (قياس ١٨ ديسمبر: /rest/v1/invoices و
    // /rest/v1/invoice_items شغالين في كل نافذة تنقل).
    let releaseHeavy: (() => void) | null = null;
    if (step.heavy && !opts.force) {
      const quietFor = Date.now() - lastNavigationAt();
      // الشبكة البطيئة أو إنه بيستخدم البرنامج دلوقتي: التأجيل هنا مقصود ومكانه الدورة الجاية.
      if (slow || quietFor < HEAVY_QUIET_MS) {
        deferred += 1;
        setState({ ...state, done: state.done + 1 });
        return;
      }
      // خطوة ثقيلة واحدة في المرة — والتانية بتستنى دورها في نفس التشغيل بدل ما تتأجل وتضيع.
      const previous = heavyTurn;
      heavyTurn = new Promise<void>((resolve) => {
        releaseHeavy = resolve;
      });
      // دور محدود بوقت: لو الخطوة اللي قبله معلّقة (طلب ما بيرجعش)، ما نستناش للأبد — تتأجل
      // للدورة الجاية زي الأول. الانتظار بلا سقف معناه شريط تنزيل واقف للأبد.
      const gotTurn = await Promise.race([
        previous.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), HEAVY_TURN_WAIT_MS)),
      ]);
      if (!gotTurn) {
        // الدور اللي حجزته لنفسي لازم يتسلّم، وإلا اللي بعده يستنى للأبد على وعد محدش هيحلّه.
        (releaseHeavy as (() => void) | null)?.();
        deferred += 1;
        setState({ ...state, done: state.done + 1 });
        return;
      }
      heavyRunning += 1;
    }
    /**
     * **الدور لازم يتسلّم في كل طريق خروج** (٢٠ ديسمبر ٢٠٢٦). الخطوة الثقيلة اللي بتتأجل (سقف أو
     * ناقصة) كانت بتعمل `return` من غير ما تسلّم الدور، فـ`heavyTurn` يفضل معلّق والخطوة الثقيلة
     * اللي بعدها تستنى `HEAVY_TURN_WAIT_MS` = ٩٠ ثانية **في نفس الدورة**. على جهاز مينا: الفواتير
     * بتتأجل، فبنود الفواتير بتستنى ٩٠ ثانية قبل ما تبدأ — شريط تنزيل واقف من غير سبب.
     */
    const releaseTurn = () => {
      if (!releaseHeavy) return;
      heavyRunning = Math.max(0, heavyRunning - 1);
      const done = releaseHeavy;
      releaseHeavy = null;
      done();
    };
    setState({ ...state, label: step.label });
    // ensureQueryData hands back whatever is in the cache without asking the server (query-core
    // 5.x: it only prefetches when revalidateIfStale is set, and no screen sets it). A list read
    // with no link is in that cache as an empty answer, so the walk counted it as downloaded and
    // the phone stayed empty while every screen said it needed the network once. Dropping that
    // entry is what makes this step a real download; the copy on the device is untouched, so a
    // failed read still falls back to it.
    for (const key of step.covers?.length ? step.covers : [step.key]) {
      if (dropBeforeDownload(qc, key)) qc.removeQueries({ queryKey: [key] });
    }
    let cancelledStep = false;
    try {
      // A resumable step is bounded page by page instead: see the `resumable` note above.
      /**
       * **الخطوة اللي بتستنى للأبد بتوقف التنزيل كله** (٢٠ ديسمبر ٢٠٢٦): الخطوات القابلة للاستكمال
       * (`payments` · `invoices` · `invoice_items`) كانت بتشتغل **من غير أي مهلة** — كل صفحة ليها
       * ١٢٠ ثانية، وعدد الصفحات مفتوح، فطلب واحد بيرجع ببطء أو ما بيرجعش بيسيب الشريط واقف على
       * «١٣ من ٢٩» لربع ساعة. دلوقتي كل خطوة ليها سقف زي غيرها: اللي يعدّيه بيتأجل للدورة الجاية،
       * واللي نزل منها بيفضل على الجهاز (الخطوات دي بتستكمل من آخر صفحة).
       */
      /**
       * **الخطوة الثقيلة اللي بتعدّي السقف بتتأجل مش بتفشل** (٢٠ ديسمبر ٢٠٢٦): الفواتير ~٢٠ ميجا
       * على ٦ كيلو/ث، ما بتخلصش في ٣ دقايق. وهي قابلة للاستكمال أصلًا: بتقف عند السقف، اللي نزل
       * بيتحفظ، والدورة الجاية بتكمّل من آخر صفحة. عدّها «فشل» كان بيخلّي `complete` مستحيل،
       * والدورة تتعاد من أولها في كل فتحة.
       */
      let timedOut = false;
      /**
       * **المؤقّت بيتشال في `finally`** (٢٢ ديسمبر ٢٠٢٦، مراجعة المدفوعات #٧): الخطوة اللي بتخلص قبل
       * السقف كانت بتسيب مؤقّت شغال بيرفض وعد محدش بيستناه — وعد مرفوض بلا معالج، ومع كل خطوة
       * مؤقّت زيادة. بيتشال دلوقتي في كل الحالات.
       */
      await withStepDeadline(step.ensure(qc, userId), limit, step.key).catch((e: unknown) => {
        /**
         * **أي سقف على خطوة ثقيلة/قابلة للاستكمال = تأجيل، مش فشل** (٢٠ ديسمبر ٢٠٢٦): الخطوة نفسها
         * بترمي «invoices list did not finish downloading» لما تعدّي سقفها الداخلي، والشرط القديم
         * كان بيرصد رسالة «step timeout:» بس — فالفواتير كانت بتتحسب فشل، `complete` مستحيل،
         * والدورة تتعاد كل ٥ دقايق مع توست «ما نزلش».
         */
        const msg = String((e as Error)?.message ?? "");
        const capped = msg.startsWith("step timeout:") || /did not finish downloading/i.test(msg);
        const madeRequests = downloadRequestCount() > requestsBefore;
        if (capped && (step.heavy || step.resumable) && (madeRequests || step.heavy)) {
          timedOut = true;
          return;
        }
        throw e;
      });
      if (timedOut) {
        deferred += 1;
        setState({ ...state, done: state.done + 1, detail: "" });
        releaseTurn();
        return;
      }
      // A step that answered from the device copy, or with a substituted empty list, did not put
      // anything on the phone. Counting it as done is how the app ends up "filled" with nothing in
      // it, and how the next start never tries again: it has to count as a miss.
      /**
       * **نسخة على الجهاز مش «ناقصة»** (٢٠ ديسمبر ٢٠٢٦): كانت بتعدّها ناقصة (`fromDevice.has`)، وكل
       * شاشة مفتوحة بتحجز مستمع على نفس المفتاح ⇒ قراءة الدورة بتاخد نسخة الجهاز في ٢٠٠ مللي ⇒
       * «فشلت» ⇒ `complete` مستحيل ⇒ الدورة تتعاد كل فتحة وكل رجوع وكل ١٥/٦٠/٣٠٠ ثانية.
       */
      let missed = (step.covers ?? [step.key]).some((key) => isNotLoaded(key));
      // **خطوة ما بعتتش طلب أصلًا** (١٩ ديسمبر ٢٠٢٦): `ensureQueryData` بيرجّع اللي في الكاش من غير
      // ما يسأل السيرفر (زي ما هو مكتوب فوق بالحرف). فقايمة اتعلّمت «مش على الجهاز» — وده بيحصل في
      // أول لحظة من `withOfflineFallback` قبل الطلب — بتفضل معلّمة كده للأبد لو الشاشة مفتوحة
      // (فما ينفعش نمسح الكويري)، والخطوة تفشل كل مرة، و«جرّب تاني» ما بيفرقش حاجة. الشاشة نفسها
      // بتقول «مفيش طلب اتبعت» — وده بالظبط اللي بيحصل.
      // القاعدة الجديدة: لو الخطوة خلصت ومفيش أي طلب اتبعت فيها، بنعمل قراءة حقيقية مرة واحدة
      // (refetch) وبعدها بنحكم. خطوة من غير طلب مش خطوة ناجحة ولا فاشلة — هي خطوة ما حصلتش.
      if (missed && downloadRequestCount() === requestsBefore) {
        for (const key of step.covers?.length ? step.covers : [step.key]) {
          await qc.refetchQueries({ queryKey: [key], exact: true }).catch(() => undefined);
        }
        missed = (step.covers ?? [step.key]).some(
          (key) => isNotLoaded(key) || servedCopiesSnapshot().some((copy) => copy.key === key),
        );
      }
      if (missed) {
        /**
         * **الخطوة الثقيلة ما بتحسبش فشل** (٢٠ ديسمبر ٢٠٢٦): الفواتير/الأصناف ما بتخلصش في سقف الخطوة
         * على شبكته، وعدّها فشل بيخلّي `complete` مستحيل ⇒ الدورة تتعاد كل ٥ دقايق مع توست «ما نزلش».
         * بتتأجل، واللي نزل بيتحفظ، وزرار التنزيل بيفضل في الكارت (`heavyMissing`).
         */
        if (step.heavy) {
          deferred += 1;
          setState({ ...state, done: state.done + 1, detail: "" });
          releaseTurn();
          return;
        }
        failed += 1;
        stepFailed = true;
        failedLabels.push(step.label);
        failedSteps.push({ n: i + 1, label: step.label });
        if (!resumeAt || i < resumeAt) resumeAt = i;
      }
    } catch (e) {
      /**
       * **خطوة اتلغت مش خطوة فشلت** (١٩ ديسمبر ٢٠٢٦).
       *
       * الإلغاء (تنقّل، أو قراءة قفلت الرابط) كان بيتحسب فشل: التنزيل يقول «٨ خطوات فشلت» وهو
       * لسه ما حاولش، والخطوة تتسجل فاشلة في السجل اللي بيتبعت. الخطوة اللي اتلغت ما اتعملتش
       * أصلًا — بتتحسب «اتلغت وهتتعاد» وتفضل في `resumeAt` عشان الجولة الجاية تبدأ منها.
       */
      if (isCancellation(e) || isOfflineNow(e)) {
        cancelledStep = true;
        cancelled += 1;
        if (!resumeAt || i < resumeAt) resumeAt = i;
      } else {
        failed += 1;
        stepFailed = true;
        failedLabels.push(step.label);
        failedSteps.push({ n: i + 1, label: step.label });
        const err = e as { message?: string; code?: string; status?: number; details?: string } | null;
        const msg = [
          err?.status ? `HTTP ${err.status}` : null,
          err?.code ?? null,
          err?.message ?? (e instanceof Error ? e.message : String(e ?? "unknown")),
          err?.details ?? null,
        ]
          .filter(Boolean)
          .join(" — ");
        lastError = /cancel|abort/i.test(msg)
          ? `${msg} (اتلغى من جوه التطبيق — المصدر: ${lastAbortReason() ?? "غير مسجّل"})`
          : msg;
        if (!resumeAt || i < resumeAt) resumeAt = i;
      }
    }
    if (step.heavy && !opts.force) {
      // الدور بيتسلّم هنا: اللي مستني في الطابور بيكمّل.
      releaseTurn();
    }
    /**
     * **خطوة بصفر طلبات مش خطوة ناجحة** (١٩ ديسمبر ٢٠٢٦).
     *
     * السجل كان بيكتب `ok: true` على خطوة ما بعتتش ولا طلب (`products: ms=1, requests=0, ok=true`)
     * — سجل بيكدب، وده اللي خلّى عيب التنزيل مستخبي: الخطوات كلها «ناجحة» والشاشات فاضية.
     * دلوقتي: صفر طلبات ⇒ `ok: false` مع سبب مقروء، وأي خطأ HTTP بيتسجل بنصه في نفس السجل.
     */
    const stepRequests = downloadRequestCount() - requestsBefore;
    traces.push({
      key: step.key,
      label: step.label,
      ms: Date.now() - startedAt,
      requests: stepRequests,
      // صفر طلبات = مش نجاح (سجل ما يكدبش)، وخطوة اتلغت = مش نجاح كمان: الاتنين ليهم سبب مكتوب.
      ok: !stepFailed && stepRequests > 0 && !cancelledStep,
      ...(cancelledStep
        ? { note: "اتلغت — هتتعاد في الجولة الجاية" }
        : stepRequests === 0
          ? { note: "مفيش طلب اتبعت في الخطوة دي" }
          : {}),
      ...(lastError ? { error: lastError } : {}),
    });
    if (!stepFailed && !cancelledStep) finishedLabels.push(step.label);
    // Once the core lists are in, he can work: say so instead of leaving «بينزل» on the screen.
    const usableNow = !state.usable && CORE_KEYS.has(step.key) && !isNotLoaded(step.key) && !cancelledStep;
    setState({ ...state, done: state.done + 1, usable: state.usable || usableNow, detail: "", finishedLabels: [...finishedLabels] });
  };
  try {
    // Four at a time: enough to hide the waiting on each request, few enough that a 5 KB/s link is
    // not asked to carry four downloads of the same list at once.
    let next = startAt;
    const workers = Array.from({ length: Math.min(slow ? WARM_CONCURRENCY_SLOW : WARM_CONCURRENCY, Math.max(1, steps.length - startAt)) }, async () => {
      for (;;) {
        const i = next;
        next += 1;
        if (i >= steps.length) return;
        await runStep(i);
      }
    });
    await Promise.all(workers);
  } finally {
    // The screens go back to their own short deadline whatever happened here.
    setDownloadMode(false);
    setWalkClient(null);
  }
  // A run that lost a list is not a finished run, and neither is one that left the heavy downloads
  // for a better connection. Remembering either as finished is how a phone ends up with an empty app
  // and a fresh "last updated" line: the next start would never try again, and the copy on the
  // device sits at the hour of that run for good. Deferred counts, not only failed.
  /**
   * **الخطوة الثقيلة المؤجلة ما تخلّيش الجهاز «ناقص»** (٢٠ ديسمبر ٢٠٢٦): `deferred === 0` كانت شرط
   * الإكمال، والخطوات الثقيلة بتتأجل بالتصميم على شبكة بطيئة — فالدورة ما بتخلصش أبدًا، و
   * `markWarmed` ما بيتكتبش، والدورة تتعاد من أولها في كل فتحة. التأجيل قرار مش فشل.
   */
  const complete = failed === 0 && cancelled === 0;
  // الشريط بيتقفل هنا — قبل الحفظ على القرص.
  //
  // كان بيتقفل بعده: الحفظ الجماعي (flushOfflineCache) كان مستنًى قبل running: false، وهو
  // بتكتب نسخة الجهاز كلها في معاملة IndexedDB واحدة (عشرات الميجا على حساب مينا) ومفيش عليها مهلة.
  // النتيجة: الشريط بيقف على «29 من 29 — أصناف فواتير آخر سنة» دقايق أو للأبد، وmarkWarmed ما
  // بيتكتبش، والبرنامج بيفضل فاكر إنه محتاج تنزيل (مينا، 16 ديسمبر). كل قايمة بتتكتب على الجهاز
  // وقت نزولها (savePartialList / markListComplete)، فالحفظ الجماعي ده أمان إضافي مش شرط للعرض.
  setState({ ...state, running: false, label: "", failed, failedLabels, failedSteps, lastError, finishedLabels, deferred, finishedAt: Date.now() });
  if (complete) {
    markWarmed(userId);
    resumeAt = 0;
  }
  // Which list was slow, and how many reads it fired: kept on the device for the next look.
  saveStepTraces(traces.sort((a, b) => b.ms - a.ms));
  // **«ناقص» يعني كمان: القوايم الثقيلة مش على الجهاز.** `complete` بقى بيتخطى التأجيل (وهو صح)،
  // بس الكارت لازم يفضل يعرض زرار التنزيل طول ما الفواتير وأصنافها مش موجودة — الأرصدة والتقارير
  // كلها بتتحسب منها (٢٠ ديسمبر ٢٠٢٦).
  const heavyMissing = WARM_STEPS.some(
    (step) => step.heavy && stepRunsHere(step) && keysOf(step).some((key) => isNotLoaded(key)),
  );
  setLeftUndone(userId, !complete || heavyMissing);
  // الحفظ الجماعي بيكمّل في الخلفية، وما بيمنعش أي شاشة من الفتح.
  void flushOfflineCache(qc, userId).catch(() => undefined);
  // نفس شرط `complete`: خطوة اتلغت معناها إن حاجة ما نزلتش، والرسالة ما تقولش «نزلت».
  if (complete) toast.success(t("القوايم الأساسية نزلت على الموبايل — التطبيق هيشتغل من غير نت. تاريخ الفواتير لسه بينزل."));
  else if (failedLabels.length && !isLocalOnly())
    // Which list, by name: «الباقي هيكمل» alone hides a table that never landed.
    toast(
      t("ما نزلش: {list} — جرّب تاني لما الشبكة تبقى أحسن.", {
        list: failedSteps.map((f) => `الخطوة ${f.n} من ${WARM_STEPS.length} — ${f.label}`).join("، "),
      }),
    );
  /**
   * **رسالة التنزيل مرة واحدة في الجلسة** (٢٦ ديسمبر ٢٠٢٦): كانت بتطلع مع كل شاشة (الصور بتورّيها
   * فوق المحتوى في كل صفحة) — يعني بانر ثابت مش توست. دلوقتي: مرة واحدة، ٣ ثواني، وبعدها ما ترجعش
   * في نفس الجلسة.
   */
  /**
   * **فوق، مش تحت** (٢٦ ديسمبر ٢٠٢٦، مراجعة على نفس الباندل): التنبيه ده كان بيقعد في نص الشاشة
   * تحت ويغطي أزرار («طباعة» و«مشاركة» في السندات، وسطر «الاسم والرقم بيتحفظوا على الموبايل بس»
   * في نافذة أول فتح). مكانه فوق خلاص — مش بيغطي أي زرار في أي شاشة.
   */
  else if (noticeOnceThisSession()) toast(t("البيانات لسه بتنزل في الخلفية — تقدر تكمل عادي."), { duration: 3000, position: "top-center" });
}
