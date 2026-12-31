import { permissionAllowedOnDevice } from "./permissions-api";
import { runDeleteWithRetry } from "./delete-retry";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { settingsWithLock } from "@/lib/delete-pin";
import { supabase } from "@/integrations/supabase/client";
import { saveErrorKind, saveErrorMessage } from "./save-errors";
import { DOWNLOAD_CAP_BYTES, downloadBytesUsed, noteDownloadBytes, overDownloadCap } from "./download-stats";
import { storedUserId } from "./auth-session";
import { notePaymentDeleted } from "./db-write-through";
import { permissionStateOnDevice } from "./permissions-api";
import { computeRepScope, currentRepScope, filterRowsForRep, roleOnDevice, saveRoleOnDevice } from "./rep-scope";
import { warmLogo } from "./share";
import { effectiveLogoPath, shouldCarryOverLogo } from "./company-logo";
import { cairoDay } from "./cairo-time";
import { raiseNumberFloor } from "./invoice-numbers";
import { rememberPendingStockMovement, rememberStockLog } from "./stock-log-mirror";
import {
  FIGURE_WAIT_MS,
  NO_DEADLINE,
  copyIsFromAnotherEpoch,
  copyWasStaleAtStart,
  downloadModeOn,
  markNotLoaded,
  setDownloadMode,
  storedDataEpoch,
  isOfflineNow,
  markListLive,
  markListLoaded,
  markServedFromDevice,
  readLinesMirror,
  linesToken,
  readInvoiceDocuments,
  readEntriesWithPrefix,
  invoiceItemsFromDocuments,
  readOfflineEntry,
  readOfflineEntryStamped,
  readOfflineEntryAnyName,
  writeOfflineEntryAnyName,
  readSavedList,
  writeOfflineEntry,
  saveLinesFromQuery,
  withOfflineFallback,
  writeLinesMirror, clearNotLoaded, lastUserId, LOCAL_READ_MS, stripInvoiceLines } from "./offline-cache";
import { settingsEntryName } from "./offline-names";
import { yieldToUi } from "./sync-scheduler";
import { isOnline,
  InvoiceOfflineError,
  NEEDS_CONNECTION_PAGE,
  NETWORK_WAIT_MS,
  NeedsConnectionError,
  isNetworkFailure,
  withDeadline,
} from "./offline-errors";

/** اللي ناقص فعلًا لما شاشة التقارير ما تلاقيش بنود على الجهاز. */
const MISSING_LINES = "بنود الفواتير لسه ما وصلتش للجهاز — افتح الفاتورة تاني.";
import { balanceDisagreements, devicePartyBalances } from "./party-balances";
import { balancesOfParties, notePartiesRows, readAll } from "./read-all";
import { belowCostLines, countsAsDocument, lineTotalOf, salesBreakdown } from "./accounting";
import type { PartyBalancesRows } from "./accounting";
import { queueRevision, queuedUpdateFor, readQueue, type QueuedInvoice } from "./offline-queue";
import { pendingAsInvoices, pendingAsPayments } from "./pending";
import { currentUserId } from "./session";
import { clearResumeMarker, readResumeMarker, resumeFrom, writeResumeMarker } from "./resumable-list";
import { COMPANY_WIDE_BRANCH, clearCompleteMark, clearGateNote, countProvesCopyComplete, getCurrentDataVersion, markCovers, proofOutcome, readCompleteMark, saveCompleteMark, saveGateNote, setCurrentDataVersion } from "./list-completeness";
import type { ProofOutcome } from "./list-completeness";
import { activeBranchId, activeCompanyId, cacheScope } from "./scope";
import { scopeKey } from "./rep-scope";
import { formatMoney, invoiceNo, moneyWithCurrency, round2 } from "./format";
import { lineTotal } from "./line-total";
import { allowsOnDevice } from "./permission-gate";
import { t } from "./i18n";
import { docLinesByInvoice, unionInvoiceLines } from "./invoice-lines-union";
import type {
  ActivityEntry,
  Advance,
  AppNotification,
  AppSettings,
  Cheque,
  ExtraCharge,
  Expense,
  PaidPart,
  PriceList,
  PriceListPrice,
  MemberTarget,
  Order,
  ProductStock,
  Promotion,
  Quotation,
  StockTransfer,
  Visit,
  WantedItem,
  Invoice,
  InvoiceItem,
  InvoiceType,
  Party,
  PartyKind,
  Payment,
  Product,
  Warehouse,
  StockLog,
} from "./types";
import { EMPTY_SETTINGS } from "./types";
import { rememberedLock, rememberLock } from "./settings-fallback";
import { movementRow } from "./stock-movements";
import { readWrites, writeOrQueue } from "./write-queue";
import { normalizeArabicName } from "./arabic-name";
import { invoicesDelta, savedInvoices, stampDeltaMark } from "./delta-sync";
import { logBoundaryError } from "./boundary-log";
import { isLocalOnly, mayPush } from "./local-only";
import { upsertListPriceRow } from "./price-draft";
import { localOwnerTeam } from "./local-owner";
import { clearMissingDeviceCopy, rememberLocalInvoice } from "./invoice-cache";
import { readPendingSettings } from "./settings-sync";
import { applyOrderDone } from "./order-done";

/**
 * **القايمة = المحفوظ على الجهاز + الطابور** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع على vc316).
 *
 * في الوضع المحلي كان الفرع بيقرا مرآة `invoices` بس — ففاتورة اتعملت للتوّ (`L-CS-00011` · ٥٠٠)
 * موجودة في الطابور، والمرآة لسه ١٢ صف، والقايمة بتقول «٠ فاتورة النهاردة». والعلامة كانت بتتكتب
 * بعدد المرآة (١٢) فتأكد القفل. **الطابور جزء من البيانات، مش مرحلة انتقالية**: بيتحط في القايمة
 * قبل المحفوظ، والمكرر بالمعرّف بيتشال.
 */
export function withPendingRows<T extends { id: string }>(saved: T[], pending: T[]): T[] {
  const seen = new Set(saved.map((row) => row.id));
  return [...pending.filter((row) => !seen.has(row.id)), ...saved];
}

/** True when the database does not have a function yet (its SQL has not been run). */
function missingFunction(e: { code?: string | null; message?: string } | null | undefined): boolean {
  return (
    e?.code === "PGRST202" ||
    e?.code === "42883" ||
    /could not find the function|does not exist/i.test(e?.message ?? "")
  );
}

type TableName =
  "products" | "customers" | "suppliers" | "invoices" | "invoice_items" | "payments" | "expenses";

/** Reads every row (the data API returns at most 1000 rows per request). */
/**
 * How many rows a page asks for.
 *
 * A thousand rows is a fine page on a good link and an impossible one on a slow one: the read has a
 * deadline, and a page that cannot arrive inside it fails the whole list. Two hundred rows is a
 * page a 6 KB/s phone can finish, and the loop keeps asking until the server's own count is reached.
 */
export function downloadPageSize(slow = isSlowNetwork()): number {
  return slow ? 100 : 200;
}

/** The browser's own guess about the link. Missing means "no idea", which is treated as slow. */
export function isSlowNetwork(): boolean {
  try {
    const c = (navigator as unknown as { connection?: { effectiveType?: string; downlink?: number } }).connection;
    // **«مش عارف» معناها «بطيء»** (٢٠ ديسمبر ٢٠٢٦): التعليق فوق بيقول كده بالحرف، والكود كان بيرجّع
    // false — فـWebView من غير Network Information API كان بينزّل صفحات ٢٠٠ صف على ٦ كيلو/ث.
    if (!c) return true;
    if (c.effectiveType && /(^|-)2g$|slow-2g|3g/.test(c.effectiveType)) return true;
    if (typeof c.downlink === "number" && c.downlink > 0 && c.downlink < 0.2) return true;
    return false;
  } catch {
    return false;
  }
}

async function fetchAllRows<T>(
  table: TableName,
  select: string,
  order: string,
  ascending: boolean,
  signal?: AbortSignal,
  /**
   * Keep asking until the server's own count is reached.
   *
   * A list that stops short is the whole bug behind a wrong balance: 9,300 invoices arriving as
   * 9,000 is a number that looks complete. The count is one tiny answer, and the loop is bounded so
   * a server that keeps refusing cannot spin here forever.
   */
  untilCount = false,
): Promise<T[]> {
  const pageSize = downloadPageSize();
  const out: T[] = [];
  let expected = 0;
  if (untilCount) {
    const { count, error } = await supabase
      .from(table)
      .select("id", { count: "exact", head: true });
    if (error) throw error;
    expected = count ?? 0;
  }
  let shortTries = 0;
  for (let from = 0; ; from += pageSize) {
    // The screen gave up on this read, so the pages it has not asked for yet are not asked for.
    // أثناء التنزيل ممنوع نلغي القراءة لأن الشاشة اتغيّرت.
    if (signal?.aborted && !downloadModeOn()) throw new NeedsConnectionError();
    let page = supabase
      .from(table)
      .select(select)
      .order(order, { ascending })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (signal && !downloadModeOn()) page = page.abortSignal(signal);
    const { data, error } = await page;
    if (error) throw error;
    const rows = (data ?? []) as unknown as T[];
    // What this page weighed, so the download knows when it has reached the cap. The list pages
    // themselves are never cut: parties, items and invoice rows are what the app cannot work without.
    noteDownloadBytes(JSON.stringify(rows).length);
    out.push(...rows);
    // A page bigger than the page size means the answer was not paginated at all: everything is in
    // hand, and asking again would only append the same rows for ever.
    if (rows.length > pageSize) break;
    if (rows.length < pageSize) {
      if (!untilCount || out.length >= expected || shortTries >= 3) break;
      // The page came back short before the server's count: ask again from where this list ends.
      shortTries += 1;
      from = out.length - pageSize;
      continue;
    }
  }
  return out;
}

/**
 * The columns the phone keeps for the invoices it will read with no signal.
 *
 * `select *` sent the plumbing as well: who created the row, which company, the device session.
 * On a 6 KB/s link that is ٣٤ ميجا of JSON for Mena's account instead of ~٢٠, and it is the same
 * row copied four times over. Everything a screen or a print reads stays here (notes, the payment
 * split, the phone on the paper, extra charges, whether stock was applied); only the columns no
 * device code ever reads are gone.
 */
/**
 * نطاق الشاشة دلوقتي: الدور من مفتاحه على الجهاز، ولو مش موجود من نسخة «الفريق» اللي على الجهاز.
 * دي قراءة من الجهاز — مفيش أي انتظار شبكة. (المنع الافتراضي في `computeRepScope` هو اللي بيحمي
 * أول شاشة قبل ما الدور يتعرف.)
 */
async function repScopeNow() {
  const userId = storedUserId();
  // نفس قاعدة `currentRepScope`: الشركة ذات المستخدم الواحد مالهاش نطاق مندوب.
  if (isLocalOnly()) return { filtering: false, userId };
  let role = roleOnDevice(userId);
  if (!role && userId) {
    const team = await readOfflineEntry<{ me?: { role?: string | null } | null }>("team", userId).catch(() => undefined);
    const fromCopy = team?.me?.role ?? null;
    if (fromCopy) {
      saveRoleOnDevice(userId, fromCopy);
      role = fromCopy;
    }
  }
  return computeRepScope(role, userId);
}

export const INVOICE_DOWNLOAD_COLS =
  // `created_by` اتضاف في P57: فلتر المندوب على نسخة الجهاز بيقراه. ٣٦ بايت في الصف.
  // `branch_id` اتضاف في P60: تسوية المندوب وأداء المناديب بيتحسبوا على الجهاز من المستندات المحفوظة،
  // ومن غير فرع الفاتورة ما ينفعش نفلتر على الفرع. عمود صغير على كل صف.
    // `discount_kind`/`discount_pct`: الشاشة بتكتبهم والقاعدة بتخزنهم، وكانوا ناقصين من أعمدة التنزيل —
  // ففاتورة بخصم نسبة ترجع من نسخة الجهاز «مبلغ»، وتعديل الكمية يحسب الخصم غلط (١٨ ديسمبر ٢٠٢٦).
    // **`refund_kind`/`refund_cash`** (١٩ ديسمبر ٢٠٢٦): المرتجع بيقول فلوسه رجعت إزاي، والكاش اللي اترد
  // قبل كده على نفس الفاتورة الأصلية بيتخصم من المتاح. وكانوا ناقصين من أعمدة التنزيل — فالمعاينة
  // كانت بتقرا الكاش السابق **صفر**: مرتجع كاش ١٠٠ بعد مرتجع كاش ١٠٠ تاني على أصل مدفوع ١٢٠،
  // القاعدة بترجّع ٢٠ والنسخة المحلية بتقول ١٠٠ (فرق ٨٠).
  "id,number,created_at,invoice_type,party_id,party_name,party_phone,subtotal,discount,discount_kind,discount_pct,extra_total,extra_charges,total,paid_amount,paid_parts,refund_kind,refund_cash,notes,ref_invoice_id,stock_applied,warehouse_id,company_id,created_by,branch_id";
/**
 * The line, as the phone needs it: what the paper prints, what the profit is counted from, and what
 * ties it to its invoice and product. `promo_id/kind` and `created_at` (the invoice carries the date)
 * are not read on the device, and together they were ١.١ ميجا of a ١٤ ميجا download.
 */
export const ITEM_DOWNLOAD_COLS =
  // **`unit_factor` لازم**: كل `documentProfit` و`productMovements` بيقروا `unit_factor`؛ من غيره
  // بيرجع ١ لكل سطر — فصنف الكرتونة ١٢ كان بيطلع «مباع ٦» بدل ٧٢ و«رصيد أول ٧٨» بدل ١٤٤، على
  // الشاشات والتقارير **أونلاين وأوفلاين** (المرايا بتستخدم نفس الأعمدة). بايت واحد في الصف.
  /**
   * **`promo_kind` و`promo_name` لازمين** (٢٢ ديسمبر ٢٠٢٦): `accounting.ts` بيقرا `promo_kind === "bonus"`
   * و`promo_name` عشان يحسب «بونص مجاني» و«خصم عرض»، والعمودين ما كانوش بينزلوا خالص — فالأرقام دي
   * كانت **صفر على طول** أونلاين وأوفلاين، وبتتعرض على الشاشة والورق. بايتين في الصف أغلى من تقرير
   * أرباح غلط.
   */
  "id,invoice_id,product_id,product_name,qty,price,total,discount,unit,unit_cost,promo_discount,promo_kind,promo_name,unit_factor";
export const PRODUCT_DOWNLOAD_COLS =
  "id,name,code,category_id,unit,unit2_name,unit2_factor,unit2_price,sale_price,cost_price,qty,min_qty,stopped_at,created_at";

export const productsQuery = () =>
  queryOptions({
    queryKey: ["products"],
    queryFn: async () => {
      /**
       * **التكلفة ما تنزلش على جهاز من غير ما يكون مسموح له بيها.**
       *
       * `purchase_cost` معرّفة في القاعدة (`20261219210000`)، و`productsQuery` كانت بتنزّل
       * `cost_price` لكل دور — فالصندوق كان مفتوح على الورق ومقفول في الجدول. دلوقتي العمود ما
       * بيتطلبش أصلًا من السيرفر لغير المسموح له: مش نسخة مخبّية، ولا نسخة تتقري بعدين.
       *
       * والأرباح بتقرا من نفس البيانات: من غير تكلفة، `lineHasCost` بترجّع false وكل بند بيتحسب
       * «من غير تكلفة»، فالشاشة تقول **«مش معروف»** — مش صفر (وصفر = ربح كامل، وهو رقم غلط).
       */
      const uid = await currentUserId().catch(() => null);
      /**
       * **الشركة ذات المستخدم الواحد: الأصناف من الجهاز، مفيش قراءة على السيرفر** (٢٠ ديسمبر ٢٠٢٦).
       * الشاشة اللي بتقرا الأصناف كانت بتستنى قراءة السيرفر (و`useProductsWithPending` بتعلّق الشاشة
       * لحد ما ترجع) — فشاشة الفاتورة الجديدة كانت بتجمّد في إيد مينا وهو بيكتب اسم الصنف.
       */
      // **`!mayPush()` مش `isLocalOnly()`** (٢٥ ديسمبر ٢٠٢٦، vc274): الوضع ممكن يكون `unknown`،
      // فالأصناف كانت بتتقرا من السيرفر (فاضي على الجهاز) — وقايمة الأسعار ترد «مفيش صنف بالاسم ده»
      // لأي صنف موجود. نفس القاعدة اللي اتصلحت في شاشات الأرصدة.
      if (productsFromDevice(uid, mayPush())) {
        /**
         * **`readAll` مش `readOfflineEntry`** (٢٥ ديسمبر ٢٠٢٦، vc275): النسخة المحفوظة على الجهاز
         * ما فيهاش الأصناف اللي لسه في الطابور — فصنف اتعمل على الجهاز في نفس الجلسة كان ظاهر في
         * شاشة الأصناف وغايب عن قوائم الأسعار (النافذة فاضية والرسالة «مفيش صنف بالاسم ده» قبل أي
         * كتابة). `readAll("products")` بتدمج المحفوظ مع كتابات الطابور.
         */
        const local = (await readAll("products").catch(() => [])) as Product[];
        return Array.isArray(local) ? local : [];
      }
      const owner = roleOnDevice(uid) === "owner";
      /**
       * **مصدر الصلاحية الحيّ** (٢٢ ديسمبر ٢٠٢٦): `allowsOnDevice` كانت بتقرا كاش
       * (`permissions-v1:`) محدش بيكتبه — فكل مستخدم مش مالك كان بيتحرم من التكلفة، والأرباح تطلع
       * «مش معروف». `permissionAllowedOnDevice` بتقرا اللي `refreshMyPermissions` بيكتبه فعلًا
       * وبتحسب الدور كمان.
       */
      const allowed = owner || permissionAllowedOnDevice(uid, "purchase_cost");
      const cols = (allowed
        ? PRODUCT_DOWNLOAD_COLS
        : PRODUCT_DOWNLOAD_COLS.split(",")
            .filter((c) => c !== "cost_price")
            .join(",")) as typeof PRODUCT_DOWNLOAD_COLS;
      // **التكلفة بتتقرا من `products_with_cost`** (١٩ ديسمبر ٢٠٢٦): عمود `products.cost_price` مسحوب
      // من المستخدمين (`20261219450000`)، والـview هي الباب الوحيد — وبتفلتر جوه على المالك/المدير
      // وعلى شركة المستدعي. اللي مش مسموح له ما بيطلبش العمود أصلًا، فبيقرا من `products` عادي.
      return withOfflineFallback(
        "products",
        (signal) =>
          fetchAllRows<Product>(
            // الـview مش في الأنواع المولّدة (اتعملت في ميجريشن)، والقراءة منه بنفس شكل الجدول.
            (allowed ? "products_with_cost" : "products") as unknown as TableName,
            cols,
            "name",
            true,
            signal,
          ),
        [] as Product[],
      );
    },
  });

export type ProductCategory = { id: string; company_id: string; name: string; created_at: string };

export const categoriesQuery = () =>
  queryOptions({
    queryKey: ["product_categories"],
    queryFn: () =>
      withOfflineFallback(
        "product_categories" as never,
        async () => {
          // الجدول ده جديد: لو الـ SQL لسه ما اتشغّلش على القاعدة، الشاشة تفضل شغالة من غير أقسام
          // بدل ما تقع. أول ما الجدول يتعمل، الأقسام تظهر لوحدها.
          try {
            return await fetchAllRows<ProductCategory>("product_categories" as unknown as TableName, "*", "name", true);
          } catch {
            return [] as ProductCategory[];
          }
        },
        [] as ProductCategory[],
      ),
  });

/**
 * The role that decides whether the company-wide opening balance is shown. Read once and kept for a
 * minute: it was read on every customer-list fetch, as a second and third round trip after the rows
 * had already arrived, and the invoice screen waited for them before it could show a single name.
 */
let roleCache: { at: number; role: string | null } | null = null;
const ROLE_TTL_MS = 60_000;
/** How long the role read may hold the customer list: past this it answers «not known» instead. */
const ROLE_WAIT_MS = 5_000;

async function myRole(): Promise<string | null> {
  if (roleCache && Date.now() - roleCache.at < ROLE_TTL_MS) return roleCache.role;
  // The signed-in id is on the device already. It used to come from `auth.getUser()`, a network
  // call with no deadline, and the customer list was read in a Promise.all with it: on a weak link
  // that one call could hang the whole list for ever, so the products landed and the customers never
  // did (Mena, 14 December 2026: prices from the device copy, «قائمة العملاء لسه مش على الموبايل»).
  const userId = storedUserId();
  if (!userId) return null;
  // Still a request, but it can no longer hold the list hostage: the role decides whether the opening
  // balance is shown, and «we do not know the role yet» is a safe answer. The list itself is read in
  // the same Promise.all, so anything unbounded here is a list that never lands.
  const read = (async () => {
    const { data: me } = await (supabase.from as unknown as (t: string) => any)("company_members")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle();
    return (me?.role as string | undefined) ?? null;
  })();
  const role = await Promise.race([
    read.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ROLE_WAIT_MS)),
  ]);
  roleCache = { at: Date.now(), role };
  return role;
}

/** Forgets the cached role. For tests, and for a sign-out that changes who is signed in. */
export function resetRoleCache(): void {
  roleCache = null;
}

/**
 * The columns a party row is read for: the name on the invoice, the phone on the paper, the opening
 * balance of the account. `select *` also carried the plumbing nobody reads.
 */
export const PARTY_DOWNLOAD_COLS =
  "id,name,phone,address,code,opening_balance,credit_limit,price_list_id,active,created_at";

/** الأعمدة اللي كل جدول أطراف لازم يكون فيها. لو عمود زيادة مش موجود، بنقرا بالأساسيات. */
export const PARTY_BASE_COLS = "id,name,phone,address,code,opening_balance,created_at";

/**
 * أعمدة `customers` و`suppliers` مش زي بعض: `credit_limit` موجود على العملاء بس.
 * طلبه للموردين بيرجّع `42703` كل مرة، والقراءة بتتعافى بعدها — يعني طلب فاشل في كل تنزيل.
 * (١٩ ديسمبر ٢٠٢٦)
 */
export function partyColumns(kind: "customers" | "suppliers"): string {
  if (kind === "customers") return PARTY_DOWNLOAD_COLS;
  return PARTY_DOWNLOAD_COLS.split(",")
    .filter((c) => c !== "credit_limit")
    .join(",");
}

/** خطأ عمود مش موجود (PostgREST): الجدول مش عليه العمود ده، مش الشبكة. */
function isMissingColumn(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  return (
    err?.code === "42703" ||
    err?.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(String(err?.message ?? e ?? ""))
  );
}

/** تاريخ ISO من قيمة مش مضمونة — بترجّع النهاردة بدل ما ترمي. */
function safeIso(value: unknown): string {
  const d = new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export const partiesQuery = (kind: PartyKind) =>
  queryOptions({
    queryKey: [kind],
    // A name list does not change between two invoices: a rep opens ten invoices in a minute and the
    // list was re-downloaded for every one of them. لكن خمس دقايق خلّت العميل الجديد اللي اتعمل جوه
    // `save_invoice` غايب عن «العملاء» لحد ما المدة تخلص — وحتى reload ما بيساعدش، لأن وقت الحفظ
    // بيسافر مع النسخة. القاعدة: أونلاين السيرفر الأول (٣٠ ثانية زي باقي البرنامج)، والنسخة
    // المحفوظة للقراءة الأوفلاين بس (مني، 15 ديسمبر 2026).
    staleTime: 30_000,
    /**
     * **الطرفين من الجهاز في الوضع المحلي، ومفيش إعادة محاولة** (٢٢ ديسمبر ٢٠٢٦): شاشة الفاتورة
     * بتفتح القايمتين، وكل واحدة كانت بتروح للسيرفر الأول بـ`retry: 3` — دقيقة انتظار قبل ما ترسم.
     */
    retry: false,
    queryFn: async () => {
      const uid = storedUserId();
      // «مش عارف» زي «محلي»: القايمة من الجهاز، مفيش طلب شبكة على جهاز مالوش سيرفر.
      if (uid && !mayPush()) {
        const local = await readOfflineEntry<Party[]>(kind, uid).catch(() => undefined);
        const saved = Array.isArray(local) ? local : [];
        /**
         * **الأطراف اللي في الطابور جزء من القايمة** (٢٤ ديسمبر ٢٠٢٦، vc265): الطرف اللي بيتعمل
         * على الجهاز بيتكتب في `owrites-v1` بس (مفيش سيرفر يفرّغه)، والمدخل المحفوظ بيفضل فاضي.
         * القراءة كانت بترجّع المدخل وحده ⇒ الشاشة تعرض من `usePartiesWithPending`، لكن **أي حد
         * بياخد صفوف الأطراف من هنا** (رصيد الفاتورة، الورق، خريطة الأرصدة) يشوف صفر — والافتتاحي
         * يختفي أول ما يبقى للطرف مستند.
         */
        const queued = new Map<string, Party>();
        for (const w of readWrites(uid)) {
          if (w?.op !== "party" || !w.args) continue;
          if (w.args.kind !== kind) continue;
          const id = w.args.id ?? w.clientId;
          if (!id) continue;
          queued.set(String(id), {
            ...((w.args.payload ?? {}) as object),
            id: String(id),
            clientId: w.clientId,
            qid: w.qid,
            party_type: kind === "suppliers" ? "supplier" : "customer",
            // تاريخ مش صالح كان بيرمي `RangeError` جوه `partiesQuery` (suspense) ⇒ **شاشة بيضاء**
            // على أي جهاز فيه كتابة طابور قديمة. التاريخ هنا للعرض بس، والقيمة الغلط تتكتب النهاردة.
            created_at: safeIso(w.createdAt),
          } as unknown as Party);
        }
        const rows = [...saved.filter((r) => !queued.has(String(r?.id ?? ""))), ...queued.values()];
        notePartiesRows(kind, rows);
        return rows;
      }
      return withOfflineFallback(
        kind,
        async (signal) => {
          // **`credit_limit` على العملاء بس** (١٩ ديسمبر ٢٠٢٦): الجدول `suppliers` ما فيهوش العمود،
          // والقايمة كانت بتطلبه للاتنين — فكل قراءة موردين بتروح في طلب فاشل (`42703`) وبعدها
          // تعافى بـ`PARTY_BASE_COLS`. طلب فاشل كل مرة، و`select` تاني صريح بنفس العمود هيبقى ٤٠٠
          // صامت. دلوقتي الأعمدة بتتبني حسب النوع: العملاء بكل الأعمدة، والموردين من غير
          // `credit_limit` — وهو فعلًا مش موجود ومش مستخدم في أي حساب مورد.
          const partyCols = partyColumns(kind);
          // القايمة دي صغيرة (٢٠٥ عميل و١٠ موردين في حساب مينا) وبتفتح في الشارع: لو التنزيل
          // الكامل بطيء، بنجيبها بقراءة واحدة خفيفة بدل ما الشاشة تفضل «لسه مش متحمّلة» ورا
          // تنزيل الفواتير. اللي بييجي بالقراءة دي بيتحفظ كنسخة ناقصة (windowed) فما بيمنحش
          // ثقة في الأرصدة — بيخلي الشاشة تفتح بس.
          const light = async (): Promise<Party[] | null> => {
            for (const cols of [partyCols, PARTY_BASE_COLS]) {
              const { data, error } = await supabase
                .from(kind)
                .select(cols)
                .order("name", { ascending: true })
                .limit(1000);
              if (!error) return (data ?? []) as unknown as Party[];
              if (!isMissingColumn(error)) return null;
            }
            return null;
          };
          // The rows and the role are read together, not one after the other.
          const [rows, role] = await Promise.all([
            fetchAllRows<Party>(kind, partyCols, "name", true, signal)
              .catch(async (e) => {
                // عمود مش موجود في الجدول ده (الموردين مش زي العملاء): بنقرا الأساسيات بدل ما
                // الخطوة تفشل كلها. ده اللي كان بيخلّي «الموردين» هي الخطوة الوحيدة الفاشلة.
                if (!isMissingColumn(e)) throw e;
                return await fetchAllRows<Party>(kind, PARTY_BASE_COLS, "name", true, signal);
              })
              .catch(async (e) => {
              const quick = await light().catch(() => null);
              if (quick && quick.length > 0) return quick;
              throw e;
            }),
            myRole().catch(() => null),
          ]);
          /**
           * **الافتتاحي ما يتصفّرش للمندوب** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc248).
           *
           * كان بيتصفّر عشان «الافتتاحي رقم على صف العميل المشترك مش من شغل المندوب». لكن الكشف
           * بيعرضه (٥١٨)، والقايمة كانت بتقول ١٨ — نفس العميل برقمين في نفس البرنامج، والفرق ٥٠٠
           * من فلوسه. القاعدة اللي مينا طالبها: رقم واحد للحساب في كل شاشة. حد الائتمان بيفضل
           * مخفي (ده سياسة الشركة مش رصيد العميل).
           */
          const shown = role !== "rep" ? rows : rows.map((r) => ({ ...r, credit_limit: 0 }));
          // نفس الصفوف اللي الشاشة بتشوفها — الحساب بياخدها بدل النسخة المحفوظة (عيب ٣٥٠).
          notePartiesRows(kind, shown);
          return shown;
        },
        [] as Party[],
      );
    },
  });

/**
 * Invoice HEADERS only. This is what the app loads on start: with 10k invoices, adding
 * every invoice's lines here made the initial download tens of MB. Screens that need
 * lines fetch them on demand (invoiceItemsQuery / invoicesFullQuery / partyItemsQuery).
 */
export type InvoiceLookupRow = {
  id: string;
  number: string | null;
  party_name: string | null;
  total: number;
  invoice_type: InvoiceType;
  created_at: string;
};

/**
 * بحث عن فاتورة قديمة برقمها على السيرفر مباشرة.
 *
 * قايمة الفواتير الكاملة (١٠ آلاف صف) ممكن تكون لسه ما وصلتش أو إن الكاش هو اللي رد، فالنافذة
 * كانت بتقول «لا توجد فواتير سابقة» لفاتورة موجودة. ده بيسأل القاعدة نفسها بالرقم.
 */
export async function searchInvoicesByNumber(q: string, isPurchase: boolean): Promise<InvoiceLookupRow[]> {
  const text = q.trim();
  if (text.length < 2) return [];
  const wanted: InvoiceType[] = isPurchase ? ["purchase"] : ["cash_sale", "credit_sale"];
  const { data, error } = await supabase
    .from("invoices")
    .select("id, number, party_name, total, invoice_type, created_at")
    .in("invoice_type", wanted as never)
    .ilike("number", `%${text}%`)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data ?? []) as unknown as InvoiceLookupRow[];
}


/**
 * علامة «القايمة كاملة» من نفس محاولة التحميل اللي عدّت شرط عدد صفوف السيرفر.
 * بتتحفظ مع القايمة والشركة والفرع ونسخة البيانات، فأي نقص بعدها بيمسحها (noteFetchResult).
 */
function markListComplete(list: "invoices" | "payments", rows: number): void {
  try {
    const userId = storedUserId();
    if (!userId) return;
    saveCompleteMark(userId, {
      list,
      companyId: activeCompanyId() ?? "",
      // القوايم بتتنزّل للشركة كلها، فالعلامة بتتكتب بنفس النطاق — مش بفرع الشاشة.
      branchId: COMPANY_WIDE_BRANCH,
      dataVersion: getCurrentDataVersion(),
      rows,
      windowed: false,
      at: Date.now(),
    });
  } catch {
    /* العلامة للعرض؛ فشل كتابتها ما يوقفش تحميل */
  }
}

/**
 * القايمة اللي على الجهاز كاملة، والدليل سؤال صغير للسيرفر: عدّاده بيطابق عدد الصفوف المحفوظة.
 *
 * الجهاز اللي اتحدّث من نسخة قديمة عنده القوايم كاملة بس مفيش علامة (النسخة القديمة ما كانتش
 * بتكتبها). من غير السؤال ده كان لازم ينزّل القوايم كلها تاني — على شبكة الموبايل ده يعني دقايق
 * من «الرصيد غير متاح» في كل صف. العدّاد سؤال واحد رخيص، والنسخة لازم تكون من نفس نسخة البيانات،
 * فأي تغيير في البيانات بيرجّع الشك ويمنع العلامة.
 */
/**
 * هل المستندات اللي على الجهاز بتطلّع نفس أرصدة السيرفر لكل طرف؟
 *
 * ده الفحص اللي بيمنع اعتماد محتوى قديم لما العدد يبقى زي ما هو: لو فاتورة اتعدّلت أو سند اتشال
 * واتحط غيره، العدّاد ما بيتغيّرش، لكن رصيد الطرف بيتغيّر — والفرق ده هو الدليل إن النسخة قديمة.
 * بيرجع false لو أي حاجة مش مقروءة: ما فيش دليل، ما فيش رقم.
 */
async function copyMatchesServerBalances(): Promise<{ outcome: ProofOutcome; note: string }> {
  try {
    const [invoices, payments, customers, suppliers] = await Promise.all([
      readSavedList<Invoice>("invoices"),
      readSavedList<Payment>("payments"),
      readSavedList<Party>("customers"),
      readSavedList<Party>("suppliers"),
    ]);
    if (!invoices || !payments || !customers || !suppliers) {
      return { outcome: "unknown", note: "القوايم المحفوظة على الجهاز مش مقروءة" };
    }
    // نداء من غير سقف زمني على شبكة الموبايل ممكن يعلّق للأبد؛ التحقق بيرجع «مش عارف» بدل ما يعلّق
    // وبدل ما يمسح دليل التنزيل. المهلة مش حكم على البيانات.
    const ask = async (fn: string) => {
      const call = supabase.rpc(fn as never);
      const timed = await Promise.race([
        call,
        new Promise<{ data: null; error: { message: string } }>((r) =>
          setTimeout(() => r({ data: null, error: { message: "timeout" } }), 8000),
        ),
      ]);
      return timed as { data: unknown; error: { message: string; code?: string | null } | null };
    };
    // نفس مصدر الشاشة: `party_balances_full` بتحسب الرصيد الافتتاحي زي ما الجهاز بيحسبه. الدالة
    // القديمة `party_balances` من غير الافتتاحي، فمقارنتها بالجهاز كانت بتفشل لأي طرف عنده افتتاحي.
    let answer = await ask("party_balances_full");
    let serverIncludesOpening = true;
    if (answer.error && missingFunction(answer.error)) {
      answer = await ask("party_balances");
      serverIncludesOpening = false;
    }
    const { data, error } = answer;
    const rows = (Array.isArray(data) ? data : []) as Array<{ party_type: string; party_id: string; balance: number }>;
    const serverRows = rows.map((r) => ({
      party_type: r.party_type === "supplier" ? "supplier" : "customer",
      party_id: r.party_id,
      balance: Number(r.balance) || 0,
    }));
    /**
     * **المقارنة من نفس مصدر العرض** (٢٧ ديسمبر ٢٠٢٧): كانت بتقرا `readSavedList("invoices")` — قايمة
     * ممكن تكون صفحة واحدة أو نسخة قديمة — وتحسب منها رصيد الطرف. قياس على دامب مينا: نفس العميل،
     * قايمة كاملة = ١٨٠، آخر ٩ صفوف = **−٤٧٬٤٢٠**. فالمقارنة كانت بتحكم على النسخة برقم من قايمة
     * مبتورة. القاعدة: كل رصيد في البرنامج من `balancesOfParties()` — نفس اللي الشاشات بتعرضه.
     */
    const device = await balancesOfParties();
    void serverIncludesOpening;
    const diffs = Array.isArray(data) ? balanceDisagreements(device, serverRows) : [];
    const outcome = proofOutcome({ error, data, disagreements: diffs.length });
    const first = diffs[0];
    // السبب بيتكتب بأرقام: عدد صفوف الجهاز، عدد صفوف السيرفر، وعدد الأطراف اللي فيها فرق — عشان
    // الشاشة تقول لمينا (ولينا) الناقص بالظبط بدل «غير متاح» وبس.
    const counts = `صفوف الجهاز: ${invoices.length} فاتورة و${payments.length} سند · السيرفر: ${rows.length} طرف`;
    return {
      outcome,
      note:
        outcome === "mismatch" && first
          ? `أرصدة الجهاز مش زي السيرفر في ${diffs.length} طرف — أول فرق ${first.partyType === "supplier" ? "مورد" : "عميل"} ${first.partyId}: الجهاز ${first.device} والسيرفر ${first.server} · ${counts}`
          : outcome === "unknown"
            ? `السيرفر ما ردّش على مقارنة الأرصدة (مهلة أو شبكة) · ${counts}`
            : "",
    };
  } catch {
    return { outcome: "unknown", note: "مقارنة الأرصدة ما اتعملتش (خطأ غير متوقع)" };
  }
}

/** نسخة البيانات اللي التطبيق شايفها، أو فاضي لو السيرفر ما ردّش في الوقت ده. */
async function waitForDataVersion(waitMs: number): Promise<string> {
  const until = Date.now() + waitMs;
  for (;;) {
    const v = getCurrentDataVersion();
    if (v) return v;
    if (Date.now() >= until) return "";
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * عدد المستندات اللي على الموبايل ولسه ما اترفعت (طابور الفواتير + طابور الكتابة).
 *
 * بيستخدم في التحقق من اكتمال النسخة: المستندات دي بتغيّر رصيد الجهاز ومش موجودة على السيرفر،
 * فالفرق بينهم وبين السيرفر متوقّع ومش دليل على نسخة ناقصة.
 */
function pendingDocumentsOnDevice(userId: string): number {
  try {
    const queue = readQueue(userId).filter((q) => q.kind !== "update");
    const writes = readWrites(userId).filter((w) => w.op !== "invoice_delete" && w.op !== "payment_update");
    return queue.length + writes.length;
  } catch {
    return 0;
  }
}

async function confirmStoredCopy(list: "invoices" | "payments", rows: number): Promise<void> {
  try {
    const userId = storedUserId();
    if (!userId) return;
    // نسخة البيانات بتوصل من السيرفر بعد الكويري بمظة: العدّاد من غيرها مش دليل، فبنستناها
    // شوية بدل ما نكتب علامة بلا نسخة ونحرق فرصة الأرقام تظهر.
    // كويري نسخة البيانات ممكن يكون محفوظ وطازج فما بيشتغلش، والقيمة في الجلسة تفضل فاضية.
    // في الحالة دي بنستخدم البصمة المحفوظة على الجهاز — نفس اللي اتحقق منها في أول التشغيل.
    /**
     * **في الوضع المحلي الجهاز هو الأصل** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307: جهاز نضيف فاضي بيقول
     * «غير متاح» بدل صفر). نسخة البيانات بتيجي من السيرفر، ومفيش سيرفر — فالمارك ماكانش بيتكتب
     * أبدًا، وكل الإجماليات تفضل «غير متاح» على جهاز مافيهوش ولا مستند. صفر هو صفر.
     */
    const dataVersion =
      (await waitForDataVersion(3000)) || (storedDataEpoch(userId) ?? "") || (isLocalOnly() ? "local" : "");
    if (!dataVersion) return;
    const scope = {
      list,
      companyId: activeCompanyId() ?? "",
      // نفس نطاق البيانات اللي القايمتين اتنزّلوا عليه: الشركة كلها.
      branchId: COMPANY_WIDE_BRANCH,
      dataVersion,
      rows,
    };
    if (markCovers(readCompleteMark(userId, list), scope)) return;
    if (copyIsFromAnotherEpoch(userId, scope.dataVersion)) return;
    // النسخة دي كانت من نسخة بيانات تانية في أول التشغيل: العدّاد لوحده مش دليل.
    if (copyWasStaleAtStart()) return;
    const { count, error } = await supabase
      .from(list)
      .select("id", { count: "exact", head: true });
    if (error) return;
    if (!countProvesCopyComplete({ rows, serverCount: count ?? null, dataVersion: scope.dataVersion, scopeMatches: !copyIsFromAnotherEpoch(userId, scope.dataVersion), windowed: false })) {
      clearCompleteMark(userId, list);
      return;
    }
    // العدّاد لوحده ما يكفيش: تعديل فاتورة أو سند بيسيب العدد زي ما هو والمحتوى مختلف. الحكم
    // الأخير أرصدة السيرفر لكل طرف مقابل أرصدة نفس المستندات اللي على الجهاز — أي فرق معناه إن
    // اللي على الجهاز مش نفس البيانات، والرقم يفضل «غير متاح».
    const proof = await copyMatchesServerBalances();
    if (proof.outcome === "mismatch") {
      // حكم مؤكد بس هو اللي يمسح الدليل. «مش عارف» (مهلة/شبكة) ما بيمسحش حاجة.
      //
      // ومستندات الطابور (اللي اتعملت على الموبايل ولسه ما اترفعت) بتغيّر رصيد الجهاز بطبيعتها،
      // فالفرق عن السيرفر ساعتها متوقّع ومش دليل إن النسخة ناقصة. قبل كده أي مستند معلّق كان
      // بيمسح علامة الاكتمال، فتتقفل شاشة الفلوس كلها على راجل ماسك كل مستنداته (مينا، ١٧ ديسمبر).
      const queued = pendingDocumentsOnDevice(userId);
      if (queued > 0) {
        saveGateNote(
          userId,
          `${proof.note} · فيه ${queued} مستند على الجهاز لسه ما اترفعش، فالفرق متوقّع — العلامة ما اتمسحتش`,
        );
        return;
      }
      clearCompleteMark(userId, list);
      saveGateNote(userId, proof.note);
      return;
    }
    if (proof.outcome === "unknown") {
      saveGateNote(userId, proof.note);
      return;
    }
    clearGateNote(userId);
    // الدليل هنا أرصدة كل طرف، مش عدّاد: بيتحفظ مرة واحدة، والفتح بعد كده بيقراه من التخزين
    // فورًا. بيتعاد التحقق لما البيانات تتغيّر أو لما يقدم (reconcileListMarks).
    saveCompleteMark(userId, { ...scope, windowed: false, proof: "balances", at: Date.now() });
  } catch {
    /* السؤال الصغير فشل: الشاشة تفضل «غير متاح» زي ما هي */
  }
}

/**
 * مطابقة العلامات مع اللي على الجهاز بعد ما الكاش يتحمّل، من غير ما نستنى كويري يقرر ينزّل تاني.
 *
 * كويري محفوظ لسه «طازج» ما بينزّلش تاني، فمكانش بيجيله دور يكتب العلامة — وجهاز اتحدّث من نسخة
 * قديمة كان يفضل «غير متاح» في كل صف رغم إن القوايم اللي عليه كاملة ومطابقة لعدّاد السيرفر.
 * النداء ده بيشغّل نفس السؤال الصغير (عدّاد) للقايمتين على اللي محفوظ على الجهاز.
 */
export async function reconcileListMarks(): Promise<void> {
  // النسخة على الجهاز مربوطة بالشركة في مفتاح التخزين. القراءة قبل ما الشركة تتحمّل بترجع فاضي،
  // وده اللي كان بيخلّي علامة الفواتير ما تتكتبش بينما السندات (بتتقرا بعدها) بتتكتب.
  for (let i = 0; i < 30 && !activeCompanyId(); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const list of ["invoices", "payments"] as const) {
    // النسخة المحفوظة ممكن تكون لسه بتتحمّل من التخزين في أول لحظة: بنحاول كام مرة بدل ما نسيبها.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const copy = await readSavedList<unknown>(list);
        /**
         * **العدد اللي العلامة بتتكتب بيه = اللي الشاشة بترسمه** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع:
         * القايمة ٢٠ والعلامة ١٩). المرآة لوحدها ناقصة صف الطابور، فأي شاشة تصدّق الرقم كحد أقصى
         * تقص آخر مستند. الطابور بيتحسب مع المرآة هنا كمان، مش في الواجهة بس.
         */
        const markUser = storedUserId() ?? "";
        const pendingRows = markUser
          ? list === "invoices"
            ? pendingAsInvoices(readQueue(markUser)).length
            : pendingAsPayments(readWrites(markUser)).length
          : 0;
        const rows = (copy ? copy.length : 0) + pendingRows;
        /**
         * **رجوع** (٢٥ ديسمبر ٢٠٢٦، انحدار على vc313): كنت خليت القايمة الفاضية تتأكد كمان، وفي
         * الوضع المحلي مارك «مكتملة» على قايمة فاضية معناه إن الكويري يبطّل يجيب الجديد — والمرتجع
         * اللي في الطابور ما بانش. القاعدة القديمة (`rows > 0`) هي اللي كانت شغالة على vc307.
         * **«غير متاح» على جهاز فاضي أهون من مستند موجود ومش ظاهر.**
         */
        if (rows > 0) {
          await confirmStoredCopy(list, rows);
          break;
        }
      } catch {
        /* قايمة مش محفوظة أو مش مقروءة: تفضل «غير متاح» زي ما هي */
      }
      await new Promise((r) => setTimeout(r, 800));
    }
  }
}

/**
 * تنزيل قايمة كبيرة جزء جزء، بيكمّل من حيث وقف.
 *
 * على شبكة الموبايل طلب واحد لـ10,695 فاتورة بيفشل، وكل محاولة كانت بتبدأ من الصفر. هنا: أجزاء
 * 500 صف، كل جزء بيتحفظ على الجهاز مع علامة «واصل لحد فين»، والمحاولة الجاية بتكمّل من هناك.
 */
const RESUME_PAGE = 500;

async function countRows(table: "invoices" | "payments", onlyMine: string | null = null): Promise<number | null> {
  try {
    let q = supabase.from(table).select("id", { count: "exact", head: true });
    // مندوب: العدّاد بيعدّ اللي له هو بس، وإلا التنزيل ما يخلصش أبدًا (بيعدّ شغل الشركة كلها).
    if (onlyMine) q = q.eq("created_by", onlyMine);
    /**
     * **العدّاد ليه مهلة** (٢٩ ديسمبر ٢٠٢٦): النداء ده كان بلا سقف، وعدّاد معلّق على لينك ميت
     * بيسيب التنزيل مستني للأبد. المهلة ٨ ثواني، وبعدها `null` — و`null` عند القارئ معناها «مش
     * عارف»، مش «صفر».
     */
    // `q` باني استعلام (thenable) مش Promise — بنغلّفه في وعد حقيقي قبل المهلة.
    const ask = (async () => (await q) as { count: number | null; error: unknown })();
    const res = await withDeadline(ask, 8000).catch(() => null);
    if (!res || res.error) return null;
    return res.count ?? null;
  } catch {
    return null;
  }
}

async function fetchRangeWithRetry<T>(
  table: TableName,
  select: string,
  order: string,
  ascending: boolean,
  from: number,
  size: number,
  signal?: AbortSignal,
  onlyMine: string | null = null,
): Promise<T[]> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (signal?.aborted) throw new NeedsConnectionError();
      // بلا إشارة إلغاء من الشاشة: قفل التطبيق أو انتقال بين الشاشات ما يلغيش الجزء. كل جزء له
      // مهلته وإعادة محاولته، والتنزيل كله بيوقف بس لما صاحبه يطلب كده.
      let q = supabase
        .from(table)
        .select(select)
        .order(order, { ascending })
        .order("id", { ascending: true });
      // **فلتر المندوب على التنزيل نفسه** (٢٠ ديسمبر ٢٠٢٦): السيرفر بيقفل القراءة أصلاً، لكن
      // الجهاز كان بيطلب شغل الشركة كله وينزّله ويخزّنه — بيانات مش بتاعته على موبايله.
      if (onlyMine) q = q.eq("created_by", onlyMine);
      const { data, error } = await q.range(from, from + size - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as T[];
      noteDownloadBytes(JSON.stringify(rows).length);
      return rows;
    } catch (e) {
      lastError = e;
      // CancelledError/AbortError = الطلب اتلغى من جوه التطبيق، مش من السيرفر: بيتعاد تاني.
      const cancelled = /cancel|abort/i.test(String((e as { message?: string } | null)?.message ?? e));
      if (isNetworkFailure(e) && !cancelled) throw e;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("page failed");
}

export async function savePartialList<T>(userId: string, list: "invoices" | "payments", rows: T[], expected: number | null): Promise<void> {
  if (!userId) return;
  try {
    // الجزئي ما بيصغّرش النسخة اللي على الجهاز: محاولة تنزيل اتقطعت عند ٢٠٠٠ صف كانت بتمسح نسخة
    // كاملة من ٣٨٩٧، والشاشة تقول «ناقص 1897 مستند» على جهاز كان كامل (مينا، 16 ديسمبر). التقدّم
    // بيتسجّل في علامة الاستكمال، والبيانات الكاملة تفضل للقراءة لحد ما التنزيل يعدّيها.
    /**
     * **نفس اسم القايمة اللي كل حد بيكتب ويقرا بيه** (٢٦ ديسمبر ٢٠٢٦، قياس حي: `invoices` المجرّد
     * فضل صف واحد بعد كل تعديل على الـflush).
     *
     * `savePartialList` كان بيكتب الاسم **المجرّد** `invoices`، والـpersister والـflush بيكتبوا
     * `invoices:<scope>` — فهو الكاتب التالت اللي بيعمل مساحة تانية. دلوقتي بيقرا ويكتب نفس الاسم
     * المقيّد، والقراءة القديمة (المجرّد) بتتاخد كأساس عشان ما نضيّعش نسخة موجودة.
     */
    const name = `${list}:${scopeKey()}`;
    const current = await readOfflineEntry<T[]>(name).catch(() => undefined);
    const legacy = Array.isArray(current) ? current : await readOfflineEntry<T[]>(list).catch(() => undefined);
    const kept = Array.isArray(legacy) ? legacy.length : 0;
    /**
     * **الدمج، مش الاستبدال** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد): مسار التنزيل كان بيكتب صفوف السيرفر
     * فوق قايمة الجهاز. أي صف على الجهاز مش موجود في السيرفر (فاتورة لسه ما اترفعتش، أو شغل محلي)
     * كان بيتمسح مع كل تنزيل — وده اللي كان بيمسح شغل حقيقي عند المستخدمين.
     *
     * دلوقتي: صفوف السيرفر + كل صف على الجهاز مش موجود فيهم. الحذف الحقيقي بيمشي بمساره
     * (`forgetInvoice` / حذف الطرف)، مش بالتنزيل.
     */
    const serverIds = new Set((rows as Array<{ id?: string }>).map((r) => String(r?.id ?? "")));
    const deviceOnly = Array.isArray(legacy)
      ? (legacy as Array<{ id?: string }>).filter((r) => {
          const id = String(r?.id ?? "");
          return id && !serverIds.has(id);
        })
      : [];
    const merged = [...(rows as unknown[]), ...deviceOnly] as T[];
    if (merged.length >= kept) {
      // staleAt: النسخة دي ناقصة، فأي شاشة تقراها لازم تسأل السيرفر تاني (وعلامة الاكتمال ما بتمنحش ثقة).
      await writeOfflineEntry(userId, name, { data: merged, savedAt: Date.now(), staleAt: Date.now() } as never);
    }
    writeResumeMarker(userId, list, { rows: rows.length, expected, at: Date.now() });
  } catch {
    /* الحفظ فشل: التنزيل بيكمل، والمحاولة الجاية هتبدأ من آخر حفظ ناجح */
  }
}

async function fetchAllRowsResumable<T>(
  list: "invoices" | "payments",
  select: string,
  order: string,
  ascending: boolean,
  signal?: AbortSignal,
  onlyMine: string | null = null,
): Promise<T[]> {
  const userId = storedUserId() ?? "";
  const expected = await countRows(list, onlyMine);
  // النسخة المحفوظة كانت ممكن تكون من وقت ما الحساب كان مدير: صفوف مش بتاعته ما تتحسبش استكمال.
  const savedAll = (await readSavedList<T>(list)) ?? [];
  const saved = onlyMine
    ? (savedAll as Array<{ created_by?: string | null }>).filter((r) => r?.created_by === onlyMine) as T[]
    : savedAll;
  const start = resumeFrom(readResumeMarker(userId, list), saved.length, expected);
  const out: T[] = start > 0 ? saved.slice(0, start) : [];
  let pages = 0;
  for (let from = start; ; from += RESUME_PAGE) {
    const rows = await fetchRangeWithRetry<T>(list, select, order, ascending, from, RESUME_PAGE, signal, onlyMine);
    out.push(...rows);
    pages += 1;
    // **تنزيل ملغي ما بيكتبش وبيقول إنه فشل** (٢٠ ديسمبر ٢٠٢٦): بعد ما السقف يلغي المحاولة، الصفحة
    // اللي كانت في الطيران كانت تكتب مصفوفة أقصر فوق اللي كتبها التشغيل الجديد. وممنوع كمان نرجّع
    // المصفوفة الناقصة «بنجاح»: المتصل بيعلّم القايمة «كاملة» ويكتب العلامة — فتنزيل ٧٠٠ كيلو من
    // ٢٠ ميجا يبقى «تم»، والأرصدة والتقارير تتحسب من ٣٪ من الصفوف.
    if (signal?.aborted) throw new NeedsConnectionError();
    if (pages % 4 === 0 || rows.length < RESUME_PAGE) await savePartialList(userId, list, out, expected);
    if (rows.length < RESUME_PAGE) break;
    if (expected !== null && out.length >= expected) break;
  }
  if (userId) clearResumeMarker(userId, list);
  return out;
}

async function countOfTable(table: string): Promise<number> {
  const { count, error } = await fromAny(table).select("id", { count: "exact", head: true });
  if (error) return 0;
  return count ?? 0;
}

/**
 * قايمة الفواتير في الخلفية، من غير ما أي شاشة تستنى.
 *
 * أول فتح على جهاز فاضي (أو بعد مسح الكاش) كان بيقف على شاشة تحميل لحد ما التاريخ كله ينزل —
 * ٣ دقايق على نت مينا (٢٠ ديسمبر ٢٠٢٦). القاعدة: الشاشة بترسم فورًا من اللي على الجهاز (ولو فاضي)،
 * والقايمة بتنزل هنا وبتتكتب على الجهاز صفحة صفحة، وأول ما تخلص الشاشات بتقراها.
 */
let invoicesBackground: Promise<boolean> | null = null;

/**
 * **بترجّع هل القايمة خلصت ولا لأ** (٢٠ ديسمبر ٢٠٢٦). قبل كده كانت بتمسك أي خطأ وترجع عادي،
 * فخطوة `invoices` في التنزيل كانت بتتسجّل ناجحة حتى لو التنزيل فشل — و`markWarmed` بيتنادى
 * والجهاز يتعلّم «مكتمل» وقايمة الفواتير ناقصة. بيانات ناقصة والبرنامج فاكر إنه كامل.
 */
/** أقصى مدة تنزيل فواتير واحد يبدأ من شاشة. */
export const INVOICES_DOWNLOAD_CAP_MS = 120_000;

export function downloadInvoicesInBackground(uid: string, onlyMine: string | null = null): Promise<boolean> {
  /**
   * **الشركة ذات المستخدم الواحد: مفيش سحب فواتير من السيرفر خالص** (٢٠ ديسمبر ٢٠٢٦، مينا:
   * «قفل مزامنة الفواتير خالص في وضع الشركة ذات المستخدم الواحد. مفيش سحب ١٠ آلاف فاتورة»).
   *
   * النسخة اللي على الجهاز هي الأصل، والسيرفر مالوش لازمة في الوضع ده. الشاشة اللي بتقرا القايمة
   * بتاخدها من الجهاز (شوف `invoicesQuery`)، فالخطوة دي بتتسجّل ناجحة على طول بدل ما تنزّل ١٠٬٧٣٢
   * صف على الرابط وتقفل البرنامج.
   */
  if (isLocalOnly()) return Promise.resolve(true);
  if (invoicesBackground) return invoicesBackground;
  const wasDownloading = downloadModeOn();
  const run = (async (): Promise<boolean> => {
    setDownloadMode(true);
    /**
     * **السقف بيوقف التنزيل، مش بيسيبه شغّال** (٢٠ ديسمبر ٢٠٢٦): قبل كده السقف كان بيرفض الوعد
     * والدالة بتبلع وترجع false، و`finally` بتفضّي الـsingleton — والتنزيل القديم بيفضل شغّال ويكتب
     * صفحاته. المحاولة الجاية تبدأ تاني من نفس العلامة، والاتنين بيكتبوا المصفوفة اللي معاهم
     * (`writeOfflineEntry`) — فمصفوفة أقصر وأقدم تمسح أطول وأحدث، والأرصدة والتقارير بتتحسب منها.
     * دلوقتي: `AbortSignal` بيتوقف بيه التنزيل فعلًا، والـsingleton ما بيتفضاش غير لما الوعد يستقر.
     */
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), INVOICES_DOWNLOAD_CAP_MS);
    try {
      const rows = await fetchAllRowsResumable<Invoice>("invoices", INVOICE_DOWNLOAD_COLS, "created_at", false, stop.signal, onlyMine);
      markListComplete("invoices", rows.length);
      void confirmStoredCopy("invoices", rows.length);
      if (uid) void stampDeltaMark(uid, "invoices", rows, rows.length);
      markListLive("invoices");
      if (typeof window !== "undefined") window.dispatchEvent(new Event("invoices-downloaded"));
      return true;
    } catch {
      /* اللي نزل اتحفظ على الجهاز، والمحاولة الجاية بتكمّل من آخر صفحة */
      return false;
    } finally {
      clearTimeout(timer);
    }
  })();
  /**
   * السقف بيوقف **`run` نفسه** مش بس اللي مستني عليه: لو الصفحة الجارية ما رجعتش، `run` ما بيستقرش،
   * والـfinally بتاعه ما بيشتغلش، فالـsingleton يتفضل محجوز ووضع التنزيل يفضل شغّال للجلسة كلها
   * (يعني تنزيل الفواتير ميت لحد ما البرنامج يتقفل). المنافسة هنا بتخلّي التنظيف يحصل.
   */
  const restoreMode = () => {
    if (!wasDownloading) setDownloadMode(false);
  };
  // الـsingleton بيتفضّى **بعد** ما التنزيل يستقر، مش قبل كده.
  const capped = Promise.race([
    run,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), INVOICES_DOWNLOAD_CAP_MS + 500)),
  ]).finally(() => {
    invoicesBackground = null;
    restoreMode();
  });
  invoicesBackground = capped;
  /**
   * السقف بيوقف **الوعد اللي الشاشة مستنيا** كمان: الصفحة اللي في الطيران مش معاها signal (الـquery
   * بتاع الصفحة مالوش signal)، فالإلغاء بيوصل عند حدود الصفحة الجاية. لو الصفحة دي ما رجعتش أبدًا،
   * `run` ما بيستقرش، والـsingleton يتفضل محجوز للجلسة كلها ووضع التنزيل يفضل شغّال. المنافسة دي
   * بتفكّ الانتظار؛ والتنزيل نفسه بيتوقف عند أول صفحة تخلص.
   */
  return capped;
}

/**
 * **الميمو** (٢٧ ديسمبر ٢٠٢٦، قياس الفتح): `invoicesForScreen` بتتنادى في أول فتحة أكتر من مرة —
 * `invoicesQuery` (الرئيسية والأرصدة) و`readAll("invoices")` جوه `balancesOfParties` — وكل نداء كان
 * بيعيد بناء القايمة كلها: اتحاد ٤ أسماء، `Map` بالمعرّفات، دمج صف مستند لكل فاتورة، وترتيب كامل.
 * القياس على أحجام مينا (١٠٬٨٠٥ مستند): أول نداء ٧٤ مللي (+١٢ ميجا)، والنداء التاني ٤٨ مللي
 * (+١٣٫٦ ميجا) — نفس الشغل بالظبط، مصفوفة جديدة.
 *
 * المفتاح هو **هوية المدخلات نفسها**: مرجع كل قايمة من الأربعة (كاش `entryCache` بيرجّع نفس المرجع
 * لما مفيش كتابة، و`rev` بيغيّره مع أي كتابة)، ومرجع صفوف المستندات (`invoiceDocsCache` بيتصفّر مع
 * أي حفظ/تعديل)، ونص الطابور المخزّن. مفيش مدخل بيتغيّر من غير ما المفتاح يتغيّر، فالناتج ما بيتغيّرش.
 */
/**
 * **مصفوفة فاضية واحدة للمسار اللي مش بيقرا مستندات** (٣١ ديسمبر ٢٠٢٦): الميمو بيقارن مرجع
 * `docs`، وكان المسار ده بيرجّع `[]` جديدة كل نداء، فالمفتاح عمره ما طابق والبناء كان بيتكرر في
 * كل نداء من غير مستندات (مسار `limit` مثلًا). مرجع ثابت واحد بيخلّي الميمو يشتغل زي ما هو مقصود.
 */
const NO_DOCUMENTS: Invoice[] = [];

let invoicesForScreenMemo: {
  uid: string;
  lists: Array<unknown>;
  docs: unknown;
  queue: string;
  rows: Invoice[];
} | null = null;

/** بيتنادى من الاختبارات وبعد مسح التخزين. */
export function forgetInvoicesForScreenMemo(): void {
  invoicesForScreenMemo = null;
}

/**
 * **وسم البنود مرة واحدة لكل صف مستند** (٢٧ ديسمبر ٢٠٢٦): البنود المخزّنة جوّه صف المستند مالهاش
 * `invoice_id`، والبناء كان بيعمل `{...it, invoice_id: id}` لكل بند في كل نداء — ٦٧ ألف كائن جديد
 * على أحجام مينا. الوسم بقى محفوظ على مصفوفة البنود نفسها (نفس المرجع من صف المستند)، فبند ما
 * بيتنسخشش مرتين، وصف المستند الأصلي ما بيتغيّرش (مفيش كتابة على المخزّن).
 */
const taggedLineCache = new WeakMap<object, Array<Record<string, unknown>>>();

function tagInvoiceLines(id: string, lines: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const hit = taggedLineCache.get(lines);
  if (hit) return hit;
  const out = lines.map((it) => (it && it["invoice_id"] ? it : { ...it, invoice_id: id }));
  taggedLineCache.set(lines, out);
  return out;
}

/**
 * **قايمة الفواتير اللي الشاشة بتقراها — دالة واحدة** (٢٥ ديسمبر ٢٠٢٦): الجهاز + الطابور،
 * بتوحيد المعرّف ومفتاح الحفظ. القايمة والعدّادات والرئيسية وصفحة الفاتورة كلهم بيقروا من هنا.
 */
/**
 * **الأحدث يكسب** (٢٧ ديسمبر ٢٠٢٦): القوايم اللي على الجهاز بتحمل نفس الفواتير بأوقات كتابة مختلفة.
 * القراءة كانت بترتّب بالأولوية الاسم (`invoices_full:scope` الأول)، فتعديل فاتورة ٣٠٠⇒٤٠٠ بيتكتب
 * في `invoices:owner` (٠٢:١٤) والقايمة تفضل تقرا `invoices_full:owner` (٠١:٢٥) وتقول ٣٠٠ —
 * والتقارير تقول ٤٠٠. القاعدة: **وقت الكتابة هو الحكم**، مش الاسم.
 */
export function unionByFreshness(lists: Array<{ rows?: Invoice[]; savedAt?: number }>): Invoice[] {
  const ordered = lists
    .filter((l) => l && Array.isArray(l.rows))
    .slice()
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  const seen = new Set<string>();
  const union: Invoice[] = [];
  for (const list of ordered) {
    for (const row of list.rows!) {
      const id = String(row?.id ?? "");
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      union.push(row);
    }
  }
  union.sort((a, b) => (String(a?.created_at ?? "") < String(b?.created_at ?? "") ? 1 : String(a?.created_at ?? "") > String(b?.created_at ?? "") ? -1 : 0));
  return union;
}

/**
 * **القايمة بترسم من الرؤوس، والمستندات على الطلب** (٢٧ ديسمبر ٢٠٢٦، مينا ٦:٢٠ م: «فواتير مش فاتحه
 * والعملاء مش فاتحه»).
 *
 * كانت كل فتحة للقايمة بتقرا **كل** مستندات الفواتير (١٠٬٨٠٥ صف، ≈٤٢ ميجا) قبل أول رسم. على
 * الديسكتوب ده بيعدّي في ثانية ونص، وعلى تليفونه بيعدّي أي سقف ويفشل — فالقايمة ما بتفتحش.
 * القاعدة دلوقتي: القايمة من صفوف القوائم (رقم · تاريخ · عميل · إجمالي)، والمستند بيتقرا لما
 * **فاتورة واحدة** تفتح، أو لما القوائم تطلع فاضية تمامًا (شبكة الأمان الموجودة تحت).
 *
 * `withDocuments: true` للمسارات اللي محتاجة البنود فعلاً (النسخة الاحتياطية والتصدير).
 */
export async function invoicesForScreen(
  uid: string,
  opts: { withDocuments?: boolean; limit?: number } = {},
): Promise<Invoice[]> {
  /**
   * **القايمة بتتقرا من الاسم اللي بتتكتب بيه** (٢٦ ديسمبر ٢٠٢٦): الـpersister والـflush بيكتبوا
   * `invoices:<scope>`؛ القراءة كانت من المجرّد `invoices` (صف واحد من الطابور). المقيّد الأول،
   * والمجرّد احتياطي لأجهزة قديمة.
   */
  /**
   * **المصدر الكامل هو `invoices_full`** (٢٦ ديسمبر ٢٠٢٦، قياس حي: `invoices_full` فيه ٤ مستندات
   * و`invoices:owner` فيه ٢ — المرتجع وفاتورة الشراء مش بيوصلوا للشاشة).
   *
   * `invoicesQuery` قراءة **فرقية** (مفتاحها فيه scope) بترجّع الجديد بس؛ `invoicesFullQuery`
   * مفتاحه `["invoices_full"]` وبيرجّع التاريخ كله. الترتيب: الكامل، ثم المقيّد، ثم المجرّد
   * (أجهزة قديمة). المفتاح نفسه مقفول على المستخدم والشركة (`userKey` فيها `cacheScope`)، فمفيش
   * خلط بين الشركات.
   */
  /**
   * **اتحاد كل مساحات الأسماء، مش أول واحدة فيها صفوف** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc368:
   * الفاتورة اتكتبت في `invoices_full:owner` و`invoices_recent:owner` بس، والقايمة فضلت مستند واحد
   * لأنها كانت بتقرا `invoices_full` **المجرّد**).
   *
   * الـpersister بيكتب `invoices_full` (مفتاح استعلام بلا scope)، والـflush بيكتب
   * `invoices_full:<scope>` و`invoices:<scope>`. أي اختيار لأول اسم فيه صفوف بيخفي الباقي. القاعدة:
   * **الاتحاد بالمعرّف** — أي صف على الجهاز تحت أي اسم من الأربعة بيظهر.
   */
  /**
   * **الترتيب بقى: المقيّد الحالي الأول، والكامل احتياطي في الآخر** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد).
   *
   * الحفظ بقى يكتب `invoices:<scope>` بس (`invoice-cache.ts:830`)، فالمصدر الحالي هو ده. لكن
   * `invoices_full` **بيفضل في الاتحاد في الآخر** مش بيتشال: جهاز كتابته المقيّدة فشلت (التخزين
   * اتملى — ده أصل عيب 16729) عنده النسخة الكاملة القديمة تحت الاسم ده، وشيلها من الاتحاد معناه
   * إن قايمته تنقص مئات الفواتير. الاتحاد بالمعرّف والأحدث بيكسب، فوجودها آخر الترتيب ما بيضرّش،
   * وشيلها بيسقط صفوف على الجهاز اللي محتاجها.
   */
  /**
   * **آخر المستندات المحفوظة على الجهاز** (٢٩ ديسمبر ٢٠٢٦): قايمة صغيرة (٣٠٠ صف، رؤوس بس) بتتكتب
   * **في نفس لحظة الحفظ** مع صف المستند، ومن غير سكوب. الحاجة اللي بتضمن إن الفاتورة اللي اتسجلت
   * توها تبان في القايمة على طول، وبعد أي ريلود، وبعد أي تبديل دور (owner/manager/self) — قبل كده
   * الاعتماد كان على كتابة القوايم الكبيرة اللي بتتأجل ١٫٥ ثانية وبتفشل في السكات لو التخزين اتملى.
   */
  const names = [
    "invoices_saved",
    `invoices:${scopeKey()}`,
    "invoices",
    `invoices_full:${scopeKey()}`,
    "invoices_full",
  ];
  const lists: Array<Invoice[] | undefined> = [];
  /** وقت كتابة كل قايمة — الحكم بين نسختين لنفس المستند (٢٧ ديسمبر ٢٠٢٦). */
  const stamps: Array<{ rows?: Invoice[] | undefined; savedAt: number }> = [];
  for (const name of names) {
    /**
     * **قراءة واحدة لكل اسم، وكل قراءة مسقوفة** (٢٧ ديسمبر ٢٠٢٦): كل اسم كان بيتقرا **مرتين**
     * (`readOfflineEntry` + `readOfflineEntryStamped`) = ٨ قراءات لفتحة واحدة، وكل واحدة ممكن تنزل
     * للنسخة كلها. `readOfflineEntryStamped` بترجّع الصف والوقت مع بعض فهي كفاية، والاحتياطي
     * (`readOfflineEntry`) بيتنادى مرة واحدة بس لو الأربعة طلعوا فاضيين.
     */
    const stamped = uid ? await withDeadline(readOfflineEntryStamped<Invoice[]>(name), LOCAL_READ_MS).catch(() => null) : null;
    const rows = Array.isArray(stamped?.data) ? (stamped!.data as Invoice[]) : undefined;
    lists.push(rows);
    stamps.push({ rows, savedAt: stamped?.savedAt ?? 0 });
  }
  if (uid && !lists.some((l) => Array.isArray(l) && l.length > 0)) {
    for (let i = 0; i < names.length; i += 1) {
      const list = await withDeadline(readOfflineEntry<Invoice[]>(names[i]!, uid), LOCAL_READ_MS).catch(() => null);
      if (Array.isArray(list) && list.length > 0) {
        lists[i] = list;
        stamps[i] = { rows: list, savedAt: stamps[i]?.savedAt ?? 0 };
        break;
      }
    }
  }
  // صفوف المستندات بتتقرا هنا مرة واحدة (كانت بتتقرا مرتين في نفس النداء)، والمرجع بيحكم الميمو.
  // ومهلة عليها: ١٠٬٨٠٥ مفتاح مش حاجة تعلّق الشاشة.
  /**
   * **مفيش سقف على القراءة كلها** (٢٧ ديسمبر ٢٠٢٦، قياس البوابة: التصدير طلّع ٤٥٢ سطر والجهاز فيه
   * ١٬٠٣١): السقف الكلي (٥ ثواني) كان بيقطع قراءة ١٠٬٨٣١ مستند في نصها فترجّع فاضي، والبنود اللي
   * جوّه المستندات ما توصلش للقايمة ولا للنسخة الاحتياطية. كل **دفعة** مسقوفة من جوّه
   * (`readEntriesWithPrefix` → `readEntryBatch`)، فالقراءة الكاملة بتخلص، و`lastEntriesReadWasComplete`
   * هي اللي بتقول لو فيه دفعة فشلت.
   */
  const docs = uid && opts.withDocuments ? await readInvoiceDocuments<Invoice>(uid).catch(() => [] as Invoice[]) : NO_DOCUMENTS;
  const queueText = uid ? queueRevision(uid) : "";
  const memo = invoicesForScreenMemo;
  if (
    memo &&
    memo.uid === uid &&
    memo.queue === queueText &&
    memo.docs === docs &&
    memo.lists.length === lists.length &&
    memo.lists.every((list, i) => list === lists[i])
  ) {
    return memo.rows;
  }
  const seen = new Set<string>();
  // الأحدث أولًا: صف القايمة اللي اتكتب آخر هو اللي بيكسب (التعديل بيتكتب في `invoices:<scope>`).
  const union: Invoice[] = unionByFreshness(stamps as Array<{ rows?: Invoice[]; savedAt?: number }>);
  for (const row of union) {
    const id = String(row?.id ?? "");
    if (id) seen.add(id);
  }
  /**
   * **القوايم فاضية والصفوف موجودة** (٢٦ ديسمبر ٢٠٢٦، قياس حي: `doc_counts` = ٠ و٧ صفوف
   * `invoice:<id>` في التخزين). صف المستند بيتكتب مع كل حفظ، والقوايم كاشات. لو الاتحاد طلع فاضي،
   * بنقرا صفوف المستندات نفسها — ده المصدر اللي ما بيغلطش.
   */
  if (union.length === 0 && uid) {
    const docs = await readInvoiceDocuments<Invoice>(uid).catch(() => [] as Invoice[]);
    for (const row of docs) {
      const id = String(row?.id ?? "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      union.push(row);
    }
    union.sort((a, b) => (String(a?.created_at ?? "") < String(b?.created_at ?? "") ? 1 : String(a?.created_at ?? "") > String(b?.created_at ?? "") ? -1 : 0));
  }
  /**
   * **صف المستند بيكسب على صف القايمة، دايمًا** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc380: فاتورة
   * `00005` في القايمة **٥٠٠** وفي صف المستند **٦٠٠** — تلات شاشات ورقمين لنفس الفاتورة).
   *
   * صف المستند (`invoice:<id>`) بيتكتب مع كل حفظ وكل تعديل، والقوايم كاشات بتتكتب في أوقات تانية.
   * القراءة كانت بتستخدم صف المستند **بس** لو القوايم فاضية تمامًا، فصف القايمة القديم كان بيحكم
   * على القايمة والرئيسية والإجماليات. القاعدة: أحدث كتابة تكسب — والمستند هو اللي بيتكتب آخر.
   */
  if (uid) {
    if (docs.length > 0) {
      const byId = new Map<string, Invoice>();
      for (const row of union) {
        const id = String(row?.id ?? "");
        if (id) byId.set(id, row);
      }
      for (const doc of docs) {
        const id = String(doc?.id ?? "");
        if (!id) continue;
        /**
         * **بنود المستند بتاخد `invoice_id` قبل ما تدخل القايمة** (٢٦ ديسمبر ٢٠٢٦، انحدار مقاس على
         * vc384: شاشة «تعديل الفاتورة» بتفتح فاضية وبانر «بنود الفاتورة مش محمّلة على الجهاز»).
         *
         * البنود المخزّنة جوّه صف المستند **مالهاش `invoice_id`** (اتأكدت من التخزين: المفاتيح
         * `product_id, product_name, unit, qty, price, total, unit_factor, unit_cost` وبس). وأي شاشة
         * بتربط السطر بفاتورته عن طريق `invoice_id` كانت بتشوف صفر بنود — الفاتورة تفتح فاضية.
         */
        const lines = (doc as unknown as { invoice_items?: Array<Record<string, unknown>> }).invoice_items;
        if (Array.isArray(lines)) {
          byId.set(id, {
            ...doc,
            invoice_items: tagInvoiceLines(id, lines),
          } as unknown as Invoice);
          continue;
        }
        byId.set(id, doc);
      }
      union.length = 0;
      union.push(...byId.values());
      union.sort((a, b) => (String(a?.created_at ?? "") < String(b?.created_at ?? "") ? 1 : String(a?.created_at ?? "") > String(b?.created_at ?? "") ? -1 : 0));
    }
  }
  const local = union;
  const rows = Array.isArray(local) ? local : [];
  if (!uid) return rows;
  let queued: Invoice[] = [];
  try {
    queued = pendingAsInvoices(readQueue(uid)) as unknown as Invoice[];
  } catch {
    queued = [];
  }
  const finalRows = withPendingRows(rows, queued);
  /**
   * **القايمة بتاخد صفحة، مش الدفتر كله** (٢٧ ديسمبر ٢٠٢٦، قياس الذاكرة: ١٠٬٨٣٠ فاتورة = ٤٩٠ ميجا
   * على الرئيسية و٦١٧ على شاشة الفاتورة، وتكلفة كل فاتورة ≈ ٢٧ كيلو في الذاكرة). اللي بيطلب
   * `limit` بياخد أحدث صفوف وبس، والباقي بيتحرر مع المصفوفة اللي بنيت هنا.
   */
  if (opts.limit && finalRows.length > opts.limit) {
    return finalRows.slice(0, opts.limit);
  }
  /**
   * الطابور بيتقرا **بعد** الميمو (قراءته بتصلّح المخزون لو فيه محذوف)، فالبصمة اللي بنحفظها هي
   * اللي بعد القراءة — عشان النداء اللي بعده يلاقي نفس النص وما يعيدش البناء.
   */
  invoicesForScreenMemo = { uid, lists, docs, queue: queueRevision(uid), rows: finalRows };
  return finalRows;
}

async function readInvoiceRowsForQuery(): Promise<Invoice[]> {
      // فرق الأول: العدّاد الخفيف، والجديد بس. لو مش ممكن (جهاز جديد، علامة ضايعة، حذف مش
      // متطابق) بنرجع للقراءة الكاملة اللي تحت — من غير أي انتظار على الشاشة.
      const uid = storedUserId() ?? "";
      /**
       * **نفس مصدر شاشة الفواتير بالحرف** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367: القايمة «٢ مستندين
       * — ٦٠٠» والرئيسية «بيع اليوم ٠ · بيع الشهر ٣٠٠» في نفس اللحظة).
       *
       * الرئيسية والتقارير والأرصدة كلهم بيقروا `invoicesQuery` (مفتاحه فيه scope، وفيه قراءة
       * فرقية بترجّع الجديد بس)، وشاشة الفواتير بتقرا `invoices_full`. مصدرين ⇒ رقمين.
       * في الوضع المحلي مفيش سيرفر، فالمصدر هو `invoicesForScreen` — نفس دالة الشاشة.
       */
      if (isLocalOnly() && uid) {
        const rows = await invoicesForScreen(uid).catch(() => [] as Invoice[]);
        return stripInvoiceLines(filterRowsForRep(rows, await repScopeNow()));
      }
      /**
       * **الشركة ذات المستخدم الواحد: القايمة من الجهاز، مفيش قراءة على السيرفر** (٢٠ ديسمبر ٢٠٢٦).
       * كان الوضع المحلي بيمنع الإرسال بس؛ القراءة كانت بتفضل زي ما هي، فالإعدادات كانت بتقول
       * «آخر مزامنة للفواتير: كاملة · 10,732» والبرنامج بيقفل وهو شغال (مينا، ٢٠ ديسمبر ١١:٢٥).
       */
      if (uid && isLocalOnly()) {
        const local = await readOfflineEntry<Invoice[]>("invoices", uid).catch(() => undefined);
        const rows = Array.isArray(local) ? local : [];
        const merged = withPendingRows(rows, pendingAsInvoices(readQueue(uid)) as unknown as Invoice[]);
        /**
         * **أرضية الأرقام بتترفع أول ما القايمة تتحمّل** (٢٥ ديسمبر ٢٠٢٦): `raiseNumberFloor` كانت
         * بتتنادى بعد الاسترجاع بس. جهاز فيه مستندات بأرقام أعلى من العدّاد كان يفضل يطلّع أرقام
         * ممكن تتصادم. الرفع ده بيعدّل العدّاد بس — مفيش أي كتابة على مستند موجود.
         */
        try {
          raiseNumberFloor(uid, merged.map((i) => (i as { number?: string | null }).number ?? null));
        } catch {
          /* العدّاد تحسين، مش شرط لفتح القايمة */
        }
        /**
         * **قراءة فاشلة مش قايمة فاضية** (٢٥ ديسمبر ٢٠٢٦): لو قراءة الجهاز رجعت `undefined`، ما
         * بنكتبش علامة «كاملة · ٠ صف» — دي اللي كانت بتخلّي الشاشة تقول «مفيش فواتير» والكاش فيه
         * الفاتورة، وتفضل كده بعد الريفريش.
         */
        if (Array.isArray(local)) markListComplete("invoices", merged.length);
        return stripInvoiceLines(filterRowsForRep(merged, await repScopeNow()));
      }
      if (uid && isOnline()) {
        const scope = await repScopeNow();
        const saved = await savedInvoices().catch(() => [] as Invoice[]);
        const delta = await invoicesDelta(uid, saved, undefined, scope.filtering ? scope.userId ?? uid : null).catch(
          () => ({ kind: "full" as const, reason: "threw" }),
        );
        if (delta.kind !== "full") {
          markListComplete("invoices", delta.rows.length);
          void stampDeltaMark(uid, "invoices", delta.rows, delta.rows.length);
          void confirmStoredCopy("invoices", delta.rows.length);
          // الرد جه من السيرفر دلوقتي: القايمة دي مش «نسخة قديمة».
          markListLive("invoices");
          return stripInvoiceLines(filterRowsForRep(delta.rows, await repScopeNow()));
        }
      }
      // **مفيش نسخة على الجهاز خالص**: ما نستناش التنزيل. بنرسم فاضي («بتنزّل») والقايمة بتنزل
      // في الخلفية. لما تخلص بتبعت `invoices-downloaded` والشاشات بتقراها.
      const storedCopy = uid ? await readOfflineEntry<Invoice[]>("invoices", uid).catch(() => undefined) : undefined;
      if (uid && !storedCopy && !downloadModeOn()) {
        markNotLoaded("invoices");
        const bgScope = await repScopeNow();
        void downloadInvoicesInBackground(uid, bgScope.filtering ? bgScope.userId ?? uid : null);
        return [] as Invoice[];
      }
      const rows = await withOfflineFallback(
        "invoices",
        async (signal) => {
          const fullScope = await repScopeNow();
          const rows = await fetchAllRowsResumable<Invoice>(
            "invoices",
            INVOICE_DOWNLOAD_COLS,
            "created_at",
            false,
            signal,
            fullScope.filtering ? fullScope.userId ?? uid : null,
          );
          markListComplete("invoices", rows.length);
          return rows;
        },
        [] as Invoice[],
        // Every party balance is built from this list. It gets no deadline at all and it insists on
        // the server's own row count, because a list that stops short is a balance that is wrong.
        NO_DEADLINE,
      );
      // ممنوع الانتظار هنا: الشاشات اللي بتقرا القايمة دي بتعلّق على الكويري (suspense)، وأي
      // انتظار جوه الدالة دي بيبقى شاشة فاضية على جهاز حقيقي. التحقق بيمشي في الخلفية.
      void confirmStoredCopy("invoices", rows.length);
      // العلامة بعد قراءة كاملة: المرة الجاية بتنزّل الجديد بس.
      if (uid) void stampDeltaMark(uid, "invoices", rows, rows.length);
      // العدّ فوق اتأكد من نسخة الجهاز كاملة؛ الفلتر بعد كده للعرض بس.
      return stripInvoiceLines(filterRowsForRep(rows, await repScopeNow()));
}

/**
 * **عدّاد القايمة بدون ما المصفوفة تفضل في الكاش** (٣٠ ديسمبر ٢٠٢٦، قياس البوابة: شاشة العملاء
 * +٩٤ ميجا لحظيًا). شاشة الأطراف كانت بتشترك في `invoicesQuery` عشان `.length` بس، والاشتراك
 * بيخلي react-query يمسك **المصفوفة الكاملة** (١٠٬٨٣٢ فاتورة) عشان رقم.
 *
 * الكويري ده بينادي **نفس دالة القراءة** (`readInvoiceRowsForQuery`) — مصدر واحد، مفيش منطق
 * متكرر ولا رقم تاني — بس اللي بيتخزّن في الكاش **رقم**، والمصفوفة تترمي بعد `.length`.
 */
export const invoicesCountQuery = () =>
  queryOptions({
    queryKey: ["invoices_count", scopeKey()],
    staleTime: 30_000,
    queryFn: async () => (await readInvoiceRowsForQuery()).length,
  });

/** نفس الحكاية للسندات: نفس دالة القراءة، والكاش بياخد رقم. */
export const paymentsCountQuery = () =>
  queryOptions({
    queryKey: ["payments_count", scopeKey()],
    staleTime: 30_000,
    queryFn: async () => (await readPaymentRowsForQuery()).length,
  });

export const invoicesQuery = () =>
  queryOptions({

    queryKey: ["invoices", scopeKey()],
    /**
     * ممنوع التاريخ كله يتنزّل تاني مع كل شاشة.
     *
     * staleTime الافتراضي ٣٠ ثانية: كل شاشة بتقرا الفواتير (الأرصدة، التقارير، الإعدادات) كانت
     * بتلاقي القايمة «قديمة» مع كل تنقلة فتبعت قراءة للتاريخ كله — ٢٠ ميجا على حسابه، على ٦ كيلو/ث.
     * القياس (١٨ ديسمبر، 1.9.4): /rest/v1/invoices بيتطلب في كل تنقلة، والشاشة بترسم من الجهاز
     * فمش بتستنى، لكن الرابط بيفضل مشغول بالتنزيل.
     *
     * خمس دقايق: الفاتورة اللي بتتعمل على الجهاز بتتحط في الكاش فورًا (adoptSavedInvoice /
     * rememberInvoice)، واللي بتوصل من جهاز تاني بتظهر خلال الدقايق دي أو مع أي قراءة بعدها.
     */
    /**
     * **٣٠ ثانية فعليًا** (٢٤ ديسمبر ٢٠٢٦): التعليق كان بيقول ٣٠ ثانية والقيمة `0` — فكل تنقلة كانت
     * بتقرا الفواتير من جديد وترمي كل حساب تحتها (أرصدة، مخزون، تقارير). الإبطال بعد الحفظ شغال،
     * فالفاتورة الجديدة بتظهر فورًا؛ اللي اتشال هو القراءة بلا سبب.
     */
    staleTime: 30_000,
    queryFn: readInvoiceRowsForQuery,
  });

/**
 * The home screen's own RPC, kept for one thing only: whether the database function is there at all.
 *
 * Every figure on the home screen is now counted from the documents on the device (sales net of
 * returns, receivable and payable party by party), so the RPC's `today_sales`/`month_sales` are no
 * longer read: they are the gross, and one screen showing the gross while another shows the net is
 * the defect this whole change was about. Reading them again would bring it back.
 */
export interface HomeSummary {
  /** The database function is not installed yet (SQL not run) - the numbers are not real. */
  unavailable?: boolean;
}
const EMPTY_SUMMARY: HomeSummary = {};

export const homeSummaryQuery = () =>
  queryOptions({
    queryKey: ["home_summary"],
    /**
     * ملخص الرئيسية بيتحسب على الجهاز، والنداء ده بقى محلي بالكامل.
     *
     * كان بينادي `home_summary()` على السيرفر وبيرمي الإجابة (`void data`) — طلب شبكة على كل فتحة
     * للرئيسية، ومعاه خطوة في التنزيل، من غير أي رقم على الشاشة بيعتمد عليه: بيع اليوم/الشهر
     * والأرصدة والعدادات كلها من مستندات الجهاز (شوف `salesOnDay` و`partyBalanceMapOf`). أوفلاين
     * كان بيستنى مهلة القراءة على الفاضي. الدالة فضلت على القاعدة نسخة احتياطية لباقي العملاء.
     */
    queryFn: async (): Promise<HomeSummary> => ({}),
    staleTime: Infinity,
  });

/**
 * **أرصدة قاعدة الجهاز** (٢٧ ديسمبر ٢٠٢٦): نفس الرقم اللي `balancesOfParties` بيرجّعه، بس من القاعدة
 * بـSQL من غير ما الفواتير تتحمّل في الرام. `null` = القاعدة مش جاهزة/مش معتمدة/الطابور مش فاضي،
 * والشاشة تكمل من الذاكرة زي الأول.
 */
export const localDbBalancesQuery = () =>
  queryOptions({
    queryKey: ["local_db_balances", scopeKey()],
    queryFn: async (): Promise<Map<string, number> | null> => {
      const uid = storedUserId() ?? (await lastUserId().catch(() => null)) ?? "";
      if (!uid) return null;
      const { localDbBalances } = await import("./local-db-session");
      return localDbBalances(uid).catch(() => null);
    },
    staleTime: 30_000,
  });

/**
 * **آخر حركة لكل طرف من قاعدة الجهاز** (٢٩ ديسمبر ٢٠٢٦): شاشة الأطراف كانت بتحمّل كل الفواتير
 * وكل السندات لترتيب «الأحدث» بس. `null` = القاعدة مش جاهزة، والشاشة ترجع للقوائم.
 */
export const localDbPartyLastAtQuery = () =>
  queryOptions({
    queryKey: ["local_db_party_last_at", scopeKey()],
    queryFn: async (): Promise<Map<string, number> | null> => {
      const uid = storedUserId() ?? (await lastUserId().catch(() => null)) ?? "";
      if (!uid) return null;
      const { localDbPartyLastAt } = await import("./local-db-session");
      return localDbPartyLastAt(uid).catch(() => null);
    },
    staleTime: 30_000,
  });

/**
 * **أرقام الرئيسية من قاعدة الجهاز** (٢٧ ديسمبر ٢٠٢٦): نفس فكرة `localDbBalancesQuery` — الرقم من
 * SQL من غير ما الفواتير تتحمّل في الرام. `null` = القاعدة مش جاهزة/الطابور مش فاضي، والشاشة تكمل
 * من الذاكرة زي الأول.
 */
export const localDbSalesQuery = () =>
  queryOptions({
    queryKey: ["local_db_sales", scopeKey()],
    queryFn: async (): Promise<{
      today: { sales: number; returns: number; net: number };
      month: { sales: number; returns: number; net: number };
      count: number;
      source?: "db" | "device" | "cache";
    } | null> => {
      const uid = storedUserId() ?? (await lastUserId().catch(() => null)) ?? "";
      if (!uid) return null;
      /**
       * **الملخص المحفوظ الأول** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: ×8 على الرئيسية = ٤٬٢٩٣ مللي).
       *
       * الأرقام التلاتة (بيع اليوم · بيع الشهر · العدّاد) كانت بتتولد من قاعدة sql.js كل مرة،
       * فالشاشة تدفع تمن بناء القاعدة (١٥٫٥ ميجا) على المسار الحرج. المحفوظ مش رقم جديد: هو نفس
       * الأرقام اللي القاعدة طلّعتها، ومعه **بصمة الكتابة** ويوم/شهر القاهرة. لو البصمة اتغيّرت
       * (حفظ/تعديل/حذف/استعادة) أو اليوم اتغيّر، الملخص بيترمي وبنقرا من القاعدة — مفيش رقم قديم
       * بيتعرض في السكوت.
       */
      const { cairoDay: dayNow, cairoMonth: monthNow } = await import("./cairo-time");
      const dayKey = dayNow(new Date());
      const monthKey = monthNow(new Date());
      const { freshHomeSalesCache, writeHomeSalesCache } = await import("./home-sales-cache");
      const cached = freshHomeSalesCache(uid, dayKey, monthKey);
      if (cached) return { ...cached, source: "cache" as const };
      const { localDbSales } = await import("./local-db-session");
      const fromDb = await localDbSales(uid).catch(() => null);
      if (fromDb) {
        /**
         * **القايمة الصغيرة مع الأرقام في نفس الملخص** (٢٨ ديسمبر ٢٠٢٦): الرئيسية كانت بعد ما تاخد
         * الأرقام من الملخص تفتح `localDbRecentQuery` — والقاعدة لسه ما اتبنتش، فيروح يقرا كل
         * الفواتير من المخزن لأجل ٦ صفوف. الستة بيتحفظوا مع الأرقام بنفس بصمة الكتابة.
         */
        const { localDbRecentInvoices } = await import("./local-db-session");
        const recent = await localDbRecentInvoices(uid, 6).catch(() => null);
        writeHomeSalesCache(
          uid,
          { today: fromDb.today, month: fromDb.month, count: fromDb.count, ...(recent?.length ? { recent } : {}) },
          dayKey,
          monthKey,
          recent ?? undefined,
        );
        return { ...fromDb, source: "db" as const };
      }
      /**
       * **القاعدة لسه بتتبني: الرقم من مستندات الجهاز** (٢٨ ديسمبر ٢٠٢٦، حارس «كل استعلام له قراءة
       * من الجهاز»). الاستعلام كان بيرجّع `null` والشاشة هي اللي تقرا الجهاز — فالقاعدة اللي مينا
       * حطها (الشاشة تقرا من الجهاز الأول) كانت متحققة في الشاشة ومش في الاستعلام. الرقم هنا
       * موسوم `source: "device"` عشان الشاشة تفضل تقول «البيانات لسه ناقصة» لما تنقص فعلًا.
       */
      // **الهيكل يرسم الأول** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: ١٬٨٥٠ مللي شاشة فاضية، ~١٬٢٧٢ منهم
      // قراءة المخزن وبناء القوايم قبل أول رسم). الفرصة للرسم قبل القراءة التقيلة.
      await yieldToUi();
      const rows = (await readAll("invoices").catch(() => null)) as Invoice[] | null;
      if (!Array.isArray(rows)) return null;
      const { cairoDay: dayOf, cairoMonth: monthOf } = await import("./cairo-time");
      const day = dayOf(new Date());
      const month = monthOf(new Date());
      return {
        today: salesBreakdown(rows, (i) => dayOf(i.created_at) === day),
        month: salesBreakdown(rows, (i) => monthOf(i.created_at) === month),
        count: rows.length,
        source: "device" as const,
      };
    },
    staleTime: 30_000,
  });

/** أحدث ٥٠ فاتورة من القاعدة (نفس ترتيب الشاشة) — بدل تحميل القايمة كلها في الرئيسية. */
export const localDbRecentQuery = () =>
  queryOptions({
    queryKey: ["local_db_recent", scopeKey()],
    queryFn: async (): Promise<Invoice[] | null> => {
      const uid = storedUserId() ?? (await lastUserId().catch(() => null)) ?? "";
      if (!uid) return null;
      const { localDbRecentInvoices } = await import("./local-db-session");
      const fromDb = await localDbRecentInvoices(uid, 50).catch(() => null);
      if (fromDb) return fromDb;
      // نفس السبب: القاعدة لسه بتتبني، فالصفحة من مستندات الجهاز بنفس ترتيب الشاشة.
      await yieldToUi();
      const rows = (await readAll("invoices").catch(() => null)) as Invoice[] | null;
      if (!Array.isArray(rows)) return null;
      const { compareNewest } = await import("./invoice-order");
      return [...rows].sort(compareNewest).slice(0, 50);
    },
    staleTime: 30_000,
  });

/** One row per party with money owed, added up by the database (party_balances() RPC). */
export interface PartyBalanceRow {
  party_type: "customer" | "supplier";
  party_id: string;
  balance: number;
}

/**
 * Every party's balance from the server, opening balance included when the database can do it.
 *
 * `party_balances_full()` adds the party's opening balance into the same figure. Until it is run on
 * the database the older `party_balances()` answers and the opening balance still has to come from
 * the party row on the device - which is how a stale copy turned a zero balance into -39,765.
 */
/**
 * هل الرقم اللي رجع محتاج يتعاد حسابه من المستندات؟
 *
 * في الوضع المحلي الرصيد بيتحسب من مستندات الجهاز. الصف المحفوظ ممكن يرجع **فاضي** أو
 * `withOpening: false` (نسخة قديمة، أو سقوط على النسخة المحفوظة)، وساعتها كل عميل قديم يبان صفر
 * في القايمة والرئيسية والتحصيلات بينما الكشف — اللي بيحسب من المستندات — يطلع الرقم الصح.
 * (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc254)
 */
export function balancesNeedRecompute(res: { rows: unknown[]; withOpening: boolean }, localOnly: boolean): boolean {
  /**
   * **في الوضع المحلي الرقم دايمًا من المستندات** (٢٤ ديسمبر ٢٠٢٦، قياس 1.9.255).
   *
   * أول محاولة كانت «لو الصف فاضي أو `withOpening: false`». القياس عليها: طرف اتعمل على 1.9.251
   * صفه **مش فاضي** — موجود بقيمة قديمة (٠) و`withOpening: true` — ففضل ٠ في القايمة وكشفه ٥٠٠.
   * الشرط ده مش بيتحقق للطرف القديم أبدًا. القاعدة: الصف المخزّن مش مصدر في الوضع المحلي.
   */
  void res;
  return localOnly;
}

export const partyBalancesQuery = () =>  queryOptions({
    queryKey: ["party_balances"],
    queryFn: async () => {
      const res = await withOfflineFallback(
        "party_balances",
        async (): Promise<PartyBalancesRows> => {
          /**
           * **في الوضع المحلي الرصيد من الجهاز** (٢٣ ديسمبر ٢٠٢٦): مفيش سيرفر يجاوب، و`party_aging`
           * كان بيرجّع فاضي «بنجاح» فالشاشات تقول صفر. الأرصدة بتتحسب من نفس صفوف `readAll`
           * (`balancesOfParties`) — نفس دالة `/parties`.
           */
          // «مش عارف» زي «محلي»: مفيش سيرفر يتسأل، فالرقم من الجهاز.
          if (!mayPush()) {
            const map = await balancesOfParties();
            const rows = [...map.entries()].map(([key, balance]) => {
              const [party_type, party_id] = key.split(":");
              return { party_type: party_type as PartyBalanceRow["party_type"], party_id: party_id ?? "", balance };
            });
            return { rows, withOpening: true };
          }
          // الشكل اللي راجع من الدالة مش مضمون: صف واحد غريب ما يوقّعش الشاشة (بيتصفّى في
          // normalizePartyBalancesRows)، وهنا بس بنتأكد إن اللي بنعمله map مصفوفة فعلًا.
          const rowsOf = (rows: PartyBalanceRow[] | null): PartyBalanceRow[] =>
            (Array.isArray(rows) ? rows : []).map((r) => ({
              party_type: r.party_type,
              party_id: r.party_id,
              balance: Number(r.balance) || 0,
            }));
          const full = await supabase.rpc("party_balances_full" as never);
          if (!full.error) return { rows: rowsOf(full.data as PartyBalanceRow[] | null), withOpening: true };
          // Not on this database yet: answer from the older function, which leaves the opening
          // balance to the client.
          if (!missingFunction(full.error)) throw full.error;
          const { data, error } = await supabase.rpc("party_balances" as never);
          if (error) throw error;
          return { rows: rowsOf(data as PartyBalanceRow[] | null), withOpening: false };
        },
        { rows: [], withOpening: false },
        FIGURE_WAIT_MS,
      );
      /**
       * **«مش عارف» مش «مزامنة»** (٢٤ ديسمبر ٢٠٢٦، 1.9.257): الحالة الافتراضية للوضع `unknown` لحد ما
       * الشل يعلن قرار الشركة. ومعناها إن السيرفر مش مصدر أرقام دلوقتي — لكن `isLocalOnly()` بترجّع
       * false فيها، فالشرط القديم كان بيرجّع كاش `party_balances` الفاضي (`{rows: [], withOpening:false}`)
       * وكل عميل قديم يطلع ٠. القاعدة: الأرقام من المستندات إلا لما الإرسال يكون مسموح فعلًا (`sync`).
       */
      if (!balancesNeedRecompute(res, !mayPush())) return res;
      /**
       * **الرقم من المستندات** (٢٤ ديسمبر ٢٠٢٦): نفس دالة الكشف (`balancesOfParties`)، فالقايمة
       * والرئيسية والتحصيلات والكشف كلهم بيقروا رقم واحد. مفيش backfill: الحساب بيحصل من أول فتح.
       */
      const map = await balancesOfParties();
      return {
        rows: [...map.entries()].map(([key, balance]) => {
          const [party_type, party_id] = key.split(":");
          return { party_type: party_type as PartyBalanceRow["party_type"], party_id: party_id ?? "", balance };
        }),
        withOpening: true,
      };
    },
    staleTime: 30_000,
  });

/**
 * Cash each rep should be holding, added up by the database (member_cash() RPC).
 *
 * The custody screen used to download every invoice, every voucher and every expense in the company
 * to work out one number per rep, which on a slow link never finished. `unavailable` says the SQL
 * has not been run on this database yet, so the screen can keep its old on-phone calculation.
 */
export interface MemberCashRow {
  member_id: string;
  cash_sales: number;
  collected: number;
  spent: number;
  handed: number;
}

export const dataEpochQuery = () =>
  queryOptions({
    queryKey: ["data_epoch"],
    queryFn: async (): Promise<string | null> => {
      const uid = storedUserId();
      // البصمة اللي على الجهاز هي اللي بتخلي نسخة السطور تتقرا أوفلاين (`linesScopeKey`). من غير
      // مسار محلي هنا، كانت الشاشة الأولى بترمي أوفلاين — وكل النسخ المحلية تبقى غير مقروءة.
      const local = async (): Promise<string | null> => {
        const known = uid ? storedDataEpoch(uid) : null;
        if (known) setCurrentDataVersion(known);
        return known;
      };
      if (isOfflineNow()) return local();
      /**
       * **بصمة البيانات ليها مهلة** (٢٩ ديسمبر ٢٠٢٦): كانت بلا سقف، فنداء معلّق بيخلّي كل قراءة
       * مربوطة بالبصمة تستنى. المهلة ٨ ثواني، وبعدها البصمة المعروفة على الجهاز.
       */
      const epochCall = await withDeadline(supabase.rpc("data_epoch" as never), 8000).catch(() => null);
      if (!epochCall) return local();
      const { data, error } = epochCall as { data: unknown; error: { message?: string } | null };
      if (error) {
        if (missingFunction(error as never)) return null;
        // شبكة وقعت أو السيرفر ما ردّش: البصمة المعروفة على الجهاز أحسن من شاشة واقفة.
        if (isNetworkFailure(error)) return local();
        throw error;
      }
      const epoch = typeof data === "string" ? data : null;
      setCurrentDataVersion(epoch);
      return epoch;
    },
    staleTime: 60_000,
  });

/** One row per party with its age buckets, added up by the database (party_aging() RPC). */
export interface PartyAgingRow {
  party_type: "customer" | "supplier";
  party_id: string;
  d0_30: number;
  d31_60: number;
  d61_90: number;
  over90: number;
  owed: number;
  credit: number;
  oldest_days: number;
}

/**
 * The age buckets for every party, computed on the server. Working them out on the phone meant
 * downloading every invoice and payment in the company first, which on a slow connection never
 * finished and fell back to a copy saved before the import - so imported customers read as owing
 * nothing at all.
 *
 * `unavailable` says the SQL behind it has not been run on this database yet, so the screen can
 * keep its old local calculation instead of showing an empty list.
 */
export const partyAgingQuery = () =>
  queryOptions({
    queryKey: ["party_aging"],
    queryFn: () =>
      withOfflineFallback(
        "party_aging",
        async (): Promise<{ rows: PartyAgingRow[]; unavailable: boolean }> => {
          const { data, error } = await supabase.rpc("party_aging" as never);
          if (error) {
            if (missingFunction(error)) return { rows: [], unavailable: true };
            throw error;
          }
          return { rows: (data ?? []) as PartyAgingRow[], unavailable: false };
        },
        { rows: [] as PartyAgingRow[], unavailable: false },
        FIGURE_WAIT_MS,
      ),
    staleTime: 30_000,
  });

/** The newest invoice headers only - what the home screen lists. */
export const recentInvoicesQuery = () =>
  queryOptions({
    queryKey: ["invoices_recent", scopeKey()],
    queryFn: async () => {
      const rows = filterRowsForRep(
        await withOfflineFallback(
          // **الأحدث يكسب** (٢٧ ديسمبر ٢٠٢٦): لقطة `invoices_recent` كانت بتتقري كاحتياطي أوفلاين
          // وهي أقدم من `invoices` — نفس عيب القايمة. الاحتياطي بقى من نفس مصدر القايمة.
          "invoices",
          async () => {
            /**
             * **الرئيسية في الوضع المحلي من نفس قايمة الفواتير** (٢٥ ديسمبر ٢٠٢٦، قياس vc323: فاتورة
             * 00017 آجل ٤٠٠/١٠٠ — كارت العميل «المستحق ٣٠٠» صح، والرئيسية «بيع اليوم ٠» و«أحدث
             * الفواتير» آخرها 00015). الفرع ده كان بيروح للسيرفر، وهو فاضي في الوضع المحلي، فالقايمة
             * تفضل قديمة. نفس المصدر (المحفوظ + الطابور) = نفس الصفوف.
             */
            const localUid = storedUserId();
            if (localUid && isLocalOnly()) {
              const local = (await readOfflineEntry<Invoice[]>("invoices", localUid).catch(() => undefined)) ?? [];
              const merged = withPendingRows(local, pendingAsInvoices(readQueue(localUid)) as unknown as Invoice[]);
              return [...merged]
                .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))
                .slice(0, 6);
            }
            const { data, error } = await supabase
              .from("invoices")
              .select("*")
              .order("created_at", { ascending: false })
              .limit(6);
            if (error) throw error;
            return (data ?? []) as unknown as Invoice[];
          },
          [] as Invoice[],
        ),
        await repScopeNow(),
      );
      /**
       * **٦ صفوف بس، والقص بعد النداء** (٣٠ ديسمبر ٢٠٢٦، قياس المراجع: ١٠٨٤٠ صف · ٦.٨٨ ميجا ·
       * ١٠٠–١٤٠ ميجا زيادة في الرام).
       *
       * `withOfflineFallback` بيرجّع **القايمة الكاملة** من الكاش لما تكون موجودة، فالقص اللي جوه
       * الـloader (`.slice(0, 6)`) ما كانش بيتنفّذ أصلًا على جهاز فيه داتابيز مليانة — والـquery كانت
       * بتحفظ كل الفواتير في ذاكرة React Query كنسخة تانية من القايمة. الرئيسية بتعرض أحدث ٦، فده
       * اللي بيتحفظ.
       *
       * الترتيب هنا مش افتراض: الاحتياطي الأوفلاين مش مضمون إنه مرتّب، فبنرتّب بالأحدث ونقص.
       */
      return [...rows]
        .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))
        .slice(0, 6);
    },
    staleTime: 30_000,
  });

/**
 * The newest invoice headers only (the invoices screen's first paint). The full history still
 * loads in the background, so search over old invoices keeps working once it lands.
 */
export const invoicesFirstPageQuery = (limit = 300) =>
  queryOptions({
    queryKey: ["invoices_page", limit, scopeKey()],
    /**
     * **الصفحة مشتقّة، مش مصدر** (٢٦ ديسمبر ٢٠٢٦، قرار الوالد بعد خريطة المفاتيح).
     *
     * الصفحة كانت بتقرا نسختها المحفوظة `invoices_page:300:<scope>` — وهي نفسها اللي الـflush كان
     * بيكتب عليها صف واحد فوق الـ٣٠٠، فالقايمة كانت ترجع مستند واحد بعد أي تنقّل. دلوقتي الصفحة
     * بتتاخد من **المصدر الواحد** `invoicesForScreen` (المرآة + الطابور)، والنتيجة اللي بترجع من
     * السيرفر بتتضم لها. مفيش أي كتابة مستقلة في `invoices_page` تاني.
     */
    queryFn: async () => {
      const uid = storedUserId() ?? "";
      const scope = await repScopeNow();
      const fromServer = await withOfflineFallback(
        "invoices_page",
        async () => {
          const { data, error } = await supabase
            .from("invoices")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(limit);
          if (error) throw error;
          return (data ?? []) as unknown as Invoice[];
        },
        [] as Invoice[],
      ).catch(() => [] as Invoice[]);
      // صفحة القايمة: أحدث `limit` صف من الجهاز، مش الدفتر كله (قياس الذاكرة ٢٧ ديسمبر ٢٠٢٦).
      const onDevice = await invoicesForScreen(uid, { limit }).catch(() => [] as Invoice[]);
      const seen = new Set<string>();
      const merged: Invoice[] = [];
      for (const row of [...onDevice, ...(Array.isArray(fromServer) ? fromServer : [])]) {
        const id = row?.id ? String(row.id) : "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        merged.push(row);
      }
      merged.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
      return filterRowsForRep(merged.slice(0, limit), scope);
    },
    staleTime: 30_000,
  });

/**
 * One item's movements, read from its own invoice lines rather than from every invoice.
 *
 * The movement screen used to read invoice HEADERS, which carry no lines, so it always said
 * «لا توجد حركات» while the balance was right. This asks the lines for that item and brings the
 * invoice each line belongs to with it: small, bounded by the item's own history.
 */
export const productMovementsQuery = (productId: string) =>
  queryOptions({
    queryKey: ["product_movements", productId],
    queryFn: async (): Promise<Invoice[]> => {
      // With no connection, the lines kept for the reports answer for this item too: the movement
      // list is the item's history, and the screen must not sit on a spinner waiting for a request
      // that cannot finish.
      const fromDevice = async (): Promise<Invoice[]> => {
        const mirror = await readLinesMirror();
        if (mirror) {
          return mirror.rows
            .filter((r) => (r.invoice_items ?? []).some((it) => it.product_id === productId))
            .map((r) => ({
              ...r,
              invoice_items: (r.invoice_items ?? []).filter((it) => it.product_id === productId),
            }));
        }
        // مفيش مرايا بنود: بنجمّع حركة الصنف من اللي على الجهاز (فواتير + بنود) — نفس قاعدة شاشة
        // التقارير. قبل كده كانت الشاشة تقول «محتاجة نت» والصنف ورصيده على الجهاز.
        const onDevice = await invoicesWithLinesFromDevice(null);
        const mine = onDevice.filter((r) => (r.invoice_items ?? []).some((it) => it.product_id === productId));
        if (mine.length > 0) {
          return mine.map((r) => ({
            ...r,
            invoice_items: (r.invoice_items ?? []).filter((it) => it.product_id === productId),
          }));
        }
        // **الوضع المحلي: مفيش سيرفر يسأله** (٢٣ ديسمبر ٢٠٢٦، ٢٧٠): الشاشة كانت بتفضل «جارٍ تحميل
        // الحركات...» للأبد لأن القراءة بتروح للسيرفر اللي مش موجود. الصنف اللي مالوش حركة على
        // الجهاز ليه قايمة فاضية، مش شاشة مستنية.
        if (isLocalOnly()) return [];
        throw new NeedsConnectionError(NEEDS_CONNECTION_PAGE);
      };
      if (isLocalOnly() || isOfflineNow()) return fromDevice();
      // الصفحات بتيجي ورا بعض (١٠٠٠ في الصفحة)، فالسقف على القراءة كلها مش على صفحة واحدة.
      const bounded = await withDeadline(fetchAllPages(), MOVEMENTS_WAIT_MS);
      // شبكة معلّقة: حركة الصنف اللي على الجهاز بدل شاشة مستنية للأبد.
      if (bounded === null) return fromDevice();
      return bounded;

      async function fetchAllPages(): Promise<Invoice[]> {
      const pageSize = 1000;
      const out: Invoice[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("invoice_items")
          .select("*, invoice:invoices(id,number,invoice_type,party_name,created_at,stock_applied)")
          .eq("product_id", productId)
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as unknown as Array<
          Record<string, unknown> & { invoice?: Record<string, unknown> | null }
        >;
        for (const row of rows) {
          const head = row["invoice"] as Record<string, unknown> | null | undefined;
          if (!head) continue;
          const { invoice: _drop, ...line } = row;
          out.push({
            id: String(head["id"]),
            number: (head["number"] as number | null) ?? null,
            invoice_type: head["invoice_type"] as Invoice["invoice_type"],
            party_name: (head["party_name"] as string | null) ?? null,
            created_at: String(head["created_at"]),
            // Without this the movement list could not tell an invoice that never moved the stock.
            stock_applied: head["stock_applied"] !== false,
            invoice_items: [line as unknown as InvoiceItem],
          } as unknown as Invoice);
        }
        if (rows.length < pageSize) break;
      }
      return out;
      }
    },
  });

/**
 * What one item cost him, from supplier invoices, and from whom. Asked one item at a time on purpose:
 * his history is ten thousand invoices and sixty thousand lines, and loading all of it to answer a
 * question about one item is what made the price lookup hang. The server narrows by item id when the
 * line carries one, and by the first word of the name otherwise, because restored lines came in with
 * a name and no id; the caller matches the rest of the words.
 */
export interface PurchaseLineRow {
  product_name: string;
  product_id: string | null;
  price: number;
  /** كام وحدة أساس في وحدة سطر الشراء (كرتونة ٢٠ ⇒ ٢٠). ١ لما مش معروف. */
  unit_factor: number;
  /** خصم سطر الشراء بالنسبة المئوية، ٠–١٠٠. */
  discount: number;
  created_at: string;
  party_name: string | null;
}

export async function fetchPurchaseLines(
  productId: string | null,
  name: string,
  limit = 200,
): Promise<PurchaseLineRow[]> {
  const words = name
    .toLowerCase()
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064a")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w.length >= 2);
  const first = (words[0] ?? "").replace(/[%,()]/g, "");
  let q = supabase
    .from("invoice_items")
    .select(
      // **`unit_factor` و`discount` لازم يكونوا هنا** (باني الفواتير، ١٩ ديسمبر ٢٠٢٦): سطر شراء
      // سعره ٦٠٠ للكرتونة ومعاملها ٢٠ يعني ٣٠ للقطعة. من غير الحقلين، إصلاح «آخر سعر شراء بالوحدة
      // الأساس» كان بيقسم على `undefined` ⇒ بيحسب ٦٠٠ للقطعة، وقيمة المخزون والربح على كل بيعة بعدها
      // بتطلع غلط (١٠ كراتين = ١٢٠٬٠٠٠ بدل ٦٬٠٠٠). والخصم كان بيتجاهَل كمان.
      "product_name, product_id, price, unit_factor, discount, created_at, invoices!inner(invoice_type, party_name, created_at)",
    )
    .eq("invoices.invoice_type", "purchase")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (productId && first) q = q.or(`product_id.eq.${productId},product_name.ilike.%${first}%`);
  else if (productId) q = q.eq("product_id", productId);
  else if (first) q = q.ilike("product_name", `%${first}%`);
  else return [];
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r) => {
    const row = r as unknown as {
      product_name: string | null;
      product_id: string | null;
      price: number | null;
      unit_factor: number | null;
      discount: number | null;
      created_at: string;
      invoices: { party_name: string | null; created_at: string } | null;
    };
    return {
      product_name: row.product_name ?? "",
      product_id: row.product_id,
      price: Number(row.price) || 0,
      // معامل ٠ أو مش موجود = ١، وأي خصم بيتقيّد بين ٠ و١٠٠.
      unit_factor: Number(row.unit_factor) || 1,
      discount: Math.min(Math.max(Number(row.discount) || 0, 0), 100),
      created_at: row.invoices?.created_at ?? row.created_at,
      party_name: row.invoices?.party_name ?? null,
    };
  });
}

/** Invoices WITH their lines - only for screens that really need lines (reports, editing an invoice). */
export const invoicesFullQuery = () =>
  queryOptions({
    queryKey: ["invoices_full"],
    queryFn: () => fetchAllRows<Invoice>("invoices", "*, invoice_items(*)", "created_at", false),
  });

/**
 * The return invoices already made against ONE invoice, with their lines. Returns are what is left
 * to give back, so this is the only other history the return screen needs - never the whole file.
 */
export const returnInvoicesQuery = (sourceId: string) =>
  queryOptions({
    queryKey: ["returns_of", sourceId],
    queryFn: async (): Promise<Invoice[]> => {
      // أوفلاين: مرتجعات الفاتورة دي بتتجاب من نسخة الجهاز — شاشة الإرجاع ما تقفش عشان قايمة
      // مساعدة، والسقف الحقيقي للكمية جاي من سطور الفاتورة الأصلية نفسها.
      const fromDevice = async (): Promise<Invoice[]> => {
        const [headers, items] = await Promise.all([readSavedList<Invoice>("invoices"), readSavedList<InvoiceItem>("invoice_items")]);
        const mine = (headers ?? []).filter((i) => (i as { ref_invoice_id?: string | null }).ref_invoice_id === sourceId);
        return mine
          .map((i) => ({ ...i, invoice_items: (items ?? []).filter((it) => it.invoice_id === i.id) }))
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      };
      if (isOfflineNow()) return fromDevice();
      // ref_invoice_id is newer than the generated types (see fromAny).
      const res = await withDeadline(
        Promise.resolve(
          fromAny("invoices")
            .select(`${INVOICE_DOWNLOAD_COLS}, invoice_items(${ITEM_DOWNLOAD_COLS})`)
            .eq("ref_invoice_id", sourceId)
            .order("created_at", { ascending: false })
            .limit(500),
        ),
        NETWORK_WAIT_MS,
      );
      // مهلة أو شبكة معلّقة: الجهاز عنده المرتجعات، والشاشة ما تعلّقش.
      if (res === null) return fromDevice();
      const { data, error } = res;
      if (error) throw error;
      return (data ?? []) as unknown as Invoice[];
    },
  });

/** One party's invoice headers, paged: a party can have thousands, and one screen shows one invoice. */
async function fetchPartyInvoices(partyId: string): Promise<Invoice[]> {
  const pageSize = downloadPageSize();
  const out: Invoice[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("invoices")
      .select(INVOICE_DOWNLOAD_COLS)
      .eq("party_id", partyId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Invoice[];
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return out;
}

/**
 * One party's invoices (headers). The invoice screen's balance line only ever looks at that
 * party's history, so it no longer downloads the whole company's invoices to show one of them.
 * Offline it falls back to the mirrored list, which is filtered by party where it is used.
 */
export const partyInvoicesQuery = (partyId: string) =>
  queryOptions({
    queryKey: ["party_invoices", partyId, scopeKey()],
    // With nothing saved for "invoices" this comes back empty and marked not-loaded, instead of
    // throwing: a statement that cannot read its rows has to say so, not fall over.
    // This party's own rows are saved on the device under their own name, so a statement opens with
    // its rows and its balance without waiting for a link that is not there.
    // كشف الحساب كان بيورّي للمندوب فواتير مندوبين تانيين على نفس العميل (P75).
    queryFn: async () => {
      /**
       * **كشف الطرف ما يوريش فواتير طرف تاني** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع: `party_invoices`
       * بتاع المورد فيه فاتورة بيع على العميل، والعميل صفر).
       *
       * `withOfflineFallback("invoices", …, exactName)` بيرجع — لو مفيش نسخة للطرف نفسه — **قايمة
       * الشركة كلها**، وهي مش فلترة. فالطرف اللي مفيش له نسخة كان بياخد فواتير غيره. الفلترة هنا
       * بتضمن إن الصفوف اللي بتوصل الشاشة كلها `party_id` بتاع الطرف ده، سواء جت من السيرفر أو من
       * نسخة الجهاز.
       */
      const rows = await withOfflineFallback(
        "invoices",
        () => fetchPartyInvoices(partyId),
        [] as Invoice[],
        undefined,
        `party_invoices:${partyId}`,
      );
      const mine = (Array.isArray(rows) ? rows : []).filter((r) => String(r?.party_id ?? "") === String(partyId));
      // **النسخة العامة بتتضم قبل فلترة المندوب** (٢٨ ديسمبر ٢٠٢٦): الكشف ما يقفش على مرآة الطرف
      // الناقصة. الدمج بالـid، والفلترة بالمندوب بعديه عشان تفضل شغالة.
      const merged = mergePartyInvoices(mine, await localInvoicesOfParty(partyId), partyId);
      return stripInvoiceLines(filterRowsForRep(merged, await repScopeNow()));
    },
    staleTime: 30_000,
  });

/** One party's receipts and payment vouchers: a statement needs its own, not the whole company's. */
async function fetchPartyPayments(partyId: string): Promise<Payment[]> {
  const pageSize = 1000;
  const out: Payment[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("payments")
      .select("*")
      .eq("party_id", partyId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Payment[];
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return out;
}

/**
 * One party's vouchers. The statement used to filter them out of every payment in the company,
 * which on a phone meant waiting for a download that never finished and then reading an old copy.
 */
export const partyPaymentsQuery = (partyId: string) =>
  queryOptions({
    queryKey: ["party_payments", partyId, scopeKey()],
    /**
     * **سندات الطرف من نفس مصدر الكارت** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند القبض مش بيأثر على رصيد العميل»).
     *
     * الكشف كان بيقرا نسخة سندات **خاصة بالطرف** (`party_payments:<id>`)، والسند لما بيتحفظ بيتكتب
     * فيها **بس لو كانت موجودة** — يعني عميل عمره ما اتفتح كشفه على الموبايل كانت سنداته ما تظهرش في
     * كشفه أبدًا، والكشف يقول رصيد قديم والكارت يقول الرصيد الصح.
     *
     * القاعدة: الكشف والكارت رقم واحد. بنضم لسندات الطرف أي سند على **نسخة السندات العامة** بتاعته
     * (اللي الكارت بيحسب منها)، بنفس المعرّف، فما فيش سند بيتحسب مرتين.
     */
    queryFn: async () => {
      const listed = await withOfflineFallback(
        "payments",
        () => fetchPartyPayments(partyId),
        [] as Payment[],
        undefined,
        `party_payments:${partyId}`,
      );
      const mine = await localVouchersOfParty(partyId);
      /**
       * **الصف اللي على الجهاز بيكسب نسخة الطرف المخزّنة** (٢٨ ديسمبر ٢٠٢٦، بوابة `506dd7bb`:
       * كشف محمود عليان ١٢٣٬٣٧٨٫٠٠ والقاعدة فيها السند `S-16693` بـ٢٬٩٣٧٫٢٧ — الرقم على الشاشة
       * مش موجود في أي مكان في بياناته).
       *
       * الكشف بياخد `listed` (رد السيرفر أو **نسخة `party_payments:<id>` المخزّنة**) وبيضم عليها
       * نسخة الجهاز العامة **للجديد بس** (`!seen.has(id)`) — يعني السند اللي موجود في النسختين
       * بيتاخد بالنسخة المخزّنة القديمة. الاستعادة كتبت الصف الصح في المخزن، والنسخة الخاصة بالطرف
       * فضلت بالمبلغ القديم، فالكشف والرصيد اختلفوا.
       *
       * القاعدة زي كل مكان تاني: **الأحدث `updated_at` بيكسب**، وفي الوضع المحلي مفيش سيرفر فنسخة
       * الجهاز هي الحقيقة. مفيش رقم بيظهر على الشاشة ومش موجود على الجهاز.
       */
      const stampOf = (row: Payment): number => {
        const raw = (row as { updated_at?: string | null; created_at?: string | null }).updated_at ?? (row as { created_at?: string | null }).created_at;
        const at = raw ? Date.parse(raw) : NaN;
        return Number.isFinite(at) ? at : 0;
      };
      const byId = new Map<string, Payment>();
      for (const row of listed) if (row?.id) byId.set(row.id, row);
      for (const row of mine) {
        if (!row?.id) continue;
        const seen = byId.get(row.id);
        if (!seen) {
          byId.set(row.id, row);
          continue;
        }
        // نسخة الجهاز هي المصدر في الوضع المحلي، وإلا فالأحدث تاريخًا.
        if (isLocalOnly() || stampOf(row) > stampOf(seen)) byId.set(row.id, row);
      }
      return filterRowsForRep([...byId.values()], await repScopeNow());
    },
    staleTime: 30_000,
  });

/**
 * السندات اللي على **نسخة الجهاز العامة** لطرف واحد — نفس اللي رصيد الكارت بيتحسب منها.
 * قراءة بس: مفيش كتابة ومفيش شبكة، ولو الجهاز مش لاقي النسخة بترجّع فاضي.
 */
/**
 * **فواتير الطرف من نسخة الجهاز العامة** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على كشف حقيقي): كشف
 * «شنودة ادور» وصله **١٥ فاتورة من ١٦٤**، و«شنودة لويز» **٤ من ٧٨**، والرصيد طلع −142,966 و−58,031
 * بدل ٠٫٠٠ و4,272. السبب: `party_invoices:<id>` بتتكتب من الصفوف اللي اتحفظت على الجهاز بس
 * (`invoice-cache.ts:520-533`)، والقراءة بترجّعها في ٨٠٠ مللي قبل السيرفر (`offline-cache.ts:3297`).
 * السندات ما وقعوش في نفس المشكلة لأن `partyPaymentsQuery` بتضم عليها نسخة الجهاز العامة — ودلوقتي
 * الفواتير بتعمل نفس الحاجة، بنفس المنعرف بالـid.
 */
async function localInvoicesOfParty(partyId: string): Promise<Invoice[]> {
  try {
    const copy = await readOfflineEntry<Invoice[]>("invoices").catch(() => undefined);
    if (!Array.isArray(copy)) return [];
    return copy.filter((r) => r && String(r?.party_id ?? "") === String(partyId));
  } catch {
    return [];
  }
}

/**
 * دمج صفوف الطرف: رد السيرفر أولًا (بترتيبه)، وبعده أي فاتورة على الجهاز مش موجودة في الرد.
 * بلا تكرار بالـid، وأي صف لطرف تاني بيتشال من الناحيتين.
 */
export function mergePartyInvoices(
  server: Invoice[] | null | undefined,
  local: Invoice[] | null | undefined,
  partyId: string,
): Invoice[] {
  const matches = (r: Invoice | null | undefined): r is Invoice => !!r && String(r.party_id ?? "") === String(partyId);
  const listed = (Array.isArray(server) ? server : []).filter(matches);
  const seen = new Set(listed.map((r) => r.id).filter(Boolean) as string[]);
  const extra = (Array.isArray(local) ? local : []).filter((r) => matches(r) && r.id && !seen.has(r.id));
  return extra.length ? [...listed, ...extra] : listed;
}

async function localVouchersOfParty(partyId: string): Promise<Payment[]> {
  try {
    const copy = await readOfflineEntry<Payment[]>("payments").catch(() => undefined);
    if (!Array.isArray(copy)) return [];
    return copy.filter((p) => p && p.party_id === partyId);
  } catch {
    return [];
  }
}

/** The returns written against one invoice (a small, exact list instead of the whole history). */
export const invoiceReturnsQuery = (invoiceId: string) =>
  queryOptions({
    queryKey: ["invoice_returns", invoiceId],
    queryFn: async () => {
      const rows = await withOfflineFallback<Invoice[]>(
        "invoices",
        async (): Promise<Invoice[]> => {
          // ref_invoice_id is newer than the generated types (see fromAny).
          const { data, error } = await fromAny("invoices")
            .select("*")
            .eq("ref_invoice_id", invoiceId);
          if (error) throw error;
          return (data ?? []) as unknown as Invoice[];
        },
        [],
      );
      // With no connection the saved copy is the whole history, so keep only the invoices that
      // point back at this one. Without this every invoice looked like it had a return, and an
      // invoice that has a return cannot be edited.
      return (rows ?? []).filter((row) => row.ref_invoice_id === invoiceId);
    },
    staleTime: 30_000,
  });

/** Invoices WITH their lines created since `fromIso` (null = all), paged by invoice. */
/**
 * Where a resumed lines download carries on from: strictly older than (time, id).
 *
 * A timestamp alone is not a cursor. Invoices written in the same second - a shop that saves two
 * bills together, an import that stamps a whole day at 00:00 - sit on both sides of a page boundary,
 * and `created_at < X` skips every one of them that shares X. The phone then says the history is
 * downloaded while rows are missing, which is a wrong number in the books, not a slow screen. The
 * id is the tiebreaker that makes the cursor total.
 */
export function linesBeforeFilter(at: string, id: string): string {
  return `created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`;
}

async function fetchInvoicesWithLines(
  fromIso: string | null,
  /**
   * Called with each page as it arrives, before the next one is asked for.
   *
   * The whole walk used to be collected in memory and saved once at the end, so a step that ran past
   * its deadline threw away every page it had already paid for and the next attempt started from the
   * first one again. On a 5 KB/s link a year of lines is minutes of transfer, so that step could
   * never finish and never kept anything. Saving page by page makes the deadline cost one page.
   */
  onPage?: (rows: Invoice[]) => Promise<void>,
  /** Continue strictly before this (time, id): the rows already on the device are not asked again. */
  before?: { at: string; id: string } | null,
): Promise<Invoice[]> {
  // **البنود كانت بتنزل ٢٠٠ فاتورة في الطلب، طلب ورا طلب**: عند مينا (٣٨ ألف فاتورة) ده ١٩٠ طلب
  // متسلسل على ٦ كيلو/ث — ٣ دقايق قبل ما الشاشة تبقى صالحة (٢٠ ديسمبر ٢٠٢٦).
  // دلوقتي: صفحة أكبر بكتير، و٤ صفحات في نفس الوقت على نت محترم، والكتابة على الجهاز كل ٥ صفحات
  // بدل كل صفحة. الصفحة ما تتعداش الحد اللي الطلب الواحد يقدر يرجع في مهلة معقولة: ١٠٠٠ فاتورة
  // ببنودها ≈ ٢ ميجا، وعلى ٦ كيلو/ث الطلب الواحد ده بيقعد دقايق فنقصناها على النت البطيء.
  const pageSize = isSlowNetwork() ? 250 : 1000;
  const inFlight = isSlowNetwork() ? 1 : 4;
  const saveEveryPages = 5;
  const out: Invoice[] = [];
  const fetchPage = async (from: number): Promise<Invoice[]> => {
    let q = supabase
      .from("invoices")
      .select(`${INVOICE_DOWNLOAD_COLS}, invoice_items(${ITEM_DOWNLOAD_COLS})`)
      .order("created_at", { ascending: false })
      // Descending too: the cursor walks (created_at, id) in one direction, so a page boundary that
      // lands in the middle of a group of equal timestamps cannot skip the rest of the group.
      .order("id", { ascending: false });
    if (before) q = q.or(linesBeforeFilter(before.at, before.id));
    else if (fromIso) q = q.gte("created_at", fromIso);
    const { data, error } = await q.range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Invoice[];
    noteDownloadBytes(JSON.stringify(rows).length);
    return rows;
  };
  let pendingPages: Invoice[][] = [];
  let unsaved = 0;
  const flush = async () => {
    for (const page of pendingPages) if (page.length && onPage) await onPage(page);
    pendingPages = [];
    unsaved = 0;
  };
  for (let from = 0; ; from += inFlight * pageSize) {
    const batch = await Promise.all(Array.from({ length: inFlight }, (_, k) => fetchPage(from + k * pageSize)));
    let done = false;
    for (const rows of batch) {
      // Pages come newest first, so stopping here cuts the OLDEST lines, and the date of the last
      // row in hand is what gets written down as the window the phone really holds.
      if (rows.length === 0) {
        done = true;
        break;
      }
      out.push(...rows);
      pendingPages.push(rows);
      unsaved += 1;
      if (rows.length < pageSize || overDownloadCap()) {
        done = true;
        break;
      }
    }
    if (done || unsaved >= saveEveryPages) await flush();
    if (done) break;
  }
  return out;
}

/**
 * The reports and profits screens: invoices with their lines, only for the period they show.
 * They used to download every line ever written (67k rows, 68 sequential pages) to display one
 * month, and then filtered it on the phone.
 */
/**
 * الفواتير ببنودها من اللي على الجهاز — لما نسخة البنود (المرايا) مش موجودة أو مش مغطية الفترة.
 *
 * الشاشات بتحفظ الفواتير وبنودها في مخزنها أصلاً؛ الدالة دي بتجمّعهم بدل ما الشاشة المالية تقول
 * «محتاجة نت» وهي حاملة البيانات (مينا، ١٦ ديسمبر ٢٠٢٦). فاتورة من غير بنود في المخزن ما بتتضافش:
 * صفر مكان الحقيقة أسوأ من الاعتراف بالنقص.
 */
export function attachLinesToInvoices(headers: Invoice[], items: InvoiceItem[], fromIso: string | null): Invoice[] {
  /**
   * **الفاتورة اللي بلا بنود بتفضل** (٢٢ ديسمبر ٢٠٢٦): الدالة كانت بترمي أي فاتورة مالهاش سطور في
   * المخزن اللي على الجهاز — والفواتير المستوردة بلا بنود كانت **تختفي من التقرير خالص** على مسار
   * الجهاز (مبيعات وعدد فواتير أقل من الأونلاين). مسار السيرفر بيرجّعها بـ`invoice_items: []`،
   * و`buildReport` عندها فرع للي بلا بنود، فالمسارين بقوا زي بعض.
   */
  if (headers.length === 0) return [];
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const it of items) {
    const key = it.invoice_id;
    if (!key) continue;
    const rows = byInvoice.get(key);
    if (rows) rows.push(it);
    else byInvoice.set(key, [it]);
  }
  const out: Invoice[] = [];
  for (const head of headers) {
    if (fromIso && head.created_at < fromIso) continue;
    out.push({ ...head, invoice_items: byInvoice.get(head.id) ?? [] });
  }
  return out;
}

/**
 * **قايمة التقرير من نفس مصدر الرئيسية** (٢٧ ديسمبر ٢٠٢٦).
 *
 * «مين الفواتير الموجودة» كان ليه مصدرين: الرئيسية وشاشة الفواتير بيقروا `invoicesQuery`
 * (اتحاد مخازن الجهاز + صفوف المستندات + الطابور)، والتقرير بيقرا **مرآة البنود**، والمرآة بتتكتب
 * من رد السيرفر بس. فصف موجود على الجهاز ومش راجع من السيرفر كان يظهر في الفواتير ويغيب عن
 * التقرير — والمرآة المقصوصة (`overDownloadCap`) كانت تتخزن كأنها مغطّية الفترة، فالتقرير يفضل
 * على ٦ فواتير والجهاز حامل آلاف.
 *
 * القاعدة: **العضوية من قايمة واحدة** (`invoicesQuery`)، والمرآة/السيرفر **للبنود بس**. الدالة دي
 * بتاخد الرؤوس من القايمة وتلزق عليها البنود بالمعرّف؛ الفاتورة اللي مالهاش بنود بتفضل موجودة
 * بـ`invoice_items: []` (زي مسار السيرفر بالحرف)، فمفيش فاتورة تختفي لأن بنودها مش على الجهاز.
 *
 * `fromIso` هو نفس حد التقرير (`reportFromIso`)، فالنافذة زي ما هي والناتج بيتغيّر مصدره بس.
 */
export function withLinesFromHeaders(headers: Invoice[], linesRows: Invoice[], fromIso: string | null): Invoice[] {
  /**
   * **قايمة مش موجودة مش قايمة فاضية** (٢٨ ديسمبر ٢٠٢٦، كونسول البوابة على شاشة بحث الأصناف:
   * `TypeError: Cannot read properties of undefined (reading 'length')` عند أول رسم). الاستعلام بيرجّع
   * `undefined` قبل أول قراءة، والافتراضي في الشاشة (`= []`) بيمسك `undefined` بس مش `null` ولا
   * شكل تاني. الدالة بتاخد الافتراضي بنفسها، فما توقعش الشاشة اللي بتناديها.
   */
  const heads = Array.isArray(headers) ? headers : [];
  const rowsIn = Array.isArray(linesRows) ? linesRows : [];
  // النسخة لسه ما نزلتش: قايمة فاضية مش إجابة، واللي معانا من البنود أولى من صفر.
  if (heads.length === 0) return rowsIn;
  const byId = new Map<string, Invoice>();
  for (const row of rowsIn) if (row && row.id) byId.set(row.id, row);
  const out: Invoice[] = [];
  for (const head of heads) {
    if (!head || !head.id) continue;
    if (fromIso && String(head.created_at ?? "") < fromIso) continue;
    const lines = byId.get(head.id)?.invoice_items;
    out.push({ ...head, invoice_items: lines ?? [] });
  }
  return out;
}

/** الفواتير ببنودها من مخزن الشاشات على الجهاز. فاضية لما الجهاز مش حامل حاجة. */
async function invoicesWithLinesFromDevice(fromIso: string | null): Promise<Invoice[]> {
  // بنقرا بنفس الطريقة اللي شاشة الفواتير بتقرا بيها قايمتها — نفس المخزن، نفس المفتاح.
  const [headers, items] = await Promise.all([readSavedList<Invoice>("invoices"), readSavedList<InvoiceItem>("invoice_items")]);
  const attached = attachLinesToInvoices(headers ?? [], items ?? [], fromIso);
  /**
   * **قايمة `invoice_items` مفيش حد بيكتبها في الوضع المحلي** (٢٦ ديسمبر ٢٠٢٦، قياس حيّ على vc371:
   * القايمة فيها ٣ فواتير بـ٧٥٠ ج.م والتقرير «0 فاتورة بيع»، و`/uncosted` «0 بند»). الحفظ بيكتب
   * المستند نفسه (`invoice:<id>`) والميرور، مش القايمة دي — فالتقرير كان بيسأل عن مفتاح فاضي دايمًا.
   * القاعدة: القارئ يقرا من اللي الكاتب بيكتب فيه. بنكمّل من صفوف المستندات، وبناخد البنود من
   * `invoice_items` اللي جوّه الصف لو موجودة.
   */
  const uid = storedUserId() ?? "";
  if (!uid) return attached;
  const docs = await readInvoiceDocuments<Invoice>(uid).catch(() => [] as Invoice[]);
  if (docs.length === 0) return attached;
  /**
   * **صف المستند بيدخل التقرير دايمًا** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع: تقرير الشهر ١٬٩٠٠ و٣ فواتير
   * والرئيسية ٣٬١٥٠ و٦ — الفرق ١٬٢٥٠ في ٣ فواتير مستوردة). الشرط القديم كان بيرجع بدري لما قايمة
   * `invoice_items` فيها أي سطر، فالفواتير اللي عايشة في صفوف المستندات بس ما كانتش بتتضاف أبدًا،
   * والرقم يطلع ناقص بثقة زائفة. الرأس لوحده كفاية للتقرير (بيجمع `invoice.total`).
   */
  const have = new Set((headers ?? []).map((h) => h.id));
  const extra = docs.filter((d) => d && d.id && !have.has(d.id));
  /**
   * **مفيش رجوع بدري هنا** (٢٨ ديسمبر ٢٠٢٦، بوابة: ١٦ فاتورة محلية بلا بنود في التصدير). كان بيرجع
   * لما كل المستندات موجودة في الرؤوس — والبنود اللي في المستندات بس (الفواتير المحلية) ما كانتش
   * بتوصل أبدًا. دلوقتي بنكمّل للبنود، والاتحاد في `unionInvoiceLines`.
   */
  // البنود: قايمة `invoice_items` الأول، وبعدها بنود صف المستند نفسه، وبعدها بنود المستندات لما
  // القايمة تبقى فاضية (زي ما كانت) — من غير ما نعدّ نفس السطر مرتين.
  const listLines = (items ?? []) as InvoiceItem[];
  const inline: InvoiceItem[] = [];
  for (const d of extra) {
    const its = (d as { invoice_items?: InvoiceItem[] }).invoice_items;
    for (const it of its ?? []) {
      if (!it) continue;
      inline.push((it as { invoice_id?: string }).invoice_id ? it : ({ ...it, invoice_id: d.id } as InvoiceItem));
    }
  }
  /**
   * **بنود المستندات بتتضاف دايمًا، مش بس لما القايمة فاضية** (٢٨ ديسمبر ٢٠٢٦): القايمة فيها
   * ٥٤٬٢٨٧ سطر، فبنود المستندات كانت بتتخطى خالص، والفاتورة اللي بنودها في المستند بس (المحلية)
   * تطلع بلا بنود. الاتحاد بالمعرّف، والقايمة الأولوية.
   */
  return attachLinesToInvoices(
    [...(headers ?? []), ...extra],
    unionInvoiceLines([...listLines, ...inline], docs as Array<{ id?: string | null; invoice_items?: InvoiceItem[] | null }>),
    fromIso,
  );
}

export const invoicesWithLinesSinceQuery = (fromIso: string | null) =>
  queryOptions({
    queryKey: ["invoices_lines_since", fromIso ?? "all", scopeKey()],
    // كل الطرق (السيرفر، المرايا، مخزن الشاشات) بتمر من هنا، فالفلتر بيتحط مرة واحدة.
    queryFn: async (): Promise<Invoice[]> =>
      filterRowsForRep(await invoicesWithLinesSinceRows(fromIso), await repScopeNow()),
    staleTime: 30_000,
  });

/**
 * **بنود «بحث الأصناف»** (٢٨ ديسمبر ٢٠٢٦، البوابة: صفر نتيجة لاسم موجود في ٣٬٦٥٥ بند).
 *
 * البحث كان بياخد **العضوية والبنود** من نداء واحد (`invoicesWithLinesSinceQuery`). ولما الفترة
 * «كل الفترات» (`fromIso = null`)، `linesCoverPeriod` بترفض المرآة — نافذة سنتين ما ينفعش تدّعي إنها
 * كل التاريخ — فالنداء بيروح على `invoicesWithLinesFromDevice`، اللي بياخد الرؤوس من قايمة
 * `invoices` **المقصوصة** (`slimInvoices` بتشيل `invoice_items`) وبنودها من قايمة `invoice_items`
 * اللي مفيش حد بيكتبها في السيرفر. النتيجة: صفر سطر، والشاشة تقول «مفيش بنود بالاسم ده في كل
 * الفترات» — وهي ما بحثتش في حاجة.
 *
 * هنا: البنود من أوسع نسخة على الجهاز (المرآة) مع **بداية نافذتها**، عشان الشاشة تقول بحثت من إمتى
 * بدل ما تدّعي إنها غطّت كل التاريخ.
 */
export const itemSearchLinesQuery = () =>
  queryOptions({
    queryKey: ["item_search_lines", scopeKey()],
    queryFn: async (): Promise<Invoice[]> => {
      /**
       * **كل بند على الجهاز، مش آخر نافذة من المرآة** (٢٨ ديسمبر ٢٠٢٦، البوابة: البحث على الجهاز
       * رجّع ٦ بنود والجهاز حامل ٥٤٬٢٨٧). المرآة نافذتها بتنزل على قد الكاب (٣٠ يوم عند مينا)، فلو
       * البحث قرا منها بس يبقى «بحث» في آخر شهر وسمّاه «كل الفترات».
       *
       * بنود الجهاز عايشة في تلات أماكن — والاتحاد هو الحقيقة:
       * ١) المرآة (`LINES_KEY`): فواتير ببنودها من السيرفر، وأوسع نسخة كاملة لما تكون نافذتها واسعة.
       * ٢) قايمة `invoice_items`: الاسترجاع بيكتبها كاملة (٥٤٬٢٨٧ صف).
       * ٣) صفوف المستندات (`invoice:<id>`): الشاشة بتفتح الفاتورة منها، وبنودها جوّاها.
       * الشكل اللي بيرجع: صف لكل فاتورة فيه `id` و`invoice_items` بس — كفاية لـ`withLinesFromHeaders`،
       * والتاريخ والفرع والفترة بيتفلتروا على رؤوس `invoicesQuery` في الشاشة.
       */
      const uid = storedUserId() ?? (await lastUserId()) ?? "";
      /**
       * **الاتحاد بالمعرّف، مش بالجمع**: نفس السطر موجود في المرآة وفي قايمة `invoice_items` (وفي
       * صف المستند كمان)، ولو اتجمع مرتين «٦ بنود» تبقى «١٢» و«٣٬٥٠٢» تبقى «٧٬٠٠٤».
       */
      const byInvoice = new Map<string, Map<string, InvoiceItem>>();
      const add = (its: ReadonlyArray<Record<string, unknown> | InvoiceItem> | undefined) => {
        for (const raw of its ?? []) {
          const it = raw as { invoice_id?: string; id?: string } | null;
          const inv = String(it?.invoice_id ?? "");
          if (!inv) continue;
          const key = String(it?.id ?? `${it?.invoice_id}:${JSON.stringify(raw)}`);
          const list = byInvoice.get(inv);
          if (list) list.set(key, raw as InvoiceItem);
          else byInvoice.set(inv, new Map([[key, raw as InvoiceItem]]));
        }
      };
      const mirror = await readLinesMirror().catch(() => undefined);
      for (const row of mirror?.rows ?? []) if (row?.id) add(row.invoice_items);
      const listed = (await readSavedList<InvoiceItem>("invoice_items").catch(() => undefined)) ?? [];
      add(listed);
      // صفوف المستندات: بنود الاسترجاع بتتعاش جواها، وبنقراها لما القايمة مش موجودة (زي ما بيعمل
      // `invoicesWithLinesFromDevice`) — عشان ما نحمّلش ١٠ آلاف مستند كل مرة على شاشة البحث.
      /**
       * **بنود المستندات بتتضاف دايمًا من فهرس مخزّن** (٢٨ ديسمبر ٢٠٢٦): قبل كده كانت بتتقرا بس لما
       * القايمة فاضية، فبنود الفواتير المحلية (اللي في المستندات بس) ما كانتش بتظهر في البحث.
       * القراءة بتحصل مرة واحدة، والفهرس بيتبني تاني بعد أي حفظ.
       */
      if (uid) {
        const docs = await readInvoiceDocuments<Invoice>(uid).catch(() => [] as Invoice[]);
        for (const [id, lines] of docLinesByInvoice(uid, docs)) {
          if (byInvoice.has(id)) continue;
          byInvoice.set(id, new Map(lines.map((line) => [String((line as { id?: unknown }).id ?? JSON.stringify(line)), line as InvoiceItem])));
        }
      }
      return [...byInvoice.entries()].map(([id, items]) => ({ id, invoice_items: [...items.values()] }) as unknown as Invoice);
    },
    staleTime: 30_000,
  });

async function invoicesWithLinesSinceRows(fromIso: string | null): Promise<Invoice[]> {
    const saved = async (): Promise<Invoice[] | undefined> => {
      const mirror = await readLinesMirror();
      if (!mirror) return undefined;
      // The saved window has to start at or before the period asked for. A shorter window would
      // show a smaller total with the same confidence as the real one, so it is refused instead.
      if (!linesCoverPeriod(mirror.fromIso, fromIso)) return undefined;
      markServedFromDevice("invoices_lines_since", mirror.savedAt);
      return fromIso ? mirror.rows.filter((r) => r.created_at >= fromIso) : mirror.rows;
    };
    // With no connection, answer from the device at once: the request cannot finish, and the
    // screen used to sit on its spinner waiting for it.
    // نسخة البنود (المرايا) مش موجودة أو مش مغطية الفترة: بنجمّع من مخزن الشاشات (فواتير + بنود)
    // قبل ما نقول «محتاجة نت». الشاشات بتحفظ الفواتير وبنودها أصلاً، والصورة اللي مينا بعتها
    // (١٦ ديسمبر ٦:٥٣) كانت شاشة تقارير واقفة على رسالة نت والجهاز حامل الأرقام.
    const fromDevice = async (): Promise<Invoice[] | undefined> => {
      const mirrorRows = await saved();
      if (mirrorRows) return mirrorRows;
      const onDevice = await invoicesWithLinesFromDevice(fromIso);
      if (onDevice.length === 0) return undefined;
      markServedFromDevice("invoices_lines_since", Date.now());
      return onDevice;
    };
    if (isOfflineNow()) {
      const rows = await fromDevice();
      if (rows) return rows;
      /**
       * **جهاز محلي فاضي = «مفيش»، مش خطأ** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: `/uncosted` بتقع بـ
       * «حصل خطأ في الشاشة دي»). الشاشة كانت بتستقبل استثناء لما بنود الفواتير مش على الجهاز،
       * والراوت بيعرض شاشة خطأ. في الوضع المحلي مفيش سيرفر يجيب منها، والقايمة الفاضية هي الحقيقة.
       */
      if (isLocalOnly()) return [];
      // **باسم اللي ناقص، مش نص عام** (٢٠ ديسمبر ٢٠٢٦): الشاشة كانت تقول «الصفحة دي محتاجة نت»
      // واللي ناقص فعلًا بنود الفواتير. الاسم بيمكّن مينا يعرف ينزّل إيه بدل ما يفتكر إن البرنامج
      // عايز شبكة.
      throw new NeedsConnectionError(MISSING_LINES);
    }
    try {
      const uidForToken = storedUserId();
      const token = uidForToken ? linesToken(uidForToken) : undefined;
      const rows = await withDeadline(fetchInvoicesWithLines(fromIso));
      if (rows) {
        /**
         * **رد مقصوص مش مرآة** (٢٧ ديسمبر ٢٠٢٦): `fetchInvoicesWithLines` بيوقف عند
         * `overDownloadCap()` وبيرجّع اللي معاه، والمرآة كانت بتتكتب من الرد ده وتُعتبر مغطّية
         * للفترة (`linesCoverPeriod`). يعني تقرير الشهر يفضل على أول صفحة للأبد — ٦ فواتير
         * والجهاز حامل آلاف. الرد المقصوص بيتعرض زي ما هو، **وما بيتخزّنش**.
         */
        if (!overDownloadCap()) {
          // Keep what came back, so the next time the network is gone this period is here.
          void saveLinesFromQuery(rows, fromIso, undefined, token).catch(() => undefined);
        }
        return rows;
      }
      // The request is still hanging: the phone says it is online but nothing is going through.
      // نفس القاعدة: اللي على الجهاز أولى من رسالة «محتاجة نت».
      const fallback = await fromDevice();
      if (fallback) return fallback;
      if (isLocalOnly()) return [];
      throw new NeedsConnectionError(MISSING_LINES);
    } catch (e) {
      const rows = await fromDevice();
      if (rows) return rows;
      // نفس القاعدة في مسار الاستثناء: محلي فاضي = قايمة فاضية، مش شاشة خطأ.
      if (isLocalOnly()) return [];
      throw e;
    }
}

/**
 * Whether the lines saved on the device can answer a period truthfully.
 *
 * The saved window starts at `mirrorFromIso` and runs to now. A period that starts before it is
 * only partly saved, so it cannot be shown: a total that silently leaves out the first weeks is
 * worse than a screen that says it needs the connection.
 */
export function linesCoverPeriod(mirrorFromIso: string | null, fromIso: string | null): boolean {
  if (!mirrorFromIso) return true; // every line ever written was saved
  if (!fromIso) return false; // "all" is never covered by a window
  return fromIso >= mirrorFromIso;
}

/**
 * How far back the lines kept on the device reach. The reports open with no connection inside it.
 *
 * A year, not a quarter: his reporting periods are the month, the quarter and the year, and a
 * report that says «محتاجة نت» for the year he actually asks for is a report that does not work
 * offline. 366 covers a leap year; anything older than that is genuinely outside the copy, and only
 * that case keeps the honest message. At his size this is roughly 20 MB on the device (measured on
 * a representative invoice: about 2.1 KB per invoice with four lines, 10,600 invoices), kept in
 * IndexedDB rather than the 5 MB localStorage fallback.
 *
 * Two years now: the reports he compares against are two years of his old program, so a report for
 * «العام اللي فات» was the one he asked for and the copy did not hold. Doubling the window doubles
 * the copy (about 40 MB at his size) and it is still IndexedDB; a first download on a weak
 * connection that cannot finish falls back to 90, 30 or 7 days instead of saving nothing.
 */
export const LINES_MIRROR_DAYS = 730;
/**
 * What the first download keeps of the lines: a year. Two years is about ٤٠ ميجا on Mena's account,
 * which no phone finishes on the connection he has; a year is ~٩ ميجا and the older lines are asked
 * for one invoice at a time when he opens one. `FULL_HISTORY_DAYS` is still there for the button
 * that asks for the rest on purpose.
 */
export const LINES_WINDOW_DAYS = 365;
/**
 * What "كل الفواتير" means when he asks for the rest of his history in one tap. Long enough to hold
 * any account the app has (the oldest invoice on the largest one is well inside ten years), and it
 * is only asked for on demand, never on the first run.
 */
export const FULL_HISTORY_DAYS = 3650;

/**
 * Saves the last 90 days of invoice lines to the device, once a day, so the reports, the profits
 * and the uncosted screen open with no connection. A rep's own invoices are a small slice of this.
 */
/**
 * Saves the last N days of invoices with their lines. Answers whether anything was saved: a run
 * that saved nothing is a step that did not fill the phone, and the caller has to know.
 */
export async function warmLinesMirror(
  userId: string,
  days = LINES_MIRROR_DAYS,
  force = false,
  onProgress?: (rows: number, total: number) => void,
): Promise<boolean> {
  if (!userId || isOfflineNow()) return false;
  const token = linesToken(userId);
  const existing = await readLinesMirror(userId);
  // Fresh is not the same as wide enough: a phone that only managed 30 days on a weak connection
  // would otherwise keep that short copy for twelve hours and refuse the year it was asked for.
  const wantFrom = Date.now() - days * 24 * 60 * 60 * 1000;
  const fresh = !!existing && Date.now() - existing.savedAt < 12 * 60 * 60 * 1000;
  const wideEnough =
    !!existing && (existing.fromIso === null || Date.parse(existing.fromIso) <= wantFrom + 60 * 60 * 1000);
  if (!force && fresh && wideEnough) {
    linesMirrorError = null;
    return true;
  }
  // A long window on a big account can be a slow query; a shorter one still covers the month the
  // reports open on, so a failure narrows the window instead of leaving nothing saved.
  // The cap decides the window, not the calendar: a company whose rows already used most of the
  // twenty megabytes starts at three months instead of trying a year it cannot finish.
  const spent = downloadBytesUsed();
  const startDays = spent > DOWNLOAD_CAP_BYTES * 0.6 ? 90 : days;
  const reasons: string[] = [];
  for (const d of [startDays, 180, 90, 30, 7]) {
    try {
      const from = new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
      // Where to carry on from: the oldest row already on the device, when it is inside this window.
      // Without this every attempt after a cut started at the newest invoice again, so a walk that
      // could not finish in one go could never finish at all.
      const oldestSaved = existing && existing.rows.length
        ? existing.rows.reduce((a, b) =>
            a.created_at < b.created_at || (a.created_at === b.created_at && a.id < b.id) ? a : b,
          )
        : null;
      const resumeBefore =
        oldestSaved && Date.parse(oldestSaved.created_at) >= Date.parse(from)
          ? { at: oldestSaved.created_at, id: oldestSaved.id }
          : null;
      // عدّاد للعرض بس (بنود الفواتير — X / Y)، ومالوش لازمة يعلّق الخطوة: من غير مهلة كان
      // نداء واحد معلّق بيوقف تنزيل البنود كله (وكان كمان بيعلّق اختبار offline.test.ts لخمس
      // ثواني على شبكة مش موجودة). صفر = «مش عارفين»، والتنزيل بيكمّل.
      const totalLines = (await withDeadline(countOfTable("invoice_items"), 3000).catch(() => null)) ?? 0;
      let savedRows = existing?.rows.length ?? 0;
      const savePage = async (page: Invoice[]) => {
        const oldestPage = page[page.length - 1]?.created_at ?? from;
        await saveLinesFromQuery(page, oldestPage, userId, token);
        // تقدّم مقروء: البنود كتير (٦٧٬٩٥٤ عند مينا) والواحد لازم يشوف إنه بيمشي مش واقف.
        savedRows += page.reduce((n, inv) => n + (inv.invoice_items?.length ?? 0), 0);
        onProgress?.(savedRows, totalLines);
      };
      const rows = await fetchInvoicesWithLines(from, savePage, resumeBefore);
      // An empty answer is not a window. Widening the saved copy to a year on nothing would make
      // the reports print a small total for a year the copy does not actually hold, which is the
      // one thing worse than saying the copy is missing.
      if (rows.length === 0 && (existing?.rows.length ?? 0) > 0) continue;
      // What the phone really holds: the oldest row it got, not the window it asked for. A run that
      // stopped at the cap must not claim a year it never reached.
      const oldest = rows.length ? (rows[rows.length - 1]?.created_at ?? from) : from;
      await saveLinesFromQuery(rows, oldest, userId, token);
      linesMirrorError = null;
      return true;
    } catch (e) {
      /* try a shorter window */
      // السبب الحقيقي بيتسجل — «رجعت false» لوحدها مابتقولش للمستخدم ولا للمطوّر إيه اللي وقع.
      const err = e as { message?: string; code?: string; status?: number } | null;
      reasons.push(`${d}d: ${[err?.status ? `HTTP ${err.status}` : null, err?.code ?? null, err?.message ?? String(e)]
        .filter(Boolean)
        .join(" — ")}`);
    }
  }
  // كل النوافذ وقعت. الدالة بترجع false زي عقدها الأصلي (الاختبارات والنداءات بتعتمد عليه)، والسبب
  // الحقيقي بيتسجل هنا عشان الخطوة تقوله بدل «lines mirror not saved» الصامتة.
  linesMirrorError = reasons.join(" · ") || "مفيش محاولة اتسجلت";
  return false;
}

/** آخر سبب فشل لنسخة البنود: بيمتلاش لما كل النوافذ تفشل، وبيتفضّى لما واحدة تنجح. */
let linesMirrorError: string | null = null;
export function lastLinesMirrorError(): string | null {
  return linesMirrorError;
}

/**
 * Every invoice line (heavy). The reports screen reads it, and so does the backup: the invoice
 * without its lines is not a document, and the backup is built from the phone alone.
 *
 * It is mirrored to the device like the other lists, waits as long as the answer takes, and insists
 * on the server's own row count — a short list of lines is a report and a backup that are both wrong.
 */
export const invoiceItemsQuery = () =>
  queryOptions({
    queryKey: ["invoice_items"],
    /**
     * **البنود من الجهاز في الوضع المحلي، ومفيش ثلاث محاولات في الطريق** (٢٢ ديسمبر ٢٠٢٦، مينا:
     * «فتح فاتورة دقيقة كاملة»). القايمة ١٢٫٥ ميجا، وكانت بـ`NO_DEADLINE` و`retry: 3` — يعني الشاشة
     * اللي بتفتحها تستنى دقيقة قبل ما ترسم حاجة.
     */
    retry: false,
    queryFn: () => {
      const uid = storedUserId();
      if (uid && isLocalOnly()) {
        return readOfflineEntry<InvoiceItem[]>("invoice_items", uid).then((rows) => (Array.isArray(rows) ? rows : []));
      }
      return withOfflineFallback(
        "invoice_items",
        (signal) => fetchAllRows<InvoiceItem>("invoice_items", "*", "invoice_id", true, signal, true),
        [] as InvoiceItem[],
        NETWORK_WAIT_MS,
        undefined,
        // A page that fails must not be answered with a half list: the read retries, and the screen
        // shows «لسه بتنزل» with a button instead of a backup that quietly lost nine thousand
        // invoices' lines.
        true,
      );
    },
    staleTime: 10 * 60_000,
    retryDelay: (attempt: number) => Math.min(2000 * (attempt + 1), 8000),
  });

/** Specific invoices by id, with their lines: a return's original, which may sit outside the period. */
export const invoicesByIdsQuery = (ids: string[]) =>
  queryOptions({
    queryKey: ["invoices_by_ids", [...ids].sort().join(",")],
    enabled: ids.length > 0,
    // Never blocks a report: with no connection the return keeps the figure it already has.
    queryFn: async (): Promise<Invoice[]> => {
      const out: Invoice[] = [];
      for (const id of ids) {
        try {
          const inv = await liveInvoice(id);
          if (inv) out.push(inv);
        } catch {
          /* offline: the paper keeps what it has */
        }
      }
      return out;
    },
  });

/** Lines of one party's invoices (price history for the new-invoice screen). */
/**
 * The picked party's invoice lines from the device: the same 90-day mirror the reports keep. Offline
 * this is what «آخر سعر للعميل» reads, instead of an empty price history on a sale he is writing with
 * no signal.
 */
async function partyItemsFromDevice(partyId: string): Promise<InvoiceItem[]> {
  const mirror = await readLinesMirror();
  if (!mirror) return [];
  const out: InvoiceItem[] = [];
  for (const inv of [...mirror.rows].sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))) {
    if (inv.party_id !== partyId) continue;
    for (const it of inv.invoice_items ?? []) out.push({ ...it, invoice_id: inv.id } as InvoiceItem);
  }
  return out;
}

export const partyItemsQuery = (partyId: string) =>
  queryOptions({
    queryKey: ["party_items", partyId],
    queryFn: async (): Promise<InvoiceItem[]> => {
      if (isOfflineNow()) return partyItemsFromDevice(partyId);
      try {
        // نفس القاعدة: سقف للانتظار، وبعده تاريخ الجهاز بدل شاشة معلّقة.
        const rows = await withDeadline(fetchPartyItems(partyId), NETWORK_WAIT_MS);
        if (rows === null) return partyItemsFromDevice(partyId);
        return rows;
      } catch {
        // A connection that says it is up and answers nothing: the device still has the history.
        return partyItemsFromDevice(partyId);
      }
    },
  });

async function fetchPartyItems(partyId: string): Promise<InvoiceItem[]> {
  const { data, error } = await supabase
        .from("invoice_items")
        .select("*, invoices!inner(party_id)")
        .eq("invoices.party_id", partyId)
        // Newest first before the cap: the screen reads the newest price off these rows, and an
        // unordered 5,000 could stop before the newest invoice and hand back last year's price.
        .order("created_at", { referencedTable: "invoices", ascending: false })
        .limit(5000);
  if (error) throw error;
  return (data ?? []) as unknown as InvoiceItem[];
}

/**
 * سقف قراءة حركة الصنف: الصفحات بتيجي ورا بعض (١٠٠٠ في الصفحة)، فمحاولة واحدة بتحتاج أطول من
 * قراءة قايمة واحدة — لكن من غير سقف الشاشة ممكن تفضل معلّقة للأبد على شبكة «متصل وميت».
 */
const MOVEMENTS_WAIT_MS = NETWORK_WAIT_MS * 3;

/** A row of the purchase-price lookup: one purchase line, with the invoice it came from. */
export interface PurchasePriceRow {
  id: string;
  product_name: string;
  unit: string;
  qty: number;
  price: number;
  /** معامل الوحدة على السطر (١٢ للكرتونة). السعر بيتقسم عليه ليصبح سعر وحدة أساس. */
  unit_factor?: number | null;
  invoice_id: string;
  invoices: { party_name: string | null; created_at: string };
}

/**
 * The purchase-price lookup from the device: the same 90-day lines mirror the reports keep, read
 * for purchase invoices whose line name matches. Without it the search said «لا توجد فواتير شراء
 * بهذا الاسم» on a phone with no signal — a statement about his own history that was simply false.
 */
/** فواتير الشراء ببنودها من صفوف المستندات على الجهاز — بديل المرآة في الوضع المحلي. */
async function devicePurchaseRows(userId?: string | null): Promise<Invoice[]> {
  const uid = userId ?? storedUserId() ?? "";
  if (!uid) return [];
  const docs = await readInvoiceDocuments<Invoice>(uid).catch(() => [] as Invoice[]);
  return (docs ?? []).filter((d) => d && d.invoice_type === "purchase" && Array.isArray((d as { invoice_items?: unknown[] }).invoice_items));
}

export async function purchasePricesFromDevice(name: string, userId?: string | null): Promise<PurchasePriceRow[]> {
  const mirror = await readLinesMirror(userId);
  /**
   * **الوضع المحلي: المرآة مش دايمًا موجودة** (٢٧ ديسمبر ٢٠٢٦، مينا: «الاستعلام عن السعر بيحمّل ومش
   * شغال»). مرآة البنود بتتكتب من رد السيرفر، وفي الوضع المحلي مفيش رد — فالدالة كانت ترجّع فاضي
   * والاستعلام يفضل «جارٍ البحث». البديل: صفوف المستندات (`invoice:<id>`) اللي الحفظ بيكتب فيها
   * البنود، ونفس الفلترة بالحرف.
   */
  const rows: Invoice[] = mirror ? mirror.rows : await devicePurchaseRows(userId);
  const q = name.trim().toLowerCase();
  const out: PurchasePriceRow[] = [];
  for (const inv of [...rows].sort((a, b) => (String(a.created_at) < String(b.created_at) ? 1 : -1))) {
    if (inv.invoice_type !== "purchase") continue;
    for (const it of inv.invoice_items ?? []) {
      if (!String(it.product_name ?? "").toLowerCase().includes(q)) continue;
      out.push({
        id: it.id ?? "",
        product_name: it.product_name ?? "",
        unit: it.unit ?? "",
        qty: it.qty,
        price: it.price,
        unit_factor: Number(it.unit_factor) || 1,
        invoice_id: inv.id,
        invoices: { party_name: inv.party_name ?? null, created_at: String(inv.created_at ?? "") },
      });
      if (out.length >= 100) return out;
    }
  }
  return out;
}

/** Past purchase prices for an item name, filtered on the server (the purchase-price lookup). */
export const purchasePriceItemsQuery = (name: string) =>
  queryOptions({
    queryKey: ["purchase_price_items", name],
    queryFn: async (): Promise<PurchasePriceRow[]> => {
      const q = name.trim();
      if (!q) return [];
      /**
       * **الوضع المحلي مفيش سيرفر** (٢٧ ديسمبر ٢٠٢٦): كان بيضرب طلب `invoice_items` ويفضل معلّق على
       * «جارٍ البحث...» للأبد. نفس قاعدة الفاتورة: صفر طلبات سيرفر في الوضع المحلي.
       */
      if (isLocalOnly()) return purchasePricesFromDevice(q);
      if (isOfflineNow()) return purchasePricesFromDevice(q);
      // الشبكة ممكن تكون «متصل» وميتة: من غير مهلة القراءة دي كانت تفضل معلّقة للأبد.
      const res = await withDeadline(
        Promise.resolve(
          supabase
            .from("invoice_items")
            .select(
              // `unit_factor` لازم: السعر على السطر ممكن يكون لكرتونة (١٢)، وسعر «آخر سعر» بيتحسب
              // لكل وحدة أساس. من غيره التكلفة تطلع ×١٢ والربح غلط لكل بيعة بعدها.
              "id, product_name, unit, qty, price, unit_factor, invoice_id, invoices!inner(invoice_type, party_name, created_at)",
            )
            .ilike("product_name", `%${q}%`)
            .eq("invoices.invoice_type", "purchase")
            .limit(100),
        ),
        NETWORK_WAIT_MS,
      );
      if (res === null) return purchasePricesFromDevice(q);
      const { data, error } = res;
      if (error) {
        // A connection that answers with an error still leaves the device copy: an empty answer
        // would read as "you never bought this".
        return purchasePricesFromDevice(q);
      }
      return (data ?? []) as unknown as PurchasePriceRow[];
    },
  });

async function readPaymentRowsForQuery(): Promise<Payment[]> {
      const uid = storedUserId();
      if (uid && isLocalOnly()) {
        const local = await readOfflineEntry<Payment[]>("payments", uid).catch(() => undefined);
        const rows = Array.isArray(local) ? local : [];
        const merged = withPendingRows(rows, pendingAsPayments(readWrites(uid)));
        markListComplete("payments", merged.length);
        return stripInvoiceLines(filterRowsForRep(merged, await repScopeNow()));
      }
      const rows = await withOfflineFallback(
        "payments",
        async (signal) => {
          const rows = await fetchAllRowsResumable<Payment>("payments", "*", "created_at", false, signal, (await repScopeNow()).filtering ? (await repScopeNow()).userId ?? null : null);
          markListComplete("payments", rows.length);
          return rows;
        },
        [] as Payment[],
        NETWORK_WAIT_MS,
      );
      void confirmStoredCopy("payments", rows.length);
      return stripInvoiceLines(filterRowsForRep(rows, await repScopeNow()));
}

export const paymentsQuery = () =>
  queryOptions({
    queryKey: ["payments", scopeKey()],
    /**
     * **الجهاز الأول، ومفيش انتظار بلا سقف** (٢٢ ديسمبر ٢٠٢٦، مينا: «فتح فاتورة دقيقة كاملة»).
     *
     * كانت بـ`NO_DEADLINE` وبتروح للسيرفر الأول: شاشة الفاتورة بتفتحها، فكانت بتستنى سحب **كل**
     * السندات قبل ما ترسم. القاعدة: نسخة الجهاز ترد فورًا، والسيرفر يحدّث في الخلفية.
     */
    retry: false,
    queryFn: readPaymentRowsForQuery,
  });

/**
 * How many invoices and vouchers the server holds: the yardstick the device's own copy is measured
 * against.
 *
 * A balance computed on the phone can only be right when the phone holds every document. The two
 * counts are two tiny answers (no rows), so the device can tell whether its list is short, and say
 * how many documents are missing instead of printing a number that looks complete.
 */
export interface DocCounts {
  invoices: number;
  payments: number;
}

export const docCountsQuery = () =>
  queryOptions({
    queryKey: ["doc_counts"],
    /**
     * **العدّاد بيعدّ اللي على الجهاز دايمًا** (٢٥ ديسمبر ٢٠٢٦، vc282).
     *
     * مينا: «البرنامج يفتح من بيانات التليفون على طول». كان العدّاد بيسأل السيرفر في وضع `sync`
     * بمهلة `FIGURE_WAIT_MS` = **١٥ ثانية** — وأي شاشة بتستنى العدّاد كانت تقف ١٥ ثانية على شاشة
     * بيضا مكتوب تحتها «النت بطيء — لسه بنحاول». والعدّاد أصلًا بيعدّ حاجة تانية غير اللي على
     * الشاشة (السيرفر) — فمصدرين لنفس الرقم.
     *
     * دلوقتي: مصدر واحد، من الجهاز (`readAll` بيدمج الطابور)، صفر انتظار شبكة. المستندات اللي
     * لسه ما نزلتش بتظهر في شريط التنزيل، مش في العدّاد.
     */
    queryFn: async () => {
      /**
       * **نفس مصدر القايمة بالحرف** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: القايمة تعرض فاتورتين و
       * `doc_counts` يقول ٠، والرئيسية `{}`). العدّاد كان بيقرا `readAll` — وده مسار تالت غير
       * `invoicesQuery` وغير `local-db`. القاعدة: رقم واحد، دالة واحدة.
       */
      /**
       * **المعرّف في الوضع المحلي** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع: `doc_counts` = ٠ وفيه ١٠٬٦٧٦
       * مستند، و`local-db:ready:v1` متجمّد). `storedUserId()` بترجّع `null` في الوضع المحلي،
       * فـ`invoicesForScreen("")` بتتخطى مسح المستندات وبترجّع قوايم فاضية ⇒ صفر. نفس المعرّف اللي
       * `readAll` بيستخدمه (`lastUserId`) عشان العدّاد والقايمة يقرأوا بنفس المفتاح.
       */
      const uid = storedUserId() ?? (await lastUserId().catch(() => null)) ?? "";
      /**
       * **نفس فلتر القايمة بالحرف** (٢٩ ديسمبر ٢٠٢٦): البانر كان بيقول «ناقص ٩ مستندات» وده واقف
       * عند ٩ للأبد. السبب إن العدّاد بيعدّ `invoicesForScreen` كلها، والقايمة اللي بتغذّي الأرصدة
       * بتمر على `filterRowsForRep` (نطاق المندوب) — فالمستندات اللي برّه النطاق بتتحسب «ناقصة»
       * وهي موجودة على الجهاز. رقم ناقص ثابت مش تنزيل، وخلّى كل طرف يطلع «ناقص».
       * العدّاد دلوقتي بيفلتر بنفس الفلتر، فالناقص الحقيقي بس هو اللي بيتعدّ.
       */
      const [screenInvoices, payments] = await Promise.all([
        invoicesForScreen(uid).catch(() => readAll("invoices").catch(() => [] as Invoice[])),
        readAll("payments").catch(() => []),
      ]);
      const invoices: Invoice[] = filterRowsForRep(screenInvoices as Invoice[], await repScopeNow());
      // **المستند بإجمالي صفر أو سالب ما يتعدّش** (٢٨ ديسمبر ٢٠٢٦): ١٢ فاتورة كده في بيانات
      // ٢٧/١٢، أثرها على الرصيد صفر، وكانت بتزوّد العدّاد وتظهر في التقارير كمستند.
      const counted = invoices.filter((inv) => countsAsDocument(inv as { total?: number | null }));
      return { invoices: counted.length, payments: payments.length } as DocCounts;
    },
    staleTime: 60_000,
  });

/**
 * Cheques (شيكات). A cheque is money later, so it is its own table: the customer's balance only
 * moves when it is marked محصل, and that is done by recording an ordinary payment with method
 * «شيك» — the same rows every balance and collection screen already reads.
 */
export const chequesQuery = () =>
  queryOptions({
    queryKey: ["cheques"],
    queryFn: () =>
      withOfflineFallback(
        "cheques",
        async (): Promise<Cheque[]> => {
          // fromAny: the table is newer than the generated Database types.
          const { data, error } = await fromAny("cheques")
            .select("*")
            .order("due_date", { ascending: true })
            .limit(2000);
          if (error) throw error;
          return (data ?? []) as Cheque[];
        },
        [] as Cheque[],
      ),
  });

/** The fields a person fills in; status and the payment link are set by collecting or returning. */
export type ChequeDraft = Pick<
  Cheque,
  "customer_id" | "customer_name" | "amount" | "cheque_number" | "bank" | "due_date" | "notes"
>;

export async function saveCheque(c: ChequeDraft, newId?: string) {
  guardCommand("cheques");
  // معرّف من الجهاز زي السند: الطابور والفحص السريع بيبعتوا نفس المستند مرتين، وبنفس المعرّف
  // التاني بيقع على الأول (كان شيك ٥٠٠٠ يطلع صفين = ١٠٠٠٠ في شاشة الشيكات).
  const { data, error } = newId
    ? await fromAny("cheques").upsert({ id: newId, ...c }, { onConflict: "id", ignoreDuplicates: true }).select("id")
    : await fromAny("cheques").insert(c).select("id");
  if (error) throw error;
  // إعادة المحاولة بنفس المعرّف: الصف موجود، وده نجاح مش رفض.
  if (newId && (!data || (data as unknown[]).length === 0)) return;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function updateCheque(id: string, patch: Partial<Cheque>) {
  guardCommand("cheques");
  const { data, error } = await fromAny("cheques").update(patch).eq("id", id).select("id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/**
 * The cheque's own day, at noon UTC: the date it was written for, never the moment the button was
 * pressed. Noon UTC is 13:00–15:00 in Cairo, so the day it lands on in the app is the same day on
 * any phone — building local noon instead put the cheque a day out on a device far from Cairo.
 */
export function chequeDay(dueDate: string): string {
  const day = String(dueDate ?? "").trim().slice(0, 10);
  const at = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(at) ? new Date(at).toISOString() : new Date().toISOString();
}

/**
 * The day a collected cheque turns into money: the day it was collected, not the day written on it.
 *
 * A cheque dated 20/12 that clears on 14/12 brings the cash in on the 14th, so the customer's
 * balance has to drop that day. The payment used to carry the cheque's due date, which left the
 * balance wrong until the due date came round. Noon UTC keeps the Cairo day stable on any phone,
 * the same as chequeDay.
 */
export function collectedOn(now: Date = new Date()): string {
  return chequeDay(cairoDay(now));
}

/**
 * Cleared at the bank: the money is real now, so it becomes a payment on the customer's account.
 *
 * The id is made on the device when the collection is queued, so a retry after a lost answer lands
 * on the same row instead of a second receipt. The database then answers 23505, which means the
 * money is already there - not a failure.
 */
export async function collectCheque(c: Cheque, paymentId?: string) {
  guardCommand("cheques");
  // **يوم التحصيل هو يوم الضغط، مش يوم المزامنة.** الشيك اللي بيتحصّل أوفلاين بيتسجل على يوم الضغط
  // على الشاشة (`pendingAsPayments` بتقرا `w.createdAt`)، ولما الطابور يتزامن بعدين كان السند
  // و`collected_at` بيتكتبوا بالنهاردة: تحصيل ٣٠ ديسمبر بيتزامن ٢ يناير ينتقل من ديسمبر ليناير في
  // كشف العميل وفي كارت «محصل الشهر ده» (١٨ ديسمبر ٢٠٢٦). يوم الضغط هو اللي بيمشي.
  const day = c.collected_at ? chequeDay(cairoDay(c.collected_at)) : collectedOn();
  const { data, error } = await fromAny("payments")
    .insert({
      ...(paymentId ? { id: paymentId } : {}),
      party_type: "customer",
      party_id: c.customer_id,
      party_name: c.customer_name,
      amount: c.amount,
      method: "شيك",
      reference: c.cheque_number,
      notes: c.notes,
      created_at: day,
    })
    .select("id");
  if (error && String((error as { code?: string }).code ?? "") !== "23505") throw error;
  const paymentId2 = (data as Array<{ id?: string }> | null)?.[0]?.id ?? paymentId ?? null;
  // **الشرط على الحالة**: جهازين ضغطوا «اتحصل» في نفس اللحظة كانوا بيسجّلوا وصلتين قبض لنفس الشيك
  // والعميل بيتخصم مرتين (مني، ١٨ ديسمبر ٢٠٢٦). الشيك «تحت التحصيل» بس هو اللي بيتحول.
  // **الشيك المرتجع بيتحصّل تاني**: الزرار بيظهر لأي شيك مش `collected` (يعني `returned` كمان)،
  // لكن الشرط كان `pending` بس → صفر صفوف → الكود يمسح وصل القبض اللي لسه مُنشأ ويرمي
  // «already collected» (رسالة غلط، محدش حصّله)، والشيك يفضل مرتجع والرصيد على العميل
  // (١٨ ديسمبر ٢٠٢٦). الحالتين اللي بيتحصلوا: تحت التحصيل، والمرتجع.
  const { data: moved, error: moveErr } = await fromAny("cheques")
    .update({ status: "collected", collected_at: day, returned_at: null, payment_id: paymentId2 })
    .eq("id", c.id)
    .in("status", ["pending", "returned"])
    .select("id");
  if (moveErr) throw moveErr;
  if (!moved || (moved as unknown[]).length === 0) {
    // مفيش صف اتحرك: يا إحنا اللي حصّلناه قبل كده (محاولة تانية بعد رد ضاع)، يا حد تاني حصّله.
    const { data: now } = await fromAny("cheques").select("id,status,payment_id").eq("id", c.id).limit(1);
    const row = (now as Array<{ status?: string; payment_id?: string | null }> | null)?.[0];
    if (row?.status === "collected" && row.payment_id && row.payment_id === paymentId2) return;
    // وصل قبض بتاعنا مالوش لازمة: الشيك اتحصّل على جهاز تاني.
    if (paymentId2) await fromAny("payments").delete().eq("id", paymentId2).then(() => undefined, () => undefined);
    throw new NotAllowedError("already collected");
  }
}

/**
 * Editing a cheque that was already collected has to move its payment too, otherwise the customer's
 * balance keeps the old amount and the statement disagrees with the cheque.
 */
export async function editCheque(c: Cheque, patch: ChequeDraft) {
  if (c.payment_id) {
    const { error } = await fromAny("payments")
      .update({
        party_id: patch.customer_id,
        party_name: patch.customer_name,
        amount: patch.amount,
        reference: patch.cheque_number,
        notes: patch.notes,
      })
      .eq("id", c.payment_id);
    if (error) throw error;
  }
  // The collection day stays the day it was collected: editing the due date or the amount of a
  // cheque that already cleared must not move the money to another day in the statement.
  await updateCheque(c.id, { ...patch });
}

/** Bounced: take back the payment the cheque had added, so the balance tells the truth again. */
export async function returnCheque(c: Cheque, paymentId?: string) {
  // الدفعة بتتشال بالـ`payment_id` أو بالمعرّف اللي اتعمل على الجهاز وقت التحصيل: الشيك اللي
  // اتحصّل أوفلاين لسه معندوش `payment_id` في الصف، فالدفعة كانت بتفضل على حساب العميل للأبد.
  const payId = c.payment_id ?? paymentId ?? null;
  if (payId) {
    // **`select("id")`**: الـRLS بترجّع نجاح بصفر صفوف، فالوصل كان بيفضل على حساب العميل
    // والشيك يتعلّم «مرتجع» — الشركة تخسر ١٢,٠٠٠ من حساب عميل (١٨ ديسمبر ٢٠٢٦).
    const { data: gone, error } = await fromAny("payments").delete().eq("id", payId).select("id");
    if (error) throw error;
    if (!gone || (gone as unknown[]).length === 0) {
      const { data: still } = await fromAny("payments").select("id").eq("id", payId).limit(1);
      if (still && (still as unknown[]).length > 0) throw new NotAllowedError("no rows");
    }
    // القاعدة على الجهاز بتشيل السند **بالمعرّف** (٢٨ ديسمبر ٢٠٢٦) — بدل قص القايمة اللي مسح سندات حقيقية.
    notePaymentDeleted(storedUserId() ?? "", payId);
  }
  await updateCheque(c.id, {
    status: "returned",
    returned_at: new Date().toISOString(),
    collected_at: null,
    payment_id: null,
  });
}

export async function deleteCheque(c: Cheque, paymentId?: string) {
  guardCommand("cheques");
  const payId = c.payment_id ?? paymentId ?? null;
  if (payId) {
    // **`select("id")`**: الـRLS بترجّع نجاح بصفر صفوف، فالوصل كان بيفضل على حساب العميل
    // والشيك يتعلّم «مرتجع» — الشركة تخسر ١٢,٠٠٠ من حساب عميل (١٨ ديسمبر ٢٠٢٦).
    const { data: gone, error } = await fromAny("payments").delete().eq("id", payId).select("id");
    if (error) throw error;
    if (!gone || (gone as unknown[]).length === 0) {
      const { data: still } = await fromAny("payments").select("id").eq("id", payId).limit(1);
      if (still && (still as unknown[]).length > 0) throw new NotAllowedError("no rows");
    }
    // القاعدة على الجهاز بتشيل السند **بالمعرّف** (٢٨ ديسمبر ٢٠٢٦) — بدل قص القايمة اللي مسح سندات حقيقية.
    notePaymentDeleted(storedUserId() ?? "", payId);
  }
  const { data, error } = await fromAny("cheques").delete().eq("id", c.id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/**
 * قوائم الأسعار. سعر القايمة هو الافتراضي في الفاتورة، وآخر سعر للعميل بيظهر جنبه كمرجع.
 * القايمة الافتراضية («تجزئة») بتتخلق مع الشركة، وأسعارها بتبدأ من سعر بيع الصنف نفسه.
 */
export const priceListsQuery = () =>
  queryOptions({
    queryKey: ["price_lists"],
    queryFn: () =>
      withOfflineFallback(
        "price_lists",
        async (): Promise<PriceList[]> => {
          // fromAny: newer than the generated Database types.
          // القايمة الافتراضية فوق دايمًا، وبعدها الأحدث إنشاءً (P55/P55b): «تجزئة» هي اللي بيبيع
          // بيها كل يوم، والباقي اللي لسه اتعمل هو اللي بيتحط فيه أسعار دلوقتي. `is_default` هو
          // اللي بيقول الافتراضية — مش مكانها في القايمة.
          const { data, error } = await fromAny("price_lists")
            .select("*")
            .order("is_default", { ascending: false })
            .order("created_at", { ascending: false })
            .order("name", { ascending: true });
          if (error) throw error;
          return (data ?? []) as PriceList[];
        },
        [] as PriceList[],
      ),
  });

/** أسعار كل القوايم مرة واحدة: شاشة القوايم، والفاتورة أوفلاين (بتفلتر منها بالـlist_id). */
async function fetchAllPriceListPrices(): Promise<PriceListPrice[]> {
  const { data, error } = await fromAny("price_list_prices")
    .select("id, list_id, product_id, price")
    .order("list_id")
    .order("product_id")
    .limit(50000);
  if (error) throw error;
  return (data ?? []) as PriceListPrice[];
}

export const priceListPricesQuery = () =>
  queryOptions({
    queryKey: ["price_list_prices"],
    queryFn: () => withOfflineFallback("price_list_prices", fetchAllPriceListPrices, [] as PriceListPrice[]),
  });

/**
 * أسعار قايمة واحدة: ده اللي الفاتورة بتحتاجه. أوفلاين مش بياخد «آخر قايمة اتقريت» — ده كان بيحط
 * أسعار قايمة عميل على عميل تاني. اللي بيتاخد نسخة الجدول كله (نفس مفتاح شاشة القوايم) وتتفلتر
 * بالـlist_id، فالقايمة بتسعّر أوفلاين من غير ما تخلط قايمتين.
 */
export const priceListPricesForQuery = (listId: string | null) =>
  queryOptions({
    queryKey: ["price_list_prices", listId],
    enabled: !!listId,
    queryFn: async (): Promise<PriceListPrice[]> => {
      if (!listId) return [];
      const fromDevice = async () =>
        (await withOfflineFallback("price_list_prices", fetchAllPriceListPrices, [] as PriceListPrice[])).filter(
          (r) => r.list_id === listId,
        );
      if (isOfflineNow()) return fromDevice();
      try {
        const { data, error } = await fromAny("price_list_prices")
          .select("id, list_id, product_id, price")
          .eq("list_id", listId)
          .limit(20000);
        if (error) throw error;
        return (data ?? []) as PriceListPrice[];
      } catch {
        // A connection that says it is up and answers nothing: the device copy still prices the sale.
        return fromDevice();
      }
    },
  });

/**
 * **سعر قايمة على الجهاز كصف حقيقي** (٢٥ ديسمبر ٢٠٢٦، vc278): في الوضع المحلي الكتابة كانت بتروح
 * الطابور بس، فالشاشة تقول «مفيش أصناف مسعّرة» والنسخة الاحتياطية تصدّر الجدول فاضي.
 */
/**
 * **الطلبية «تمت» على الجهاز كصف حقيقي** (٢٥ ديسمبر ٢٠٢٦، vc283).
 *
 * المراجع حوّل طلبية لفاتورة على vc281: الفاتورة اتحفظت، بس الطلبية فضلت «مفتوحة» وفيها زرار
 * «حوّلها فاتورة» تاني — دوسة تانية = فاتورة مكررة ومخزون يتخصم مرتين. السبب: `markOrderInvoiced`
 * بتكتب على السيرفر، والشركة المحلية مالهاش سيرفر؛ و`markQueuedOrderInvoiced` بتلمس الطابور بس،
 * والطلبية اللي اتبعتت خلاص مش في الطابور. النسخة اللي على الجهاز (اللي `ordersQuery` بتقراها)
 * مكانش حد بيعلّمها حاجة.
 */
export async function markOrderInvoicedOnDevice(orderId: string, invoiceId: string): Promise<void> {
  const uid = await currentUserId().catch(() => null);
  if (!uid || !orderId) return;
  const saved = (await readOfflineEntry<Order[]>("orders", uid).catch(() => undefined)) ?? [];
  if (!saved.length) return;
  let hit = false;
  const next = saved.map((o) => {
    if (o.id !== orderId) return o;
    hit = true;
    return { ...o, status: "done" as Order["status"], invoice_id: invoiceId };
  });
  if (hit) await writeOfflineEntry(uid, "orders", { data: next, savedAt: Date.now() }).catch(() => undefined);
}

export async function saveListPriceOnDevice(listId: string, productId: string, price: number): Promise<void> {
  const uid = await currentUserId().catch(() => null);
  if (!uid || !listId || !productId) return;
  const saved = (await readOfflineEntry<PriceListPrice[]>("price_list_prices", uid).catch(() => undefined)) ?? [];
  const next = upsertListPriceRow(saved, listId, productId, Math.max(0, Math.round(price * 100) / 100));
  await writeOfflineEntry(uid, "price_list_prices", { data: next, savedAt: Date.now() }).catch(() => undefined);
}

export async function savePriceList(name: string, id?: string, newId?: string) {
  guardCommand("price_lists");
  const clean = name.trim();
  if (!clean) throw new Error("الاسم فاضي");
  const { data, error } = id
    ? await fromAny("price_lists").update({ name: clean }).eq("id", id).select("id")
    : newId
      ? await fromAny("price_lists").upsert({ id: newId, name: clean }, { onConflict: "id", ignoreDuplicates: true }).select("id")
      : await fromAny("price_lists").insert({ name: clean }).select("id");
  if (error) throw error;
  // إعادة المحاولة بنفس المعرّف: القايمة موجودة، وده نجاح مش رفض.
  if (!id && newId && (!data || (data as unknown[]).length === 0)) return;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function deletePriceList(id: string) {
  guardCommand("price_lists");
  const { data, error } = await fromAny("price_lists").delete().eq("id", id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/** قايمة واحدة افتراضية للشركة: تعليم واحدة بيشيل العلامة من الباقي. */
export async function setDefaultPriceList(id: string) {
  // الافتراضية الحالية بتتقرا الأول: لو التحديث الجديد رجع صفر صفوف، بنرجّعها زي ما كانت بدل ما
  // نسيب الشركة بلا قايمة افتراضية (الفاتورة الجديدة كانت تاخد سعر الصنف مش سعر القايمة).
  const { data: before } = await fromAny("price_lists").select("id").eq("is_default", true);
  const previous = (before as Array<{ id?: string }> | null)?.[0]?.id ?? null;
  const { error: clear } = await fromAny("price_lists")
    .update({ is_default: false })
    .eq("is_default", true);
  if (clear) throw clear;
  const { data, error } = await fromAny("price_lists").update({ is_default: true }).eq("id", id).select("id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) {
    // القايمة مش على السيرفر: نرجّع الافتراضية القديمة، والخطأ يظهر للمستخدم.
    if (previous) await fromAny("price_lists").update({ is_default: true }).eq("id", previous);
    throw new NotAllowedError("no rows");
  }
}

/** سعر صنف في قايمة: يتحفظ أو يتعدل، وسعر صفر معناه «مش في القايمة». */
export async function setListPrice(listId: string, productId: string, price: number) {
  const value = Math.max(0, Math.round(price * 100) / 100);
  if (value === 0) {
    const { error } = await fromAny("price_list_prices")
      .delete()
      .eq("list_id", listId)
      .eq("product_id", productId);
    if (error) throw error;
    return;
  }
  const { error } = await fromAny("price_list_prices").upsert(
    { list_id: listId, product_id: productId, price: value },
    { onConflict: "list_id,product_id" },
  );
  if (error) throw error;
}

/** القايمة الافتراضية، أو إنشاء واحدة لو الشركة لسه من غيرها. */
export async function ensureDefaultPriceList(): Promise<string | null> {
  const { data, error } = await supabase.rpc("ensure_default_price_list" as never);
  if (error) throw error;
  return (data as string | null) ?? null;
}

export async function setCustomerPriceList(customerId: string, listId: string | null) {
  const { error } = await fromAny("customers")
    .update({ price_list_id: listId })
    .eq("id", customerId);
  if (error) throw error;
}

export const expensesQuery = () =>
  queryOptions({
    queryKey: ["expenses", scopeKey()],
    queryFn: async () => {
      const rows = await withOfflineFallback(
        "expenses",
        (signal) => fetchAllRows<Expense>("expenses", "*", "created_at", false, signal),
        [] as Expense[],
      );
      return stripInvoiceLines(filterRowsForRep(rows, await repScopeNow()));
    },
  });

/** An invoice with its lines from the 90-day copy kept for the reports, when it is in it. */
async function invoiceFromLinesMirror(id: string): Promise<Invoice | undefined> {
  /**
   * **قراءة الميرور ليها سقف هنا** (٢٨ ديسمبر ٢٨ ديسمبر ٢٠٢٦، مينا: «فاتورة مش فاتحه» واقفة على «لسه
   * بتتقرا»). من ١.٩.٤١٦ الميرور بقى **يتقري في الوضع المحلي** (الختم المحلي)، وقراءته معناها قراءة
   * نص ١٤ ميجا و`JSON.parse` له — على الخيط الرئيسي. شاشة الفاتورة بتستدعيها في أول فتح، فالساعة
   * اللي بتطلّع «مش موجودة» بعد ٣ ثواني ما بتشتغلش أصلًا لأن الـJS مشغول.
   *
   * السقف مش بيلغي الميرور: لو رجع في الوقت بنستخدمه، ولو لأ الشاشة تكمّل على القايمة أو الرسالة —
   * بدل ما تقف.
   */
  const mirror = await withDeadline(readLinesMirror(), 2_500).catch(() => undefined);
  const row = mirror?.rows.find((r) => r.id === id);
  return row && Array.isArray((row as { invoice_items?: unknown }).invoice_items) ? row : undefined;
}

/** Ids answered from the device, so the screen can refresh them from the server without a loop. */
const servedFromDevice = new Set<string>();

/** True once for an invoice that was painted from what the phone holds. */
export function takeServedFromDevice(id: string): boolean {
  return servedFromDevice.delete(id);
}

/**
 * The live copy of one invoice, or undefined when the wait ran out. Kept apart from the query so a
 * screen that already painted from the device can refresh itself in the background.
 */
export async function liveInvoice(id: string): Promise<Invoice | null | undefined> {
  const live = await withDeadline(
    (async () =>
      supabase.from("invoices").select("*, invoice_items(*)").eq("id", id).maybeSingle())(),
  );
  if (live === null) return undefined;
  const { data, error } = live;
  if (error) throw error;
  return (data ?? null) as Invoice | null;
}

/** Line totals for an invoice that was typed on the phone, worked out the same way the server does. */
function itemsWithTotals(items: InvoiceItem[]): InvoiceItem[] {
  // صيغة واحدة مع `pending.ts` — الاتنين بينادوا `lineTotalOf` بدل ما كل واحد يكتب المعادلة.
  return items.map((it) => ({ ...it, total: lineTotalOf(it) }));
}

/** An invoice saved on the phone that has not reached the server yet: its lines and its number are here. */
export function invoiceFromQueued(q: QueuedInvoice): Invoice {
  return {
    /**
     * **كل حقول الفاتورة تعدّي** (٢٥ ديسمبر ٢٠٢٦): نفس سبب `pendingAsInvoices` — القايمة الصريحة
     * كانت بترمي `payment_recorded`، فأي حقل جديد بيتوه في الطابور.
     */
    ...(q.invoice as unknown as Partial<Invoice>),
    id: q.localId,
    // **الرقم بيتاخد على الجهاز قبل الطباعة** (٢٣ ديسمبر ٢٠٢٦، ٣٣١): السطر ده كان `null` ثابت، فالفاتورة
    // اللي لسه ما اتبعتتش كانت بتتعرض «مسودة» على شاشتها وفي القايمة — ورقمها موجود في الطابور.
    number: q.invoice.number ?? q.number ?? null,
    invoice_type: q.invoice.invoice_type,
    party_id: q.invoice.party_id,
    party_name: q.invoice.party_name,
    party_phone: null,
    subtotal: q.invoice.subtotal,
    discount: q.invoice.discount,
    extra_charges: q.invoice.extra_charges ?? [],
    extra_total: (q.invoice.extra_charges ?? []).reduce((s, e) => s + (Number(e.amount) || 0), 0),
    total: q.invoice.total,
    // سند الزيادة بيتحسب سند لوحده (`pendingExtraPayments`)، مش مدفوع على الفاتورة: الفاتورة كانت
    // تطبع «مدفوع ١٣٠٠» على إجمالي ١٠٠٠ والسيرفر يحفظ ١٠٠٠ + سند ٣٠٠ (عيب ١١، ١٨ ديسمبر ٢٠٢٦).
    // **المدفوع اللي اتكتب في الفاتورة، مش الإجمالي** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦): الطابور كان بيحوّل
    // كل نقدي لـ«مدفوع = الإجمالي»، ففاتورة ٢٤ دفع منها ١٠ كانت بتتعرض «مدفوع ٢٤» والباقي ٠ —
    // وهي لسه ما اتبعتتش، يعني كل قراءة (الشاشة والورق والخزنة والرصيد) بتعدي من هنا.
    /**
     * **المدفوع السالب ما يتقصّش لصفر** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة): `Math.max(...||0, 0)` كان
     * بيرجّع ٠ لأي فاتورة مدفوعة بقيمة سالبة، فيبقى نفس المستند برقمين — «مدفوع ٠» وهو في الطابور،
     * والقيمة الحقيقية بعد ما يتنفّذ. تلات فواتير على جهاز مينا سالبة فعلًا (ق-09891 −180 ·
     * ق-07674 −4,352 · ق-03789 −3,455)، فالحالة مش نظرية.
     */
    paid_amount: Number.isFinite(Number(q.invoice.paid_amount)) ? Number(q.invoice.paid_amount) : 0,
    // نفس سبب `pendingAsInvoices`: العلامة بتضيع في إعادة بناء الصف، والمدفوع بيرجع للإجمالي.
    payment_recorded: q.invoice.payment_recorded ?? null,
    notes: q.invoice.notes,
    stock_applied: false,
    ref_invoice_id: q.invoice.ref_invoice_id ?? null,
    // المرتجع الكاش لازم يوصل للشاشة والورق من الطابور كمان: من غيرهم المرتجع اللي لسه ما اتبعتش
    // بيتطبع كإشعار دائن (الإجمالي أقل بقيمة الكاش اللي رجع).
    refund_kind: q.invoice.refund_kind ?? null,
    refund_cash: q.invoice.refund_cash ?? null,
    warehouse_id: q.invoice.warehouse_id ?? null,
    created_at: new Date(q.createdAt).toISOString(),
    invoice_items: itemsWithTotals(q.items),
  } as Invoice;
}

/**
 * **الفاتورة من قايمة الفواتير المحفوظة** (٢٥ ديسمبر ٢٠٢٦، مراجع الورق على vc305).
 *
 * الفاتورة المسترجعة موجودة في قايمة الجهاز (`ocache-v2:invoices`) وبس — مفيش مفتاح `invoice:<id>`
 * ليها. فشاشة الفاتورة كانت تقرا المفتاح والمرآة، تلقى فاضي، وتقول «الفاتورة مش موجودة على الجهاز»
 * وهي ظاهرة في القايمة. المستند اللي بيتعرض لازم يتفتح.
 */
export async function invoiceFromCachedList(id: string): Promise<Invoice | undefined> {
  const uid = await currentUserId();
  if (!uid) return undefined;
  /**
   * **الطابور الأول، وبالبنود** (٢٥ ديسمبر ٢٠٢٦، P0: «تعديل» بيقول «الفاتورة مش موجودة على الجهاز»
   * لفاتورة اتعملت في نفس الجلسة). الشاشة كانت بتاخد صف القايمة **بلا بنوده**، وشاشة التعديل بترفض
   * صف بلا بنود — فالصف موجود والرسالة بتقول مش موجود.
   */
  const queue = readQueue(uid);
  const queued = queue.find((q) => q.localId === id && q.kind !== "update" && !q.invoiceSent);
  if (queued) return invoiceFromQueued(queued);
  /**
   * **مستند الفاتورة الأول** (٢٧ ديسمبر ٢٠٢٦، قياس الذاكرة: فتح فاتورة كان بيرفع الـheap من ١٣٨
   * لـ٢٢٢ ميجا). السبب: قراءة ميرور `invoice_items` **كله** (٣٢٬٥٠٠ سطر) عشان نفلتر سطور فاتورة
   * واحدة. المستند `invoice:<id>` فيه سطوره، فبنقراه هو الأول — مفتاح واحد بدل الميرور كله.
   */
  const doc = await readOfflineEntry<Invoice>(`invoice:${id}`, uid).catch(() => undefined);
  const docLines = (doc as { invoice_items?: unknown[] } | undefined)?.invoice_items;
  if (doc && Array.isArray(docLines) && docLines.length > 0) {
    return { ...doc, invoice_items: docLines } as Invoice;
  }
  const items = (await readOfflineEntry<Array<Record<string, unknown>>>("invoice_items", uid).catch(() => undefined)) ?? [];
  const mine = items.filter((row) => row["invoice_id"] === id);
  for (const name of ["invoices", "invoices_full"]) {
    const list = await readOfflineEntry<Invoice[]>(name, uid).catch(() => undefined);
    const hit = list?.find((row) => row?.id === id);
    if (hit) return { ...hit, invoice_items: mine } as unknown as Invoice;
  }
  /**
   * **الصف اللي في القايمة بيفتح** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc368: القايمة فيها الفاتورة،
   * وبالدوس عليها «الفاتورة مش موجودة على الجهاز»).
   *
   * `invoice:<id>` مش مكتوب لكل صف (الميرور بيكتبه للفواتير اللي اتفتحت)، والقوايم نفسها بتتقرا
   * بأسماء تانية (`invoices_full` الكامل، أو `invoices:<scope>`). القراءة هنا من **نفس دالة
   * القايمة** — أي صف معروض على الشاشة لازم يتفتح، مهما كان اسم المفتاح اللي جه منه.
   */
  const rows = await invoicesForScreen(uid).catch(() => [] as Invoice[]);
  const fromList = rows.find((row) => String(row?.id ?? "") === String(id));
  if (fromList) return { ...fromList, invoice_items: mine } as unknown as Invoice;
  return undefined;
}

/**
 * **صف المستند بلا بنود ياخد بنود الجهاز** — القاعدة نفسها في مكان واحد عشان تتست لوحدها.
 *
 * البنود اللي جوّه الصف هي الصح لو موجودة (هي اللي اتكتبت مع الحفظ). لو الصف بلا بنود، بنحط اللي
 * على الجهاز؛ ولو مفيش حاجة على الجهاز الصف بيرجع زي ما هو — والبانر وقتها بيقول الحقيقة.
 */
export function withDeviceLines(row: Invoice, lines: InvoiceItem[]): Invoice {
  const inline = ((row as { invoice_items?: InvoiceItem[] }).invoice_items ?? []) as InvoiceItem[];
  if (Array.isArray(inline) && inline.length > 0) return row;
  if (!Array.isArray(lines) || lines.length === 0) return row;
  return { ...row, invoice_items: lines } as Invoice;
}

/**
 * بنود فاتورة واحدة من كل ما على الجهاز — لما صف المستند يطلع بلا بنود.
 *
 * الترتيب: قايمة `invoice_items` (اللي البنود المستوردة بتتكتب فيها) الأول، وبعدها مرآة البنود.
 * مش بنقرا صفوف المستندات كلها هنا: دي قراءة ثقيلة (١٤ ميجا على جهاز مينا) وبتتنادى مع كل فتح فاتورة.
 */
async function deviceLinesForInvoice(uid: string, id: string): Promise<InvoiceItem[]> {
  const list = (await readOfflineEntry<InvoiceItem[]>("invoice_items", uid).catch(() => undefined)) ?? [];
  const mine = (Array.isArray(list) ? list : []).filter((row) => row?.invoice_id === id);
  if (mine.length > 0) return mine;
  const mirror = await readLinesMirror().catch(() => undefined);
  const row = mirror?.rows.find((r) => r.id === id);
  const lines = (row as { invoice_items?: InvoiceItem[] } | undefined)?.invoice_items;
  return Array.isArray(lines) ? lines : [];
}

/**
 * The invoice as this phone knows it: an invoice it made and has not sent yet, an edit it has not
 * sent yet laid over the copy it saved, or the saved copy. Undefined when the phone has none.
 */
async function deviceInvoice(id: string, opts: { mirror?: boolean } = {}): Promise<Invoice | undefined> {
  const uid = await currentUserId();
  /**
   * **القراءة بنفس النطاق اللي الكتابة بتكتب بيه** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: `/invoice/<id>`
   * لفاتورة ليها صف في `invoices:owner` بتقول «الفاتورة مش موجودة على الجهاز»).
   *
   * `rememberLocalInvoice` بتكتب `invoice:<id>` **بمعرّف المستخدم**، والقراءة هنا كانت من غير
   * معرّف — يعني نطاق تاني. بنقرا بالنطاق الصح، وبنرجع للنطاق القديم لو مفيش معرّف.
   */
  /**
   * **الميرور آخر حاجة، مش تالت حاجة** (٢٨ ديسمبر ٢٠٢٦، مينا: «دي اخر فاتوره لسه انا اعملها دلوقتي» واقفة
   * على «بتتقرا من الجهاز»). فاتورة اتحفظت للتوّ ونسختها لسه ما نزلتش: المفتاح مش موجود ⇒ الكود كان
   * بيروح فورًا على الميرور، اللي بقى يتقري في الوضع المحلي من ١.٩.٤١٦ — قراءة نص ١٤ ميجا و`JSON.parse`
   * على الخيط الرئيسي. والمهلة ما بتنفعش: `withDeadline` بترجع بس لما الـJS يسيب، والـparse ماسك.
   * فالسقف الحقيقي هو الترتيب: المفتاح، وبعده القايمة/الطابور (رخيصة)، والميرور آخر واحد.
   */
  const fast =
    (uid ? await readOfflineEntry<Invoice>(`invoice:${id}`, uid).catch(() => undefined) : undefined) ??
    (await readOfflineEntry<Invoice>(`invoice:${id}`));
  let saved = fast ?? (opts.mirror === false ? undefined : await invoiceFromLinesMirror(id));
  /**
   * **صف المستند بلا بنود ما يحجبش البنود اللي على الجهاز** (٢٧ ديسمبر ٢٠٢٦، سكرين شوت مينا: بانر
   * «بنود الفاتورة مش على الجهاز» على فاتورة أصنافها متخزنة على نفس التليفون).
   *
   * البنود بتتكتب في مكانين: جوّا صف المستند (`invoice:<id>`) لما الحفظ بيمشي بالبنود، وفي قايمة
   * `invoice_items` لما البنود تيجي مستوردة/منزّلة لوحدها. و`rememberLocalInvoice` بتكتب الصف من
   * غير بنود لما اللي معاها صف سيرفر بلا بنود — فالصف الموجود بيرجع أول حاجة، والقراءة بتوقف عنده
   * ومبتوصلش للقايمة اللي فيها الأصناف. النتيجة: الفاتورة بتفتح فاضية والبانر بيطلب نت.
   *
   * القاعدة: الصف اللي **مالوش بنود** ياخد بنوده من باقي مصادر الجهاز قبل ما الشاشة تحكم إنها ناقصة.
   */
  if (saved && uid) {
    const inline = ((saved as { invoice_items?: InvoiceItem[] }).invoice_items ?? []) as InvoiceItem[];
    if (!Array.isArray(inline) || inline.length === 0) {
      saved = withDeviceLines(saved, await deviceLinesForInvoice(uid, id));
    }
  }
  if (!uid) return saved;
  const queue = readQueue(uid);
  // Made here and not sent: this is the invoice the person is looking at, so it opens from here.
  const created = queue.find((q) => q.localId === id && q.kind !== "update" && !q.invoiceSent);
  if (created) return invoiceFromQueued(created);
  if (!saved) {
    // التعديل المعلّق هو آخر نسخة على الجهاز: من غيره الفاتورة مش بتتفتح أوفلاين خالص، والتعديل
    // يبقى مش مرئي ومش ممكن يتشال. الرقم والتاريخ بيتحفظوا مع التعديل عشان الورق ما يطلعش بلا رقم.
    const pending = queuedUpdateFor(queue, id);
    if (!pending) return undefined;
    return {
      ...invoiceFromQueued(pending),
      id,
      number: pending.number ?? null,
      created_at: pending.date ?? new Date(pending.createdAt).toISOString(),
    } as Invoice;
  }
  // Changed here and not sent: what was typed is what the person expects to see.
  const edit = queuedUpdateFor(queue, id);
  if (!edit) return saved;
  return {
    ...saved,
    invoice_type: edit.invoice.invoice_type,
    party_id: edit.invoice.party_id,
    party_name: edit.invoice.party_name,
    subtotal: edit.invoice.subtotal,
    discount: edit.invoice.discount,
    extra_charges: edit.invoice.extra_charges ?? [],
    extra_total: (edit.invoice.extra_charges ?? []).reduce(
      (s, e) => s + (Number(e.amount) || 0),
      0,
    ),
    total: edit.invoice.total,
    paid_amount: edit.invoice.paid_amount,
    // التعديل بيحافظ على العلامة زي ما كانت: تعديل فاتورة مدفوعة صفر ما يحوّلهاش لمدفوعة بالكامل.
    payment_recorded: edit.invoice.payment_recorded ?? saved.payment_recorded ?? null,
    notes: edit.invoice.notes,
    ref_invoice_id: edit.invoice.ref_invoice_id ?? null,
    refund_kind: edit.invoice.refund_kind ?? null,
    refund_cash: edit.invoice.refund_cash ?? null,
    warehouse_id: edit.invoice.warehouse_id ?? null,
    invoice_items: itemsWithTotals(edit.items),
  } as Invoice;
}

/**
 * **شركة على الجهاز ده لوحده** — بلا سيرفر. `cacheScope` بتتكتب عند إنشاء الحساب المحلي
 * (`scope.ts:91` `seedLocalScope` بيكتب `local-company-…`)، فبتقرا من `localStorage` من غير أي انتظار.
 */
function isLocalCompany(): boolean {
  try {
    const uid = storedUserId();
    return !!uid && String(cacheScope(uid) ?? "").startsWith("local-company-");
  } catch {
    return false;
  }
}

export const invoiceQuery = (id: string) =>
  queryOptions({
    queryKey: ["invoice", id],
    queryFn: async () => {
      // The device answers first, always. A saved copy is what the person opened to see: putting a
      // network attempt in front of it makes even an invoice made a minute ago wait out the
      // timeout before it draws. Only an invoice the phone does not hold waits on the network.
      // Which of the two truths to tell: the saved window does not reach this invoice, or nothing
      // at all was downloaded on this phone.
      const notHere = async (): Promise<InvoiceOfflineError> =>
        // الرسالة بس: ميرور متأخر ما يوقفش الشاشة عشان كلمة.
        new InvoiceOfflineError((await withDeadline(readLinesMirror(), 800).catch(() => undefined)) ? "older" : "missing");
      /**
       * **قراءة الجهاز ليها سقف ثانية واحدة** (٢٢ ديسمبر ٢٠٢٦، سكرين شوت مينا: «الفاتورة لسه بتتقرا
       * من الجهاز…» وقفت على فاتورة ١١٧٠ ج.م). المفتاح `invoice:<id>` سريع، لكن لو مش مكتوب
       * (فاتورة اتكتبت للتوّ ونسختها لسه ما نزلتش) الكود كان بيروح لمرآة البنود **كلها** — ١٤ ميجا.
       * اللي عدّى الثانية، الشاشة بتكمّل بالكاش أو بالسيرفر بدل ما تعلّق.
       */
      const saved = await withDeadline(deviceInvoice(id, { mirror: false }), 1_000);
      if (saved) {
        servedFromDevice.add(id);
        return saved;
      }
      /**
       * **بعد سقف الثانية، ودلوقتي بس، نشوف قايمة الفواتير المحفوظة** (٢٥ ديسمبر ٢٠٢٦): الفاتورة
       * المسترجعة في القايمة ومش في مفتاحها، فالشاشة كانت تقول «مش موجودة على الجهاز». القايمة
       * ممكن تكون كبيرة، فبتتقري بعد ما المسار السريع يفشل — مش قبله.
       */
      const listed = await invoiceFromCachedList(id).catch(() => undefined);
      if (listed) {
        servedFromDevice.add(id);
        return listed;
      }
      /**
       * **وبعد القايمة، الميرور** (٢٨ ديسمبر ٢٠٢٦): الفاتورة القديمة اللي مالها مفتاح ومش في القايمة
       * بتتقري من الميرور — بعد كل المصادر الرخيصة، مش قبلها.
       */
      const fromMirror = await withDeadline(deviceInvoice(id, { mirror: true }), 4_000);
      if (fromMirror) {
        servedFromDevice.add(id);
        return fromMirror;
      }
      if (isOfflineNow()) throw await notHere();
      /**
       * **الوضع المحلي مفيش فيه سيرفر** (٢٧ ديسمبر ٢٠٢٦): الفاتورة اللي مش على الجهاز كانت لسه بتضرب
       * طلب `invoices?select=*,invoice_items(*)` وتستنى مهلة، والنتيجة بانر «محتاج نت» في برنامج محلي.
       * القاعدة الموجودة أصلاً في الشاشة: صفر طلبات سيرفر في الوضع المحلي.
       */
      /**
       * **الوضع المحلي بيتعرف من الجهاز نفسه، مش من حالة الموديول** (٢٨ ديسمبر ٢٨ ديسمبر ٢٠٢٦، قياس
       * البوابة: ٢٠٫٥ ثانية على `a18702dd` و٢٥-٢٩ على `2c6154d8` لفاتورة بلا مفتاح في بروفايل محلي).
       *
       * `isLocalOnly()` بتقرا `mode` اللي بيبدأ `"unknown"` لحد ما الشاشة تحلّه. لو `invoiceQuery`
       * اشتغلت قبل كده (فتح مباشر لرابط فاتورة)، الشرط ما بيصدقش ⇒ المسار بيضرب `liveInvoice` على
       * السيرفر، والسيرفر بيرد ٥٣٠، وreact-query بيعيد المحاولة — فالـ٢٠ ثانية دي انتظار شبكة في
       * برنامج مالوش سيرفر. `cacheScope` مكتوبة على الجهاز من أول إنشاء الحساب المحلي، فبتقول الحقيقة
       * فورًا.
       */
      if (isLocalOnly() || isLocalCompany()) throw await notHere();
      try {
        // A connection that reports itself up but carries nothing leaves this hanging until the
        // phone gives up, and the screen sits on its spinner the whole time.
        const live = await liveInvoice(id);
        if (live === undefined) throw await notHere();
        // النسخة اللي على الجهاز بتتحدّث كل ما الفاتورة تتفتح أونلاين: فشل الكتابة وقت الحفظ ما
        // بيسيبش الفاتورة غايبة أوفلاين للأبد. (٢٠ ديسمبر ٢٠٢٦)
        const liveUid = await currentUserId();
        if (live && liveUid) {
          // نسخة الفاتورة نفسها (`invoice:<id>`) هي اللي الشاشة بتفتحها أوفلاين: بتتكتب هنا كل ما
          // الفاتورة تتفتح أونلاين، والشارة بتتشال أول ما تنجح.
          void writeOfflineEntry(liveUid, `invoice:${live.id}`, { data: live, savedAt: Date.now() })
            .then(() => clearMissingDeviceCopy(liveUid, live.id))
            .catch((e) => logBoundaryError(e, "live invoice copy"));
          void rememberLocalInvoice(liveUid, live).catch((e) => logBoundaryError(e, "live invoice list copy"));
        }
        return live;
      } catch (e) {
        // A phone can say it is online while nothing goes through — a street, a Wi-Fi with no
        // internet. That is not a server answer, and the invoice screen must say which invoice is
        // missing instead of a page about the connection: this screen's own notice offers the retry.
        if (isOfflineNow() || isNetworkFailure(e)) throw await notHere();
        throw e;
      }
    },
  });

/**
 * The company's logo, the one every account prints.
 *
 * `available` says whether the database has the column yet: until the SQL for it is run the app keeps
 * printing the account's own logo exactly as before, instead of asking for a column that is not there.
 */
async function companyLogoRow(): Promise<{ available: boolean; path: string | null }> {
  try {
    // fromAny: logo_path on companies is newer than the generated Database types.
    const { data, error } = await fromAny("companies").select("logo_path").limit(1).maybeSingle();
    if (error) return { available: false, path: null };
    const path = (data as { logo_path?: string | null } | null)?.logo_path ?? null;
    return { available: true, path: path || null };
  } catch {
    return { available: false, path: null };
  }
}

/** Sets the company logo. Only the owner and a manager may: the row policy refuses everyone else. */
export async function saveCompanyLogo(path: string | null): Promise<void> {
  // Phase 2 keeps the logo with the company's settings; saveSettings sends it there.
  await saveSettings({ logo_path: path });
  const { data: member } = await fromAny("company_members").select("company_id").limit(1).maybeSingle();
  const companyId = (member as { company_id?: string } | null)?.company_id;
  if (!companyId) return;
  // The column added for the first version of this move: kept in step, and read as a fallback.
  const { error } = await fromAny("companies").update({ logo_path: path }).eq("id", companyId);
  if (error && path === null) throw error;
}

/**
 * The fields that belong to the company rather than to the person: two companies on one account
 * print two different store names, currencies and logos. Everything else (the app PIN, the rep's own
 * name, the language, the lock timeout) stays with the user.
 */
const COMPANY_SETTING_FIELDS = [
  "store_name",
  "phone",
  "address",
  "currency",
  "currency_code",
  "whatsapp_country_code",
  "pricing_mode",
  "invoice_footer",
  "logo_path",
] as const;

/** Company settings that always win when present, even when they are empty. */
const COMPANY_ALWAYS_FIELDS = ["currency", "pricing_mode", "whatsapp_country_code"] as const;

export const settingsQuery = () =>
  queryOptions({
    // Keyed by company: switching company must never hand a screen the other company's currency.
    queryKey: ["settings", activeCompanyId() ?? "none"],
    queryFn: () => {
      // مفيش نسخة إعدادات على الجهاز؟ بنرجع القيمة الافتراضية بدل ما نرمي — بس بقفل الجهاز
      // المتذكّر، عشان الافتراضي (بصمة PIN فاضية) ما يفتحش البرنامج على حد. (م٤، ١٧ ديسمبر ٢٠٢٦)
      const lock = rememberedLock();
      /**
       * **إعدادات الجهاز هي الإعدادات** (٢٤ ديسمبر ٢٠٢٦): زر «حفظ الإعدادات» كان مقفول في كل
       * صفحات الإعدادات، والفاتورة بتطبع ترويسة بلا اسم شركة. السبب: على جهاز مفيش منه قراءة
       * للسيرفر (شركة مستخدم واحد، أو جهاز جديد لسه ما نزّلش) الدالة بترجع القيمة الافتراضية
       * وتعلّم «الإعدادات مش متحمّلة» — والزر مربوط بالعلامة دي، والحفظ اللي بيتكتب على الجهاز
       * ما كانش بيتقرا تاني، فالحقل يفضل فاضي.
       * دلوقتي: اللي اتحفظ على الجهاز بيتطبّق فوق الافتراضي، ولو مفيش سيرفر نقرا منه خلاص
       * مفيش «مش متحمّل» — الجهاز نفسه هو المصدر.
       */
      const deviceUid = storedUserId();
      const devicePatch = deviceUid ? readPendingSettings(deviceUid) : null;
      const fallback: AppSettings = {
        ...EMPTY_SETTINGS,
        ...((devicePatch ?? {}) as Partial<AppSettings>),
        /**
         * **نفس ترتيب `settingsWithLock`** (٣٠ ديسمبر ٢٠٢٦): ذاكرة القفل، وإلا إعدادات الجهاز، وإلا
         * الافتراضي — والقاعدة نفسها متستتة في `lib/delete-pin.ts` عشان الشاشة والحذف ما يفترقوش.
         */
        ...(() => {
          const shown = settingsWithLock(devicePatch as never, lock);
          return {
            app_pin_hash: shown.app_pin_hash ?? (devicePatch?.app_pin_hash as string | null | undefined) ?? null,
            lock_timeout_minutes:
              shown.lock_timeout_minutes ?? (devicePatch?.lock_timeout_minutes as number | undefined) ?? EMPTY_SETTINGS.lock_timeout_minutes,
            pin_for_delete: shown.pin_for_delete,
          };
        })(),
      };
      /**
       * **الوضع المحلي ما بيستناش سيرفر للإعدادات** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367: `/settings`
       * واقف على «لسه بنجهّز الشاشة… إعادة المحاولة» ومش بيكمّل).
       *
       * الشاشة بتستخدم `useSuspenseQuery(settingsQuery())`، والقراءة كانت بتمر على
       * `withOfflineFallback` اللي بيحاول الشبكة الأول. على جهاز محلي مفيش سيرفر، فالشاشة تفضل
       * معلّقة. المحلي: إعدادات الجهاز هي الإعدادات، من غير أي محاولة شبكة.
       */
      if (isLocalOnly()) return fallback;
      return withOfflineFallback("settings", async (): Promise<AppSettings> => {
        const { data, error } = await supabase.from("app_settings").select("*").maybeSingle();
        if (error) throw error;
        let mine = data as AppSettings | null;
        if (!mine) {
          const { data: created, error: insErr } = await supabase
            .from("app_settings")
            .insert({})
            .select("*")
            .single();
          if (insErr) throw insErr;
          mine = created as AppSettings;
        }
        const cid = activeCompanyId();
        if (!cid) {
          void warmLogo(mine.logo_path);
          rememberLock({ hash: mine.app_pin_hash ?? null, timeout: mine.lock_timeout_minutes ?? -1, pinForDelete: !!mine.pin_for_delete });
          return mine;
        }
        const { data: co } = await fromAny("company_settings")
          .select("*")
          .eq("company_id", cid)
          .maybeSingle();
        let company = co as Record<string, unknown> | null;
        if (!company) {
          // A company created before this table existed: seed it from what the person already had,
          // so the first open of a new company does not show an empty store name.
          const { data: made } = await fromAny("company_settings")
            .insert({ company_id: cid, store_name: mine.store_name ?? "" })
            .select("*")
            .maybeSingle();
          company = (made as Record<string, unknown> | null) ?? null;
        }
        const merged = { ...mine } as AppSettings;
        if (company) {
          for (const k of COMPANY_SETTING_FIELDS) {
            const v = company[k];
            if (v === null || v === undefined) continue;
            if (typeof v === "string" && v === "" && !(COMPANY_ALWAYS_FIELDS as readonly string[]).includes(k)) continue;
            (merged as unknown as Record<string, unknown>)[k] = v;
          }
        }
        // The logo on a printed page is the company's: the company's settings first, then the logo
        // column on the company, then the account's own as the last fallback (carried over once).
        if (!company || !(company["logo_path"] as string | null)) {
          const row = await companyLogoRow();
          const own = mine.logo_path ?? null;
          merged.logo_path = effectiveLogoPath(row.path, own) ?? null;
          if (row.available && shouldCarryOverLogo(row.path, own)) void saveCompanyLogo(own).catch(() => undefined);
        }
        // Keep the logo's bytes now, so a printed page carries the logo even if the network drops later.
        void warmLogo(merged.logo_path);
        // والقفل: بصمة الـPIN والمهلة بيتذكروا على الجهاز، فالافتراضي بعد كده ما بيفتحش البرنامج.
        rememberLock({ hash: merged.app_pin_hash ?? null, timeout: merged.lock_timeout_minutes ?? -1, pinForDelete: !!merged.pin_for_delete });
        return merged;
      }, fallback).then((out) => {
        /**
         * **مفيش سيرفر نقرا منه، فمفيش «الإعدادات مش متحمّلة»** (٢٤ ديسمبر ٢٠٢٦): العلامة دي كانت
         * بتقفل زر «حفظ الإعدادات» في كل الصفحات على جهاز الشركة الواحدة، والفاتورة تطبع بلا اسم
         * شركة. الجهاز هو المصدر، والقيم اللي اتحفظت عليه هي اللي بترجع.
         */
        if (isLocalOnly()) clearNotLoaded("settings");
        /**
         * **اللي اتحفظ على الجهاز بيكسب** (٢٤ ديسمبر ٢٠٢٦): الاسم والتذييل كانوا بيتحفظوا ويطبعوا،
         * لكن صفحة الإعدادات ترجع فاضية. السبب: الحفظ بيتكتب في طابور الإعدادات، والقراءة بترجّع
         * النسخة المحفوظة القديمة (أو نسخة السيرفر) وما بتطبّقش الطابور فوقها.
         */
        return devicePatch ? { ...out, ...(devicePatch as Partial<AppSettings>) } : out;
      });
    },
  });

/**
 * `companyId`: الشركة اللي الحركة اتسجلت فيها، مش الشركة النشطة لحظة الإرسال.
 *
 * الإعدادات بتتحفظ أوفلاين وتتبعت بعدين، وكانت بتاخد `activeCompanyId()` وقت الإرسال — فحساب
 * فيه شركتين: حفظ اسم لشركة «أ» أوفلاين، وتبديل لـ«ب» قبل ما يتبعت ⇒ **اسم «ب» بقى اسم «أ»**،
 * و«أ» ما استلمتش، والطابور اتمسح (١٨ ديسمبر ٢٠٢٦).
 */
/**
 * **مرآة الإعدادات على قاعدة الجهاز** (٢٥ ديسمبر ٢٠٢٦، قياس مينا: تغيير العملة لـ«ر.س» → «تم الحفظ»
 * → بعد الريلود رجعت «ج.م»، وسطر `["settings","none"]` لسه `currency: "ج.م"` و`user_id: ""`).
 *
 * الإعدادات كانت بتتكتب على الجهاز **جوه `saveSettings` بس**، وشاشة الإعدادات ما بتناديش
 * `saveSettings` أصلًا — بتنادي `queueSettings` (باتش معلّق في `localStorage`) و`flushSettings`
 * (السيرفر). في الوضع المحلي مفيش سيرفر ⇒ التغيير عمره ما وصل القاعدة. الدالة دي هي المكان الواحد
 * اللي بيكتب السطر، وبتتنادى من الاتنين.
 */
export async function mirrorSettingsOnDevice(
  userId: string,
  patch: Partial<Omit<AppSettings, "user_id">>,
): Promise<boolean> {
  if (!userId) return false;
  try {
    /**
     * **الاسم الكامل زي الشاشة** (٢٦ ديسمبر ٢٠٢٦، vc386): الشاشة بتحفظ بمفتاح
     * `["settings", company]` فالصف اسمه `settings:none`، والكتابة هنا كانت باسم `settings` —
     * صفّين، والنسخة تقرا اللي مفيش فيه حاجة. الاسم من `settingsEntryName`، والكتابة تحت الاسمين
     * عشان أي قارئ قديم ما يفقدش الصف.
     */
    const name = settingsEntryName(activeCompanyId());
    const saved = await readOfflineEntryAnyName<Record<string, unknown> | unknown[]>(name, userId).catch(() => undefined);
    const base = saved && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
    await writeOfflineEntryAnyName(userId, name, { data: { ...base, ...patch, user_id: userId }, savedAt: Date.now() } as never);
    return true;
  } catch {
    return false;
  }
}

export async function saveSettings(patch: Partial<Omit<AppSettings, "user_id">>, companyId?: string | null) {
  guardCommand("settings");
  // The stored session answers with no connection; asking the server for the user is a round trip
  // that made saving a local preference impossible offline.
  // Who is signed in is read from the device: asking the auth API is a network round trip in the
  // middle of saving a local preference.
  let uid = storedUserId();
  if (!uid) {
    const { data: s } = await supabase.auth.getSession();
    uid = s.session?.user.id ?? (await supabase.auth.getUser()).data.user?.id ?? null;
  }
  if (!uid) throw new Error("not signed in");

  const companyPatch: Record<string, unknown> = {};
  const userPatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if ((COMPANY_SETTING_FIELDS as readonly string[]).includes(k)) companyPatch[k] = v;
    else userPatch[k] = v;
  }

  await mirrorSettingsOnDevice(uid, patch);

  if (Object.keys(userPatch).length > 0) {
    // fromAny: logo_path is newer than the generated Database types.
    const { error } = await fromAny("app_settings").update(userPatch).eq("user_id", uid);
    if (error) throw error;
  }

  const cid = companyId ?? activeCompanyId();
  // حقول الشركة ومعرف الشركة مش معروف: الدالة كانت بترجع نجاح والطابور بيمسح التغيير كأنه اتبعت،
  // فاسم المحل يفضل القديم والمستخدم شاف «تم الحفظ». الفشل هنا بيخلي التغيير في الطابور.
  if (!cid && Object.keys(companyPatch).length > 0) {
    throw new Error("الشركة مش معروفة على الجهاز — إعدادات الشركة ما اتحفظتش، هتتحفظ لما الشركة تتحدد");
  }
  if (cid && Object.keys(companyPatch).length > 0) {
    const { error } = await fromAny("company_settings").upsert(
      { company_id: cid, ...companyPatch },
      { onConflict: "company_id" },
    );
    if (error) throw error;
  }
  /**
   * **الإعدادات بتتكتب على الجهاز كمان** (٢٥ ديسمبر ٢٠٢٦، قياس vc319: نسخة ٢٨٣ سجل بلا
   * `app_settings`، والتذييل واسم الشركة مش في الملف).
   *
   * الحفظ كان بيروح للسيرفر بس، ومفيش مرآة على الجهاز — فالنسخة الاحتياطية ماكانش عندها منين تاخد
   * الإعدادات، و`_meta.missing` يقول «ناقص» في كل مرة، وعلى جهاز جديد بعد الاسترجاع التذييل واسم
   * المحل بيرجعوا فاضيين. **الإعدادات جزء من بيانات المحل زي الفواتير.**
   */
  // **اسم الشركة في مكان واحد**: الإعدادات بتكتب `company_settings.store_name` (اللي بيطبع)،
  // وشاشة الفريق بتكتب `companies.name` (اللي في شاشة الشركات **ولينك الطلبية اللي العميل
  // بيفتحه**). فحساب جديد يكتب اسمه في الإعدادات كان يفضل `companies.name = ""`، وصفحة الطلب
  // تطلع «المندوب» وشاشة الشركات تقول «شركة بدون اسم» (١٨ ديسمبر ٢٠٢٦).
  if (cid && typeof patch.store_name === "string") {
    const name = patch.store_name.trim();
    if (name) {
      const { error } = await fromAny("companies").update({ name }).eq("id", cid);
      if (error) throw error;
    }
  }
  await verifySettingsSaved(uid, cid, patch);
}

async function verifySettingsSaved(uid: string, cid: string | null, patch: Record<string, unknown>) {
  const companyKeys = Object.keys(patch).filter((k) => (COMPANY_SETTING_FIELDS as readonly string[]).includes(k));
  const userKeys = Object.keys(patch).filter((k) => !(COMPANY_SETTING_FIELDS as readonly string[]).includes(k));
  const check = (rows: Array<Record<string, unknown>>, keys: string[], what: string) => {
    const row = rows[0];
    if (!row) throw new NoRowBackError(what);
    for (const k of keys) {
      if (k === "store_name" && cid) continue;
      const want = patch[k];
      const got = row[k];
      if (typeof want === "number" || typeof got === "number") {
        if (Math.abs(Number(want) - Number(got)) > 0.0001) throw new NoRowBackError(what);
      } else if (String(want ?? "") !== String(got ?? "")) {
        throw new NoRowBackError(what);
      }
    }
  };
  if (userKeys.length > 0) {
    const { data, error } = await fromAny("app_settings").select(userKeys.join(",")).eq("user_id", uid).limit(1);
    if (error) throw error;
    check((data ?? []) as Array<Record<string, unknown>>, userKeys, "الإعدادات");
  }
  if (cid && companyKeys.length > 0) {
    const keys = companyKeys.filter((k) => k !== "store_name");
    if (keys.length === 0) return;
    const { data, error } = await fromAny("company_settings").select(keys.join(",")).eq("company_id", cid).limit(1);
    if (error) throw error;
    check((data ?? []) as Array<Record<string, unknown>>, keys, "إعدادات الشركة");
  }
}

export interface NewInvoice {
  invoice_type: InvoiceType;
  party_id: string | null;
  party_name: string;
  subtotal: number;
  discount: number;
  /**
   * How the discount was typed: an amount, or a percent of the subtotal. `discount` stays the money
   * either way (it is what prints and what the total is built from); these two say how he entered
   * it, so the invoice comes back showing «١٠٪» and not «١٠٠ ج.م».
   */
  discount_kind?: "amount" | "percent" | null;
  discount_pct?: number | null;
  extra_charges?: ExtraCharge[];
  total: number;
  paid_amount: number;
  /**
   * How paid_amount was split across methods. save_invoice ignores unknown keys, so this rides in
   * the payload and is written right after the invoice lands (see savePaidParts) — the function in
   * his database is never replaced to add one field.
   */
  paid_parts?: PaidPart[] | null;
  notes: string | null;
  ref_invoice_id?: string | null;
  /** For a return: how the money went back, and how much cash actually left. */
  refund_kind?: string | null;
  refund_cash?: number | null;
  /** Warehouse the stock comes out of / goes into (defaults to the main warehouse). */
  warehouse_id?: string | null;
  /**
   * The invoice's own day, when he picked one. Both functions write it: save_invoice_once with
   * `coalesce(created_at, now())` for a new invoice, and update_invoice for an edit, which keeps the
   * day it already has when the payload does not carry one.
   */
  created_at?: string;
  /** The final number, taken on the device from a block the server reserved. The server keeps it as it is. */
  number?: string;
  /**
   * **«المدفوع اتسجل» على الجهاز بس** (٣٠ ديسمبر ٢٠٢٦): مش عمود في القاعدة — الجهاز بيحتفظ بالفلاج
   * مع الفاتورة عشان يفرّق بين «صفر يعني ما دفعش» و«صفر يعني ما اتسجلش» (نفس السبب اللي في تعليق
   * ميجريشن `20261230000000_return_cash_cap_linked_vouchers`). الحقل كان بيتكتب من غير ما يكون
   * في النوع، و`tsc` كان بيفشل عليه في ٣ مواضع.
   */
  payment_recorded?: boolean | null;
}

function invoiceLines(items: InvoiceItem[]) {
  return items.map((i) => ({
    product_id: i.product_id,
    product_name: i.product_name,
    unit: i.unit,
    qty: i.qty,
    price: i.price,
    discount: Number(i.discount) || 0,
    unit_factor: Number(i.unit_factor) || 1,
    // The cost frozen on the line, when the phone has one: a return carries the cost of the sale it
    // returns, and an edit keeps the line's own cost. Without it the database snapshots today's price.
    unit_cost: Number(i.unit_cost) > 0 ? Number(i.unit_cost) : null,
    promo_id: i.promo_id ?? null,
    promo_name: i.promo_name ?? null,
    promo_kind: i.promo_kind ?? null,
    promo_discount: Number(i.promo_discount) || 0,
  })) as never;
}

/**
 * Net line total after the line discount percent.
 *
 * السعر بيتقرّب خانتين **قبل** الضرب، زي السيرفر بالحرف (`v_price := round(price,2)` في
 * `line_cost_freeze`): السعر 10.005 بيتحفظ 10.01، فالسطر لازم يتحسب من 10.01 مش من الرقم الخام —
 * وإلا الشاشة تقول 20.01 والقاعدة تقول 20.02 على نفس السطر.
 */
// **معادلة السطر الواحدة** في `line-total.ts`: العروض بتستعملها من غير ما تستورد `data` كله.
export { lineTotal };

/**
 * Calls a database function the generated types do not know yet. It must be called as a method of
 * the client: a detached copy of `supabase.rpc` loses its `this` and fails before sending anything.
 */
type RpcResult = { data: unknown; error: { code?: string | null; message?: string | null } | null };
const callRpc = (fn: string, args: Record<string, unknown>): Promise<RpcResult> =>
  (
    supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
    }
  ).rpc(fn, args);

/**
 * The customer's real credit limit and full company balance (opening balance included), for a rep
 * whose own screens hide both. Null when offline or the call fails: the caller skips the warning.
 */
export async function customerCreditStatus(
  customerId: string,
): Promise<{ credit_limit: number; balance: number } | null> {
  try {
    const { data, error } = await callRpc("customer_credit_status", { p_customer: customerId });
    if (error || !data) return null;
    const d = data as { credit_limit?: number | string; balance?: number | string };
    return { credit_limit: Number(d.credit_limit ?? 0), balance: Number(d.balance ?? 0) };
  } catch {
    return null;
  }
}

/** A name the company already uses: the database's unique index refused it. */
export class DuplicateNameError extends Error {}
/** The row was not changed: no permission, or it is gone. Supabase reports 0 rows as success. */
export class NotAllowedError extends Error {}

/**
 * **حارس الأمر** (٢٤ ديسمبر ٢٠٢٦): كشف الصلاحيات بيقول لكل أمر «يفتح» أو «مقفول»، والحكم ده
 * لازم يكون حقيقي مش ورقة. الحارس بيقف في أول دالة الكتابة نفسها — مش على الزرار — فمهما كان
 * المسار اللي وصّل للأمر (شاشة، طابور أوفلاين، نداء داخلي)، الأمر المقفول ما بيتنفذش.
 *
 * «مش معروف» (أول فتحة أوفلاين قبل ما الصلاحيات تنزل) = مسموح: ما نمنعش شغل حلال بسبب جهاز لسه
 * ما نزّلش حكمه، والسيرفر لسه بيرفض اللي مش من حقه.
 */
function guardCommand(key: string): void {
  if (permissionStateOnDevice(storedUserId(), key) === "denied") {
    throw new NotAllowedError(`not_allowed:${key}`);
  }
}

/** Turns a database error into the two cases the screens can explain to him. */
function explain(error: { code?: string | null; message?: string | null; details?: string | null }): Error {
  const kind = saveErrorKind(error.code);
  const server = String(error.message ?? "").trim();
  if (kind === "duplicate") return new DuplicateNameError(server || "duplicate");
  // The server's English text is not what a shop owner can act on; the kind of refusal is. But a
  // code nobody has mapped (P0001 is a RAISE from our own database function) keeps the server's own
  // sentence: dropping it left «تعذر الحفظ (P0001)», which names nothing and cannot be acted on.
  const err = new Error(saveErrorMessage(kind, error.code, server)) as Error & { code?: string; serverMessage?: string };
  if (error.code) err.code = String(error.code);
  if (server) err.serverMessage = server;
  return err;
}

/**
 * The breakdown of what was paid, written after the invoice exists. A set, not an append: running it
 * twice writes the same value, so a retry can neither double it nor leave it stale. Null clears it
 * (an invoice with nothing paid has no parts).
 */
export async function savePaidParts(invoiceId: string, parts: PaidPart[] | null | undefined): Promise<void> {
  const value = parts && parts.length ? parts : null;
  const { error } = await fromAny("invoices").update({ paid_parts: value }).eq("id", invoiceId).select("id");
  if (error) throw error;
}

/**
 * Reserves a block of invoice numbers for this user on the server. Null when the server does not
 * have the function yet: the device then keeps numbering the old way (the number comes from the
 * server after the invoice is sent), nothing breaks.
 */
export async function reserveInvoiceNumbers(count: number): Promise<{ first: number; last: number } | null> {
  const { data, error } = await callRpc("reserve_invoice_numbers", { p_count: count });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  const row = (Array.isArray(data) ? data[0] : data) as { first_seq?: number; last_seq?: number } | null;
  if (!row || row.first_seq == null || row.last_seq == null) return null;
  return { first: Number(row.first_seq), last: Number(row.last_seq) };
}

export class NoRowBackError extends Error {
  constructor(what: string) {
    super(`السيرفر ما رجّعش ${what} بعد الحفظ — الحفظ ما تمّش أو صلاحية القراءة بتمنع التأكيد`);
    this.name = "NoRowBackError";
  }
}

function rowBack<T>(data: unknown, what: string): T {
  const row = Array.isArray(data) ? data[0] : data;
  if (row === null || row === undefined) throw new NoRowBackError(what);
  return row as T;
}

export async function saveInvoice(invoice: NewInvoice, items: InvoiceItem[]): Promise<Invoice> {
  const { data, error } = await supabase.rpc("save_invoice", {
    p_invoice: invoice as never,
    p_items: invoiceLines(items),
  });
  if (error) throw error;
  return rowBack<Invoice>(data, "الفاتورة");
}

/**
 * Saves an invoice at most once: the clientId is made when the invoice is written, so a retry after
 * a dropped connection returns the invoice already saved instead of making a second one. A payment
 * for an old balance rides in the same call, so it cannot land without its invoice or the reverse.
 */
export async function saveInvoiceOnce(
  invoice: NewInvoice,
  items: InvoiceItem[],
  clientId: string,
  payment?: {
    party_type: "customer" | "supplier";
    party_id: string | null;
    party_name: string | null;
    amount: number;
    notes: string | null;
    method?: string | null;
    reference?: string | null;
  } | null,
): Promise<Invoice> {
  const rpc = callRpc;
  const { data, error } = await rpc("save_invoice_once", {
    p_client_id: clientId,
    p_invoice: invoice as never,
    p_items: invoiceLines(items),
    p_payment: (payment ?? null) as never,
  });
  if (error) throw explain(error);
  const saved = rowBack<Invoice>(data, "الفاتورة");
  // The manager and the owner hear about an item that went out at or below its cost. The invoice is
  // already saved: this never blocks it, and a failure here is silent.
  void alertBelowCost(saved, items).catch(() => undefined);
  return saved;
}

/**
 * Tells the manager and owner that an item was sold at or below what it cost. One alert per
 * invoice, even when a lost answer makes the save replay. The alert names the item, both prices,
 * the difference, the invoice, the customer and the rep.
 */
export async function alertBelowCost(invoice: Invoice, items: InvoiceItem[]): Promise<void> {
  if (invoice.invoice_type !== "cash_sale" && invoice.invoice_type !== "credit_sale") return;
  const ids = [...new Set(items.map((i) => i.product_id).filter((x): x is string => !!x))];
  if (ids.length === 0) return;
  // **التكلفة من الـview، مش من العمود** (١٩ ديسمبر ٢٠٢٦): بعد `REVOKE select (cost_price)` على
  // `products`، القراءة دي بقت بترجع `permission denied` للمندوب — والنداء فوق `.catch(() =>
  // undefined)` بيبلعها، فالتنبيه كان بيفشل **في صمت**. الـview `products_with_cost` بتدي التكلفة
  // للمالك والمدير بس، والمندوب بيرجعله صفر صفوف (مش خطأ) — وتنبيهه بيتكتب على السيرفر في
  // `_notify_on_invoice` وقت الحفظ. مصدر واحد لكل دور، ومفيش فشل صامت في النص.
  const { data: prods } = await fromAny("products_with_cost").select("id,cost_price").in("id", ids);
  const costById = new Map(
    ((prods ?? []) as Array<{ id: string; cost_price: number }>).map((p) => [
      p.id,
      Number(p.cost_price) || 0,
    ]),
  );
  const lines = belowCostLines(items, costById);
  if (lines.length === 0) return;
  const { data: already } = await fromAny("notifications")
    .select("id")
    .eq("kind", "below_cost")
    .eq("entity_id", invoice.id)
    .limit(1);
  if (already && (already as unknown[]).length > 0) return;
  let rep: string | null = null;
  if (invoice.created_by) {
    // `memberships` مش موجودة على القاعدة — الجدول الصح `company_members` (الميجريشنز بتعمله).
    // القراءة من جدول مش موجود كانت بترجع null في صمت.
    const { data: who } = await fromAny("company_members")
      .select("display_name")
      .eq("user_id", invoice.created_by)
      .limit(1);
    rep = ((who ?? []) as Array<{ display_name: string | null }>)[0]?.display_name ?? null;
  }
  const message =
    lines
      .map(
        (l) =>
          `بيع بأقل من التكلفة: ${l.name} — البيع ${formatMoney(l.price)} والشراء ${formatMoney(l.cost)} (فرق ${formatMoney(l.diff)})`,
      )
      .join(" • ") +
    (invoice.number ? ` • فاتورة ${invoice.number}` : "") +
    (invoice.party_name ? ` • العميل: ${invoice.party_name}` : "") +
    (rep ? ` • المندوب: ${rep}` : "");
  await fromAny("notifications").insert({
    kind: "below_cost",
    message,
    entity_id: invoice.id,
    actor: invoice.created_by ?? null,
  });
}

/** Fills sale lines saved with no cost from the item's last purchase invoice. Returns how many. */
export async function fillMissingLineCosts(): Promise<number> {
  const rpc = callRpc;
  const { data, error } = await rpc("fill_missing_line_costs", { p_company: null });
  if (error) throw new Error(error.message ?? "error");
  return Number(data) || 0;
}

/**
 * One bounded round of the cost backfill. Returns what it fixed, how many sale lines still have no
 * cost, and how many of those have nothing to take a cost from (no purchase, no cost on the card).
 */
export async function fillMissingLineCostsBatch(limit = 2000): Promise<{ fixed: number; remaining: number; stuck: number }> {
  const rpc = callRpc;
  const { data, error } = await rpc("fill_missing_line_costs_batch", { p_limit: limit });
  if (error) throw new Error(error.message ?? "error");
  const answer = (data ?? {}) as { fixed?: number; remaining?: number; stuck?: number };
  return {
    fixed: Number(answer.fixed) || 0,
    remaining: Number(answer.remaining) || 0,
    stuck: Number(answer.stuck) || 0,
  };
}

/** What a restore would do, before it deletes anything. */
export async function restorePreview(
  payload: unknown,
): Promise<{ incoming: Record<string, number>; current: Record<string, number> }> {
  const rpc = callRpc;
  const { data, error } = await rpc("restore_backup_preview", { p_data: payload as never });
  if (error) throw new Error(error.message ?? "error");
  return data as { incoming: Record<string, number>; current: Record<string, number> };
}

/** A database function the phone calls before the SQL for it has been run. */
function isMissingFunction(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42883" || code === "PGRST202") return true;
  return /could not find the function|function [a-z_.]+\s*\([^)]*\) does not exist/i.test(error.message ?? "");
}

/**
 * Turns a sale between نقدي and آجل.
 *
 * The type alone moves no money: the balance reads `total - paid_amount`, so a نقدي invoice is the
 * one paid in full and an آجل one owes it all. Both move together here, in one write, and the
 * activity log records which way it went.
 */
export async function setInvoiceKind(
  id: string,
  kind: "cash_sale" | "credit_sale",
  total: number,
): Promise<Invoice> {
  const paid = kind === "cash_sale" ? Math.max(Number(total) || 0, 0) : 0;
  const { data, error } = await callRpc("set_invoice_kind", { p_id: id, p_kind: kind });
  if (!error) return data as Invoice;
  // The function is newer than his database (the SQL has not been run yet). The same columns are
  // written straight on the row: the invoice's own row policy allows it — update_invoice needs the
  // same one — and the activity log records the update either way, without the note.
  if (!isMissingFunction(error)) throw error;
  const { data: row, error: rowError } = await fromAny("invoices")
    .update({
      invoice_type: kind,
      paid_amount: paid,
      // An invoice that is no longer paid has no way-of-payment split to show.
      ...(kind === "cash_sale" ? {} : { paid_parts: null }),
    })
    .eq("id", id)
    .select("*")
    .single();
  if (rowError) throw rowError;
  return row as Invoice;
}

/**
 * A نقدي/آجل change the database would not make. It is thrown before anything else is written, so the
 * invoice is exactly as it was and the screen can say why instead of reporting a save that did not
 * happen. Network failures are not wrapped in it: those still queue.
 */
export class KindSwitchError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "KindSwitchError";
    this.cause = cause;
  }
}

/** نص رفض السيرفر للتعديل المبني على نسخة قديمة (migration 20261219300000). */
const STALE_EDIT_RE = /اتعدلت على جهاز تاني/;

/**
 * الفاتورة اتعدلت على جهاز تاني بعد ما الشاشة دي فتحتها.
 *
 * القرار (المنسّق، ١٩ ديسمبر ٢٠٢٦): **رفض واضح، مش دمج**. التعديل مبني على نسخة قديمة، فتنفيذه
 * بيمسح شغل الجهاز التاني في صمت — والشاشتين بتقولوا «اتحفظت». السيرفر بيرفض قبل أي كتابة،
 * والتطبيق بيقول السبب ويفتح النسخة الجديدة.
 */
export class StaleEditError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "StaleEditError";
    this.cause = cause;
  }
}

/**
 * Edits an invoice (number and date stay). Stock is corrected by the database.
 *
 * A نقدي/آجل change goes FIRST, before the lines are written. update_invoice leaves the type alone and
 * keys the paid amount on the type the row already has (a cash sale is paid in full, anything else
 * takes what was sent), so switching first is what makes the money follow the new type: the switch
 * writes paid = the new total for نقدي and 0 for آجل, and update_invoice then keeps that rule on the
 * invoice's new total. Switching second meant two writes whose first one already rewrote the money,
 * and a switch that failed left the invoice looking saved with the old type — the save Mena made on
 * مورد تجريبي ١ that came back as it was.
 *
 * A switch that fails now stops the edit before anything is written: the invoice is exactly as it
 * was, and the screen says why instead of reporting a save that did not happen.
 */
export async function updateInvoice(
  id: string,
  invoice: Partial<NewInvoice>,
  items: InvoiceItem[],
  expectedUpdatedAt?: string | null,
): Promise<Invoice> {
  guardCommand("invoice_edit_delete");
  const wanted = invoice.invoice_type;
  const sale = (t: string | undefined | null) => t === "cash_sale" || t === "credit_sale";
  /** النسخة اللي التعديل بيتبني عليها — بتتغيّر لو التحويل كتب الصف. */
  let expected = expectedUpdatedAt ?? null;
  /** النوع اللي كان قبل التحويل — لو التعديل فشل، الصف بيرجع له. */
  let switchedFrom: "cash_sale" | "credit_sale" | null = null;
  let oldTotalBeforeSwitch = 0;
  if (sale(wanted)) {
    // The invoice's type as it stands, so an edit that does not touch the switch costs nothing.
    const { data: current, error: readError } = await fromAny("invoices")
      .select("invoice_type,total,updated_at")
      .eq("id", id)
      .maybeSingle();
    const row = current as { invoice_type?: string; total?: number; updated_at?: string | null } | null;
    const now = row?.invoice_type;
    // The total the switch keys the paid amount on: what the edit sends, else the invoice's own.
    const total = Number(invoice.total ?? row?.total) || 0;
    /**
     * **النسخة القديمة بتترفض قبل تحويل النوع، مش بعده** (٢٨ ديسمبر ٢٠٢٦، عيب مينا: «بعدل فاتورة من
     * آجل لنقدي وبعدل حفظ، بقفل البرنامج وافتحه ترجع تاني»).
     *
     * `touch_invoice_updated_at` تريجر **قبل** أي تحديث على الفواتير، و`set_invoice_kind` بتكتب النوع
     * ⇒ `updated_at` بيتقدّم. بعدها `update_invoice_v2` كانت بتقارن النسخة اللي الشاشة بعتتها بيه
     * فترفض التعديل نفسه (`serialization_failure` ⇒ StaleEditError) — يعني التحويل يتحسب والتعديل
     * كله يتلغي، والفاتورة تفضل على نوعها القديم من ناحية الشاشة. الفحص بقى هنا **قبل** التحويل،
     * والنسخة اللي التعديل بيتحفظ عليها هي نسخة التحويل نفسه.
     */
    if (!readError && row?.updated_at && expected) {
      const onServer = new Date(row.updated_at).getTime();
      const seen = new Date(expected).getTime();
      if (Number.isFinite(onServer) && Number.isFinite(seen) && onServer > seen + 1) {
        throw new StaleEditError("stale edit");
      }
    }
    // When the type cannot be read the switch is attempted anyway: the database returns the invoice
    // untouched when it is already that type, and a switch that cannot be made has to fail loudly
    // rather than let the edit land under the old type.
    if (readError || !now || (sale(now) && now !== wanted)) {
      try {
        const switched = await setInvoiceKind(id, wanted as "cash_sale" | "credit_sale", total);
        // للنوع اللي كان قبل التحويل: التعديل لو فشل بيرجع الصف زي ما كان.
        if (sale(now)) {
          switchedFrom = now as "cash_sale" | "credit_sale";
          oldTotalBeforeSwitch = Number(row?.total) || 0;
        }
        // التحويل كتب الصف، فنسخته هي النسخة اللي تعديله يتبني عليها.
        const after = (switched as { updated_at?: string | null } | null)?.updated_at;
        if (after) expected = after;
      } catch (e) {
        // A connection that dropped is not a refusal: the edit queues and the switch goes with it.
        if (isNetworkFailure(e)) throw e;
        throw new KindSwitchError("kind switch failed", e);
      }
    }
  }
  // النسخة اللي الشاشة فتحتها هي `updated_at` بتاع الفاتورة، والقاعدة بتقارنها بالصف زي ما هو
  // دلوقتي قبل أي كتابة. `null` = نداء معندوش نسخة يقارنها (تعديل خارج من الطابور أوفلاين)،
  // والقاعدة بتعدّيه — الأوفلاين ما بيضيعش شغل بسببه.
  const { data, error } = await supabase.rpc("update_invoice_v2", {
    p_id: id,
    p_invoice: invoice as never,
    p_items: invoiceLines(items),
    p_expected: expected,
  });
  if (error) {
    const code = (error as { code?: string }).code;
    /**
     * **التحويل بيرجع مكانه لو التعديل ما نزلش** (٢٨ ديسمبر ٢٠٢٦).
     *
     * التحويل بيكتب النوع والمدفوع قبل سطور الفاتورة. لو الكتابة اللي بعده فشلت، الفاتورة كانت
     * تفضل بالنوع الجديد والإجمالي القديم — فلوس اتحركت والسطور ما اتحفظتش، والشاشة تقول «ماحفظتش»
     * وهو شايف رقم اتغيّر. بقى التحويل بيترجع لنوعه الأول قبل ما الخطأ يطلع، فالصف يرجع زي ما كان.
     * الاستثناء الوحيد: رفض «اتعدلت على جهاز تاني» — ساعتها جهاز تاني كتب الصف، والرجوع بيمسح شغله.
     */
    const stale = STALE_EDIT_RE.test(String(error.message ?? "")) || code === "40001";
    if (switchedFrom && !stale) {
      try {
        await setInvoiceKind(id, switchedFrom, Number(oldTotalBeforeSwitch) || 0);
      } catch {
        // الرجوع نفسه فشل: الخطأ الأصلي هو اللي يطلع، ومعه علم إن النوع ممكن يكون اتغيّر.
        throw Object.assign(error as Error, { kindSwitchNotRolledBack: true });
      }
    }
    if (stale) {
      throw new StaleEditError(String(error.message ?? "stale edit"), error);
    }
    throw error;
  }
  const saved = rowBack<Invoice>(data, "الفاتورة المعدّلة");
  /**
   * **والنوع بيتأكد بعد الكتابة** (٢٨ ديسمبر ٢٠٢٦): `update_invoice` ما بتكتبش `invoice_type` خالص —
   * النوع بيتغيّر بدالة تانية لوحدها. فلو التحويل ما نزلش، التعديل كان بيرجع «اتحفظ» والفاتورة تفضل
   * آجل. بقى السؤال بعد الكتابة صريح: النوع اللي طلبه المستخدم هو اللي على الصف ولا لأ.
   */
  if (sale(wanted) && (saved as { invoice_type?: string | null }).invoice_type !== wanted) {
    throw new KindSwitchError("kind switch did not land");
  }
  return saved;
}

export async function deleteInvoice(id: string) {
  guardCommand("invoice_edit_delete");
  const { error } = await supabase.rpc("delete_invoice", { p_id: id });
  if (error) throw error;
}

export async function upsertProduct(
  id: string | null,
  payload: Omit<Product, "id" | "created_at">,
  clientId?: string,
): Promise<string | null> {
  // الرصيد مش بيتكتب من شاشة الأصناف. التعديل ما بيمسّش `qty` خالص (الرصيد بيتغيّر بحركة مسجّلة:
  // جرد أو فاتورة)، والصنف الجديد بيبدأ بالكمية اللي اتكتبت **وبيتسجل معاها حركة افتتاحية**
  // عن طريق `recordOpeningStock`. (مين، ١٧ ديسمبر ٢٠٢٦)
  const { qty, ...rest } = payload as Omit<Product, "id" | "created_at"> & { qty?: number };
  // fromAny: the multi-unit columns are newer than the generated Database types.
  // select("id") so a row the database refused (no permission, already deleted) is not reported as saved.
  const { data, error } = id
    ? await fromAny("products").update(rest).eq("id", id).select("id")
    : await fromAny("products")
        .insert(clientId ? { id: clientId, ...payload } : payload)
        .select("id");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
  const row = (data as Array<{ id?: string }>)[0];
  return row?.id ?? clientId ?? null;
}

/**
 * الرصيد الافتتاحي لصنف جديد: بيتكتب معاه **حركة افتتاحية** في سجل الحركات، فالرقم عنده سبب
 * وتاريخ بدل ما يبقى `qty` صامت (اللي كان بيسيب «رصيد افتتاحي غير مفسّر» — مين، ١٧ ديسمبر ٢٠٢٦).
 */
/** معرّف على الجهاز، بنفس شكل `write-queue` (UUID v4). */
const newClientId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;

/**
 * **البند الحر بيتحوّل لصنف حقيقي وقت الحفظ** (٢٦ ديسمبر ٢٠٢٦، قياس حي: ٣ بنود من ٣ في فاتورتين
 * `product_id: null`، والأصناف فاضية — والمخزون ما بيتحركش لأي واحد منهم).
 *
 * الشاشة بتقول للمستخدم «سيُضاف "X" للأصناف عند حفظ الفاتورة»، و**مفيش كود كان بيعمل كده**:
 * البند بيفضل بلا صنف، فلا حركة مخزون ولا تكلفة ولا ربط بتقرير الأصناف.
 *
 * القاعدة هنا: الاسم الموجود في الأصناف بيتاخد، والمش موجود بيتعمل له كارت (بسعر البند، تكلفة ٠،
 * كمية ٠) وبيرتبط بالبند. **ما بيمسّش أي فاتورة قديمة** — بس اللي بيتحفظ من دلوقتي.
 */
export async function linkFreeLinesToProducts(items: InvoiceItem[]): Promise<InvoiceItem[]> {
  const free = items.filter((it) => !it.product_id && String(it.product_name ?? "").trim());
  if (free.length === 0) return items;
  const known = ((await readAll("products").catch(() => [])) as Product[]) ?? [];
  const byName = new Map<string, Product>();
  for (const p of known) {
    const key = normalizeArabicName(String(p.name ?? ""));
    if (key && !byName.has(key)) byName.set(key, p);
  }
  const out = items.map((it) => ({ ...it }));
  for (const it of out) {
    if (it.product_id || !String(it.product_name ?? "").trim()) continue;
    const name = String(it.product_name).trim();
    const key = normalizeArabicName(name);
    let prod = byName.get(key);
    if (!prod) {
      const id = newClientId();
      const payload = {
        name,
        code: null,
        unit: it.unit || "قطعة",
        cost_price: 0,
        sale_price: Number(it.price) || 0,
        qty: 0,
        min_qty: 0,
        unit2_name: null,
        unit2_factor: null,
        unit2_price: null,
        category_id: null,
      };
      try {
        await writeOrQueue({ op: "product", args: { id, payload: payload as never, qtyBefore: null } });
      } catch (e) {
        logBoundaryError(e, "linkFreeLinesToProducts");
        continue;
      }
      prod = { id, ...payload, created_at: new Date().toISOString() } as unknown as Product;
      byName.set(key, prod);
    }
    it.product_id = prod.id;
  }
  return out;
}

export async function recordOpeningStock(productId: string, qty: number): Promise<void> {
  const amount = Math.round((Number(qty) || 0) * 1000) / 1000;
  if (!(amount > 0)) return;
  const row = movementRow({ productId, before: 0, after: amount, kind: "opening" });
  if (!row) return;
  // المعرّف بيتولد هنا عشان السجل على الجهاز يعرف يشيل علامة `pending` لما الحركة ترفع.
  const clientId = newClientId();
  void rememberPendingStockMovement(row as { id?: string | null; created_at?: string | null; pending?: boolean }, clientId);
  await writeOrQueue({ op: "stock_movement", args: row, clientId }).catch((e) => logBoundaryError(e, "recordOpeningStock"));
}

/** Creates products typed directly in an invoice; returns their ids by name. */
export async function createProducts(
  rows: Array<{ name: string; unit: string; cost_price: number; sale_price: number }>,
) {
  const { data, error } = await supabase
    .from("products")
    .insert(rows.map((r) => ({ ...r, code: null, qty: 0, min_qty: 0 })))
    .select("id, name");
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; name: string }>;
}

/** قسم جديد أو تعديل اسم قسم. بيرجع المعرّف. */
/** The company this session works in. One company per account today; RLS scopes everything else. */
async function myCompanyId(): Promise<string | null> {
  // نفس الحكاية: `company_members` مش `memberships`.
  const { data, error } = await fromAny("company_members").select("company_id").limit(1);
  if (error) return null;
  return ((data ?? []) as Array<{ company_id: string }>)[0]?.company_id ?? null;
}

export async function upsertCategory(id: string | null, name: string, insertId?: string) {
  // company_id is required on the table, and the insert used to leave it to the database. Sending it
  // here means a category saves even where that column has no default yet.
  const payload: { name: string; company_id?: string; id?: string } = { name: name.trim() };
  if (!id) {
    const companyId = await myCompanyId();
    if (companyId) payload.company_id = companyId;
    // A category made on the device keeps the id it was given there: a retry cannot make a second one.
    if (insertId) payload.id = insertId;
  }
  const { data, error } = id
    ? await fromAny("product_categories").update(payload).eq("id", id).select("id")
    : await fromAny("product_categories").insert(payload).select("id");
  if (error) throw explain(error);
  const rows = (data ?? []) as Array<{ id: string }>;
  if (!rows.length) throw new NotAllowedError("no rows");
  return rows[0]?.id ?? null;
}

/** حذف قسم: الأصناف اللي فيه بترجع «بدون قسم» من غير ما تتمسح. */
export async function deleteCategoryRow(id: string) {
  const { data, error } = await fromAny("product_categories").delete().eq("id", id).select("id");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/** تعيين قسم واحد لكذا صنف مرة واحدة. */
export async function setProductCategories(ids: string[], categoryId: string | null) {
  if (!ids.length) return;
  const { data, error } = await fromAny("products").update({ category_id: categoryId }).in("id", ids).select("id");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function deleteRow(table: TableName, id: string) {
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/**
 * الرصيد الافتتاحي اتبعت ومارجعش زي ما اتبعت.
 *
 * الشاشة كانت بتقول «تم الحفظ» والرقم يفضل صفر — الحقل بيتكتب ومش بيتحفظ، والمستخدم ما يعرفش
 * (٢٠ ديسمبر ٢٠٢٦). دلوقتي الحفظ بيتأكد من الرقم اللي رجع من القاعدة، ولو مختلف بيقول.
 */
export class OpeningBalanceNotSavedError extends Error {
  constructor() {
    super("opening balance not saved");
    this.name = "OpeningBalanceNotSavedError";
  }
}

/** هل الرقم اللي رجع من القاعدة هو اللي اتبعت؟ (مقارنة بالنص/الرقم وبفرق التقريب) */
export function openingBalanceKept(sent: unknown, saved: unknown): boolean {
  if (sent === undefined || sent === null) return true;
  const a = Number(sent);
  const b = Number(saved);
  if (!Number.isFinite(a)) return true;
  if (!Number.isFinite(b)) return false;
  return Math.abs(a - b) < 0.005;
}

export async function upsertParty(
  kind: PartyKind,
  id: string | null,
  payload: Omit<Party, "id" | "created_at">,
  clientId?: string,
) {
  const sentOpening = (payload as { opening_balance?: unknown }).opening_balance;
  const { data, error } = id
    ? await supabase
        .from(kind)
        .update(payload as never)
        .eq("id", id)
        .select("id,opening_balance")
    : await supabase
        .from(kind)
        .insert((clientId ? { id: clientId, ...payload } : payload) as never)
        .select("id,opening_balance");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
  // **التحقق من الرصيد الافتتاحي**: كان بيتبعت ويرجع صفر من غير ما حد يقول.
  if (sentOpening !== undefined) {
    const row = (data as Array<{ opening_balance?: unknown }>)[0];
    if (row && !openingBalanceKept(sentOpening, row.opening_balance)) throw new OpeningBalanceNotSavedError();
  }
}

/**
 * إيقاف/تشغيل طرف — بديل الحذف.
 *
 * الطرف اللي عليه فواتير أو سندات ما بيتحذفش (حارس في القاعدة، ميجريشن 20261219093000)، فالطريق
 * المسدود كان لازم يكون له مخرج: يتوقف، يختفي من القوايم الجديدة، وتاريخه يفضل زي ما هو.
 */
export async function setPartyActive(kind: PartyKind, id: string, active: boolean) {
  guardCommand("customers");
  const { data, error } = await supabase.from(kind).update({ active } as never).eq("id", id).select("id");
  if (error) throw explain(error);
  // مفيش صف راجع = مفيش صلاحية (RLS بترجّع نجاح بصفر صفوف)، مش إن الحفظ تم.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function savePayment(p: Omit<Payment, "id" | "created_at"> & { id?: string; created_at?: string }) {
  // fromAny: method and reference are newer than the generated Database types.
  // The row comes back so the device can hold the voucher the server actually wrote - with its own
  // date and id - before the pending entry that carried it is cleared.
  const { data, error } = await fromAny("payments").insert(p).select("*");
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) as Payment | undefined;
}

/** Corrects a recorded receipt or payment voucher in place (amount, note, date, method). */
export async function updatePayment(
  id: string,
  // group_id is here so a plain voucher that gains a second method becomes one split voucher,
  // instead of a second loose row that looks like another receipt.
  patch: Partial<Pick<Payment, "amount" | "direction" | "notes" | "created_at" | "method" | "reference" | "group_id" | "invoice_id">>,
) {
  guardCommand("collections");
  // select("id") so a voucher the database refused (no permission) is not reported as saved.
  const { data, error } = await fromAny("payments").update(patch).eq("id", id).select("id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function saveExpense(e: Omit<Expense, "id" | "created_at"> & { id?: string }) {
  guardCommand("expenses");
  // fromAny: receipt_path is newer than the generated Database types.
  // الصف بيرجع: الطابور بيكتب بعده `expense_update` يربط صورة الإيصال بـ`receipt_path`، وكان
  // `insert` من غير `select` بيرجّع `void` فالمعرّف دايمًا `undefined` والصورة تفضل في مخزن الجهاز.
  // `upsert` بنفس المعرّف: إعادة المحاولة بعد رد ضايع بتقع على نفس الصف مش بصف تاني.
  const { data, error } = await fromAny("expenses").upsert(e, { onConflict: "id", ignoreDuplicates: true }).select("id");
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { id?: string } | null | undefined;
  return row ?? (e.id ? { id: e.id } : undefined);
}

/** Corrects a recorded expense in place, so a wrong amount does not mean delete and retype. */
/**
 * One line in the stock log. Written where the change is written - the count and the hand-typed
 * quantity - and queued like everything else when there is no signal. The id comes from the device
 * so a replayed write lands once (the table has a unique client_id).
 */
/**
 * **صف بلا صنف أو بلا كمية أو بلا نوع مش حركة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * ٣٥١ صف من ٧٠٤ في `stock_movements` عند مينا فيهم **معرّف وتاريخ بس** — بلا `product_id` ولا كمية
 * ولا `kind`. الشاشة ما بتوريهمش (بتفلتر بالصنف)، بس أي جمع أو تقرير أو دمج نسخة بيعتبرهم حركات.
 * الحارس هنا: الحركة لازم تقول **أي صنف** و**إيه اللي اتغيّر** و**ليه** — وغير كده ما تتكتبش.
 */
export function isRealMovement(m: {
  product_id?: unknown;
  kind?: unknown;
  qty_before?: unknown;
  qty_after?: unknown;
  delta?: unknown;
}): boolean {
  if (!m || typeof m.product_id !== "string" || !m.product_id) return false;
  if (typeof m.kind !== "string" || !m.kind) return false;
  const num = (v: unknown) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  return num(m.qty_before) || num(m.qty_after) || num(m.delta);
}

export async function saveStockMovement(m: Omit<StockLog, "id" | "created_at"> & { id?: string }) {
  // صف ناقص ما يتكتبش: ما بنبعتش للسيرفر حركة مالهاش معنى.
  if (!isRealMovement(m)) return;
  // وقت التطبيق صراحةً: للحظة اللي الحركة بتوصل فيها القاعدة. الحركة الأوفلاين بتتكتب على الجهاز
  // قبل كده بوقت، والفرق بين الاتنين هو اللي الشاشة بتعرضه.
  const { data, error } = await fromAny("stock_movements").insert({
    ...m,
    applied_at: (m as { applied_at?: string | null }).applied_at ?? new Date().toISOString(),
    client_id: m.client_id ?? m.id ?? null,
  }).select("id");
  if (error) throw error;
  rowBack<unknown>(data, "حركة المخزون");
}

/** One item's log, newest first. Saved on the device under its own name, like a party's statement. */
/**
 * **حركات الصنف: رد السيرفر + اللي على الجهاز** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: نفس نمط قطع
 * الفواتير، جدول بعيد). `stock_movements:<productId>` بتتكتب من اللي اتحفظ بس، والقراءة بترجّعها
 * قبل السيرفر — فسجل صنف ممكن يطلع ناقص والتقرير يبني عليه.
 *
 * الحل زي `mergePartyInvoices`: الاتحاد بالـid مع السجل العام (`stock_movements`) بعد الرد.
 */
export function mergeStockMovements(
  server: StockLog[] | null | undefined,
  local: StockLog[] | null | undefined,
  productId: string,
): StockLog[] {
  const mine = (r: StockLog | null | undefined): r is StockLog => !!r && String(r.product_id ?? "") === String(productId);
  const listed = (Array.isArray(server) ? server : []).filter(mine);
  const seen = new Set(listed.map((r) => r.id).filter(Boolean) as string[]);
  const extra = (Array.isArray(local) ? local : []).filter((r) => mine(r) && r.id && !seen.has(r.id));
  return extra.length ? [...listed, ...extra] : listed;
}

/** سجل حركات الصنف من النسخة العامة على الجهاز — قراءة بس، ومفيش شبكة. */
async function localStockLogOfProduct(productId: string): Promise<StockLog[]> {
  try {
    const copy = await readOfflineEntry<StockLog[]>("stock_movements").catch(() => undefined);
    if (!Array.isArray(copy)) return [];
    return copy.filter((r) => r && String(r.product_id ?? "") === String(productId));
  } catch {
    return [];
  }
}

export const stockMovementsQuery = (productId: string) =>
  queryOptions({
    queryKey: ["stock_movements", productId],
    queryFn: async () => {
      const rows = await withOfflineFallback(
        "stock_movements",
        async () => {
          const { data, error } = await fromAny("stock_movements")
            .select("*")
            .eq("product_id", productId)
            .order("created_at", { ascending: false })
            .limit(500);
          if (error) throw error;
          const rows = (data ?? []) as StockLog[];
          // نفس الصفوف بتتجمّع في سجل واحد على الجهاز: النسخة الاحتياطية بتقرا المفتاح العام
          // `stock_movements`، والمفتاح لكل صنف لوحده مكانش بيملاه أبدًا (٢٢ ديسمبر ٢٠٢٦).
          void rememberStockLog(rows as Array<{ id?: string | null; created_at?: string | null; pending?: boolean }>);
          return rows;
        },
        [] as StockLog[],
        undefined,
        `stock_movements:${productId}`,
      );
      return mergeStockMovements(rows as StockLog[], await localStockLogOfProduct(productId), productId);
    },
  });

export async function updateExpense(
  id: string,
  patch: Partial<Omit<Expense, "id" | "created_at">>,
) {
  guardCommand("expenses");
  // `select("id")`: RLS بترجّع «نجاح» بصفر صفوف، فالشاشة كانت بتقول «تم الحفظ» والمصروف ما اتغيّرش.
  const { data, error } = await fromAny("expenses").update(patch).eq("id", id).select("id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/* ---- Batch 7: warehouses, transfers, activity, notifications, receipts ---- */

export const warehousesQuery = () =>
  queryOptions({
    queryKey: ["warehouses"],
    queryFn: () =>
      withOfflineFallback(
        "warehouses",
        async (): Promise<Warehouse[]> => {
          // دلو «من غير مخزن» مش مخزن بيتختار: صفوفه بتظهر كـ`unplaced` جنب رقم الفرع، ومش
          // بيدخل قوايم المخازن ولا التحويلات.
          const { data, error } = await fromAny("warehouses")
            .select("*")
            .neq("kind", "unplaced")
            .order("created_at", { ascending: true });
          if (error) throw error;
          return (data ?? []) as Warehouse[];
        },
        [],
      ),
  });

/** Creates a vehicle warehouse for a rep (admin only). */
export async function addWarehouse(name: string, memberId: string | null, id?: string) {
  guardCommand("stock");
  // The id is made on the device when the warehouse waits there, so a retry cannot make a second one.
  const { error } = await fromAny("warehouses").insert(
    id
      ? { id, name, kind: "vehicle", member_id: memberId }
      : { name, kind: "vehicle", member_id: memberId },
  );
  if (error) throw error;
}

/**
 * هل الجرد ده وصل القاعدة قبل كده؟
 *
 * صف حركة المخزون بيتكتب بنفس معرّف الطابور (`client_id`)، فوجود الصف معناه إن الجرد اتطبق والرد
 * هو اللي ضاع — مش إن الكتابة محتاجة تتعاد. من غير السؤال ده، إعادة إرسال جرد أوفلاين بتطبّق
 * الفرق مرتين: الكمية بتتغيّر بالفرق تاني، والرصيد بيبعد عن الواقع من غير أي رسالة.
 */
export async function stockCountLanded(clientId: string): Promise<boolean> {
  const { data, error } = await fromAny("stock_movements").select("id").eq("client_id", clientId).limit(1);
  // الخطأ بيتطلّع: ما ينفعش نطبّق الجرد وإحنا مش عارفين إذا كان وصل.
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/**
 * الكمية المعدودة لصنف واحد من جرد معتمد، وبيرجّع الحركة اللي اتطبقت فعلاً (قبل/بعد) —
 * مش الرقمين اللي اتكتبوا في الشاشة، لأن حركة تانية ممكن تكون عدّت في النص.
 */
export async function setProductQty(
  id: string,
  qty: number,
  base?: number,
  opts?: {
    /** المخزن اللي اتعدّ فيه. `null` لجرد الشركة: الفرق بيروح دلو «من غير مخزن». */
    warehouseId?: string | null;
    /** معرّف الطابور: إعادة الإرسال بعد رد ضايع ما تطبّقش الجرد تاني. */
    clientId?: string;
    reference?: string | null;
  },
): Promise<{ before: number; after: number }> {
  // نداء واحد على السيرفر: قفل على الصنف، الكمية، وتخصيص الفرق على المخزن، وسطر الحركة — في
  // معاملة واحدة. قبل كده الكمية والحركة كانوا نداءين، وقطع الاتصال بينهم كان بيخلّي إعادة الإرسال
  // تطبّق الجرد مرتين. والقاعدة كانت بتحمّل الفرق على المخزن الرئيسي مهما كان اللي اتعدّ فيه.
  const { data, error } = await supabase.rpc("apply_stock_count" as never, {
    p_product: id,
    p_qty: qty,
    p_base: base ?? qty,
    p_warehouse: opts?.warehouseId ?? null,
    p_client_id: opts?.clientId ?? null,
    p_reference: opts?.reference ?? null,
  } as never);
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { qty_before?: number; qty_after?: number } | null | undefined;
  // سيرفر رفض الصف بيرجّع بلا خطأ وبلا صفوف: ده مش جرد محفوظ.
  if (!row) throw new NotAllowedError("no rows");
  return { before: Number(row.qty_before) || 0, after: Number(row.qty_after) || 0 };
}

/**
 * إيقاف صنف (stopped_at = التاريخ) أو رجوعه للبيع (null). الصنف نفسه ما بيتمسحش:
 * الفواتير القديمة بتشيل اسمها وسعرها معاها، وبيعته بترجع بتعديل واحد.
 * select("id") عشان صف السيرفر رفضه (صلاحية، أو الصنف اتمسح) ما يتحسبش محفوظ.
 */
export async function setProductStopped(id: string, stoppedAt: string | null) {
  const { data, error } = await fromAny("products").update({ stopped_at: stoppedAt }).eq("id", id).select("id");
  if (error) throw explain(error);
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function removeWarehouse(id: string) {
  guardCommand("stock");
  const { data, error } = await fromAny("warehouses").delete().eq("id", id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/** Per-warehouse stock rows. */
export const stockQuery = () =>
  queryOptions({
    queryKey: ["product_stock"],
    queryFn: () =>
      withOfflineFallback(
        "product_stock",
        async (): Promise<ProductStock[]> => {
          const { data, error } = await fromAny("product_stock").select("*");
          if (error) throw error;
          return (data ?? []) as ProductStock[];
        },
        [],
      ),
  });

export async function transferStock(
  fromWarehouse: string,
  toWarehouse: string,
  productId: string,
  qty: number,
  requestId?: string,
) {
  guardCommand("stock");
  // With a request id the server does it once: the same id sent again (an answer that was lost, a
  // second tap) is answered as done and moves nothing.
  const { error } = requestId
    ? await supabase.rpc(
        "transfer_stock_once" as never,
        { p_from: fromWarehouse, p_to: toWarehouse, p_product: productId, p_qty: qty, p_request: requestId } as never,
      )
    : await supabase.rpc(
        "transfer_stock" as never,
        { p_from: fromWarehouse, p_to: toWarehouse, p_product: productId, p_qty: qty } as never,
      );
  if (error) throw error;
}

export const transfersQuery = () =>
  queryOptions({
    queryKey: ["stock_transfers"],
    queryFn: () =>
      withOfflineFallback(
        "stock_transfers",
        async (): Promise<StockTransfer[]> => {
          const { data, error } = await fromAny("stock_transfers")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(100);
          if (error) throw error;
          return (data ?? []) as StockTransfer[];
        },
        [],
      ),
  });

/** One item's warehouse transfers (a rep sees only his own: the database filters them). */
export const productTransfersQuery = (productId: string) =>
  queryOptions({
    queryKey: ["stock_transfers", "product", productId],
    queryFn: async (): Promise<StockTransfer[]> => {
      // The device's copy of the transfers answers when there is no connection.
      if (isOfflineNow()) {
        const saved = (await readOfflineEntry<StockTransfer[]>("stock_transfers")) ?? [];
        return saved.filter((t) => t.product_id === productId);
      }
      const { data, error } = await fromAny("stock_transfers")
        .select("*")
        .eq("product_id", productId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as StockTransfer[];
    },
    staleTime: 30_000,
  });

/** Activity log (admin only; the database hides it from reps). */
export const activityQuery = () =>
  queryOptions({
    queryKey: ["activity_log"],
    queryFn: async (): Promise<ActivityEntry[]> => {
      const uid = storedUserId() ?? "";
      if (uid && isLocalOnly()) {
        const local = await readOfflineEntry<ActivityEntry[]>("activity", uid).catch(() => undefined);
        markListLoaded("activity");
        return Array.isArray(local) ? local : [];
      }
      return withOfflineFallback(
        "activity",
        async (): Promise<ActivityEntry[]> => {
          const { data, error } = await fromAny("activity_log")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(200);
          if (error) throw error;
          return (data ?? []) as ActivityEntry[];
        },
        [] as ActivityEntry[],
      );
    },
  });

/** Manager notifications (admin only). */
export const notificationsQuery = () =>
  queryOptions({
    queryKey: ["notifications"],
    queryFn: () =>
      withOfflineFallback(
        "notifications",
        async (): Promise<AppNotification[]> => {
          const { data, error } = await fromAny("notifications")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(100);
          if (error) throw error;
          return (data ?? []) as AppNotification[];
        },
        [],
      ),
  });

/** Marks notifications as read by the signed-in user. */
export async function markNotificationsRead(rows: AppNotification[], userId: string) {
  const unread = rows.filter((n) => !n.read_by?.includes(userId));
  for (const n of unread) {
    const { error } = await fromAny("notifications")
      .update({ read_by: [...(n.read_by ?? []), userId] })
      .eq("id", n.id);
    if (error) throw error;
  }
}

/** Adds a manager notification (e.g. a credit-limit override by a rep). */
export async function pushNotification(
  kind: string,
  message: string,
  entityId: string | null = null,
) {
  const { error } = await fromAny("notifications").insert({ kind, message, entity_id: entityId });
  if (error) throw error;
}

/** Where an interrupted import left the owner's alert thresholds, so nothing stays silenced. */
export const notifyBackupKey = (companyId: string) => `notify-backup:${companyId}`;

/**
 * The «فاتورة كبيرة» alert for one sale, written by the phone as well as by the database trigger.
 * The trigger stayed silent on invoices above the threshold tonight, so the app no longer depends on
 * it alone: it reads the owner's threshold, skips when the alert is turned off (zero means off), and
 * checks for an alert already written about this invoice first, so the two never make a double.
 */
export async function notifyLargeInvoiceOnce(inv: {
  id: string;
  /** The invoice number as stored: a string, `CS-00012`. It is only printed, never counted. */
  number: string | null;
  total: number;
  invoice_type: string;
}): Promise<void> {
  if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") return;
  const { data } = await fromAny("companies")
    .select("id, notify_invoice_over, notify_discount_pct")
    .limit(1)
    .maybeSingle();
  const row = data as {
    id?: string;
    notify_invoice_over?: number | null;
    notify_discount_pct?: number | null;
  } | null;
  let over = Number(row?.notify_invoice_over ?? 5000);
  if (!(over > 0) && row?.id) {
    // Zero can also be what an interrupted import left behind. Put the owner's real threshold back.
    try {
      const saved = JSON.parse(localStorage.getItem(notifyBackupKey(String(row.id))) ?? "null") as {
        notify_invoice_over?: number | null;
        notify_discount_pct?: number | null;
      } | null;
      if (saved && Number(saved.notify_invoice_over) > 0) {
        await setNotifyThresholds(
          String(row.id),
          Number(saved.notify_invoice_over),
          Number(saved.notify_discount_pct ?? 3),
        );
        over = Number(saved.notify_invoice_over);
        localStorage.removeItem(notifyBackupKey(String(row.id)));
      }
    } catch {
      // no saved threshold: the alert stays off, as the owner set it
    }
  }
  if (!(over > 0) || !(Number(inv.total) >= over)) return;
  const { data: already } = await fromAny("notifications")
    .select("id")
    .eq("kind", "large_invoice")
    .eq("entity_id", inv.id)
    .limit(1);
  if (((already ?? []) as unknown[]).length > 0) return;
  // المبلغ بوحدته: الإشعار ده بيتقرا على الموبايل زي أي رقم في الشاشة، و«300.00» لوحدها
  // مش مبلغ. العملة من إعدادات الشركة، والافتراضي «ج.م» زي باقي البرنامج.
  const { data: cs } = await fromAny("company_settings").select("currency").limit(1).maybeSingle();
  await pushNotification(
    "large_invoice",
    t("فاتورة كبيرة: {n} بقيمة {v}", {
      n: invoiceNo(inv.number),
      v: moneyWithCurrency(Number(inv.total), cs as { currency?: string | null } | null),
    }),
    inv.id,
  );
}

/** Manager notification thresholds on the company. */
export async function setNotifyThresholds(
  companyId: string,
  invoiceOver: number,
  discountPct: number,
) {
  const { data, error } = await fromAny("companies")
    .update({ notify_invoice_over: invoiceOver, notify_discount_pct: discountPct })
    .eq("id", companyId)
    .select("notify_invoice_over,notify_discount_pct");
  if (error) throw error;
  const row = (data ?? [])[0] as { notify_invoice_over?: number; notify_discount_pct?: number } | undefined;
  if (!row) throw new NoRowBackError("حدود التنبيه");
  if (Number(row.notify_invoice_over) !== Number(invoiceOver) || Number(row.notify_discount_pct) !== Number(discountPct)) {
    throw new NoRowBackError("حدود التنبيه");
  }
}

/** Uploads an expense receipt photo and returns its storage path. */
export async function uploadReceipt(userId: string, file: File): Promise<string> {
  const ext =
    (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("receipts")
    .upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  return path;
}

/** A short-lived signed URL to view a receipt photo. */
export async function receiptUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from("receipts").createSignedUrl(path, 3600);
  if (error) return null;
  return data?.signedUrl ?? null;
}

export async function updateSalePrices(prices: Record<string, number>) {
  let failed = 0;
  for (const [id, price] of Object.entries(prices)) {
    // `select("id")` + صف راجع: RLS بترجّع نجاح بصفر صفوف، والشاشة كانت بتقول «تم الحفظ» والسعر
    // ما اتغيّرش خالص (مراجعة ٢/١٠٠، ١٨ ديسمبر ٢٠٢٦). الصفر صفوف بقى فشل، مش نجاح.
    const { data, error } = await supabase.from("products").update({ sale_price: price }).eq("id", id).select("id");
    if (error || !data || (data as unknown[]).length === 0) failed++;
  }
  return failed;
}

/** After any change, refresh every list so totals and balances stay in step. */
export function refreshAll(qc: QueryClient) {
  return qc.invalidateQueries();
}

/* ---- Batch 6: quotations, visits, custody, targets ---- */

export const quotationsQuery = () =>
  queryOptions({
    queryKey: ["quotations", scopeKey()],
    queryFn: async () => {
      const rows = await withOfflineFallback(
        "quotations",
        (signal) => fetchAllRows<Quotation>("quotations" as never, "*", "created_at", false, signal),
        [] as Quotation[],
      );
      return stripInvoiceLines(filterRowsForRep(rows, await repScopeNow()));
    },
  });

export async function saveQuotation(
  q: Omit<Quotation, "id" | "number" | "created_at" | "created_by"> & { id?: string },
  clientId?: string,
) {
  const payload = {
    party_id: q.party_id,
    party_name: q.party_name,
    party_phone: q.party_phone,
    items: q.items,
    discount: q.discount,
    extra_charges: q.extra_charges ?? [],
    total: q.total,
    notes: q.notes,
  };
  const { data, error } = q.id
    ? await fromAny("quotations").update(payload).eq("id", q.id).select("id")
    : await fromAny("quotations").insert(clientId ? { id: clientId, ...payload } : payload).select("id");
  if (error) throw error;
  rowBack<unknown>(data, "عرض السعر");
}

export async function deleteQuotation(id: string) {
  const { data, error } = await fromAny("quotations").delete().eq("id", id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/** The owner's silent install counter: one row per phone, no shop data in it. */
export interface InstallRow {
  id: string;
  device_id: string;
  platform: string | null;
  app_version: string | null;
  created_at: string;
  last_seen_at: string;
}

export const installStatsQuery = () =>
  queryOptions({
    queryKey: ["install_stats"],
    queryFn: async (): Promise<InstallRow[]> => {
      // شاشة تشخيص للمدير: أوفلاين مفيش نسخة محلية ليها، والقايمة الفاضية أهون من شاشة واقفة.
      if (isOfflineNow()) return [];
      const { data, error } = await fromAny("install_pings")
        .select("*")
        .order("last_seen_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as unknown as InstallRow[];
    },
    retry: false,
  });

/** Customer orders: what was asked for and when it is due. Never an invoice until he converts it. */
export const ordersQuery = () =>
  queryOptions({
    queryKey: ["orders", scopeKey()],
    // الطلب ممكن يتكتب من برّه (لينك الطلب) في أي لحظة: الشاشة بتسحب من السيرفر كل مرة تفتح،
    // عشان طلب العميل ما يستخبّاش ورا نسخة محفوظة على الجهاز.
    refetchOnMount: "always",
    queryFn: async () => {
      const rows = await withOfflineFallback(
        "orders",
        (signal) => fetchAllRows<Order>("orders" as never, "*", "created_at", false, signal),
        [] as Order[],
      );
      // **الطلبية اللي بقت فاتورة** (٢٥ ديسمبر ٢٠٢٦، vc284): الحالة بتتلبّس من خريطة الجهاز، فمهما
      // كانت النسخة اللي اتقرت قديمة، الطلبية المحوّلة بتظهر «تمت» ولها رقم فاتورة.
      /**
       * **رقمين قبل أي إصلاح** (٢٥ ديسمبر ٢٠٢٦): القايمة كانت بتطلع «الكل ٠» والصف موجود في الكاش،
       * فمش عارفين الاستعلام رجّع فاضي ولا الفلتر شاله. الرقمين بيتحفظوا على `window.__ordersRead`
       * ويتطبعوا في الكونسول: **كام صف رجع من القراءة، وكام بعد فلتر المندوب**.
       */
      const scoped = await repScopeNow();
      const afterDone = applyOrderDone(rows, storedUserId() ?? null);
      const filtered = filterRowsForRep(afterDone, scoped);
      try {
        const w = window as unknown as { __ordersRead?: Record<string, unknown> };
        w.__ordersRead = {
          read: rows.length,
          afterOrderDone: afterDone.length,
          afterRepFilter: filtered.length,
          repFiltering: !!scoped?.filtering,
          at: new Date().toISOString(),
        };
        // eslint-disable-next-line no-console
        console.info("[orders]", w.__ordersRead);
      } catch {
        // مفيش window (سيرفر): الأرقام مش محتاجة.
      }
      return filtered;
    },
  });

export async function saveOrder(o: {
  id?: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  items: InvoiceItem[];
  delivery_date: string | null;
  status?: Order["status"];
  notes: string | null;
}, insertId?: string): Promise<Order | null> {
  guardCommand("orders");
  const payload: Record<string, unknown> = {
    customer_id: o.customer_id,
    customer_name: o.customer_name,
    customer_phone: o.customer_phone,
    items: o.items,
    delivery_date: o.delivery_date,
    notes: o.notes,
  };
  if (o.status) payload["status"] = o.status;
  // A row made on the device keeps the id it was given there: the queue sends it again under the
  // same id, so a retry whose answer was lost can never make a second order.
  if (!o.id && insertId) payload["id"] = insertId;
  const write = () => {
    const q = o.id
      ? fromAny("orders").update(payload).eq("id", o.id)
      : fromAny("orders").insert(payload);
    return q.select("*").maybeSingle();
  };
  const { data, error } = await write();
  if (error) throw error;
  return (data ?? null) as unknown as Order | null;
}

export async function deleteOrder(id: string) {
  guardCommand("orders");
  const { data, error } = await fromAny("orders").delete().eq("id", id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/** A cancelled order keeps its place in the list but stops counting as work still waiting. */
export async function cancelOrder(id: string) {
  const { error } = await fromAny("orders").update({ status: "canceled" }).eq("id", id).select("id");
  if (error) throw error;
}

/**
 * An order that was delivered is invoiced through the invoice screen itself, so the cash/credit
 * choice is made there on the finished invoice. The order keeps its number and remembers which
 * invoice it became, so it is never converted twice.
 */
export async function markOrderInvoiced(orderId: string, invoiceId: string) {
  const { error } = await fromAny("orders")
    .update({ status: "done", invoice_id: invoiceId })
    .eq("id", orderId);
  if (error) throw error;
}

/** A quotation that became an invoice remembers which one, so it is never converted twice. */
export async function markQuotationInvoiced(quotationId: string, invoiceId: string) {
  const { error } = await fromAny("quotations").update({ invoice_id: invoiceId }).eq("id", quotationId).select("id");
  if (error) throw error;
}

/** What customers asked for and the shop did not have. One list, grouped by item. */
export const wantedQuery = () =>
  queryOptions({
    queryKey: ["wanted"],
    queryFn: () =>
      withOfflineFallback(
        "wanted",
        (signal) => fetchAllRows<WantedItem>("wanted_items" as never, "*", "created_at", false, signal),
        [] as WantedItem[],
      ),
  });

export async function addWantedItem(w: {
  customer_id: string | null;
  customer_name: string | null;
  product_id: string | null;
  product_name: string;
  unit: string | null;
  qty: number;
  order_id?: string | null;
  note?: string | null;
}): Promise<void> {
  const { data, error } = await fromAny("wanted_items").insert({
    customer_id: w.customer_id,
    customer_name: w.customer_name,
    product_id: w.product_id,
    product_name: w.product_name,
    unit: w.unit,
    qty: w.qty,
    order_id: w.order_id ?? null,
    note: w.note ?? null,
  }).select("id");
  if (error) throw error;
  rowBack<unknown>(data, "الصنف المطلوب");
}

export async function setWantedStatus(id: string, status: WantedItem["status"]): Promise<void> {
  const { error } = await fromAny("wanted_items").update({ status }).eq("id", id).select("id");
  if (error) throw error;
}

export const visitsQuery = () =>
  queryOptions({
    queryKey: ["visits"],
    queryFn: () =>
      withOfflineFallback(
        "visits",
        (signal) => fetchAllRows<Visit>("customer_visits" as never, "*", "visited_at", false, signal),
        [],
      ),
  });

export async function addVisit(
  v: { customer_id: string | null; customer_name: string; note: string | null },
  clientId?: string,
) {
  guardCommand("visits");
  // The id comes from the device when the visit waited there, so a replay hits the same row.
  const { data, error } = await fromAny("customer_visits").insert(clientId ? { id: clientId, ...v } : v).select("id");
  if (error) throw error;
  rowBack<unknown>(data, "الزيارة");
}

/** Quantity promotions. Everyone in the company reads them (cached for offline); only owner/manager can change them. */
export const promotionsQuery = () =>
  queryOptions({
    queryKey: ["promotions"],
    queryFn: () =>
      withOfflineFallback(
        "promotions",
        (signal) => fetchAllRows<Promotion>("promotions" as never, "*", "created_at", false, signal),
        [],
      ),
  });

export async function savePromotion(p: Omit<Promotion, "id" | "created_at"> & { id?: string }, newId?: string) {
  guardCommand("price_lists");
  const { id, ...row } = p;
  // معرّف من الجهاز للعرض الجديد: إرسالين متوازيين لنفس العرض كانوا بيعملوا صفين.
  const q = id
    ? fromAny("promotions").update(row).eq("id", id)
    : newId
      ? fromAny("promotions").upsert({ id: newId, ...row }, { onConflict: "id", ignoreDuplicates: true })
      : fromAny("promotions").insert(row);
  const { data, error } = await q.select("id");
  if (error) throw error;
  rowBack<unknown>(data, "العرض");
}

export async function deletePromotion(id: string) {
  guardCommand("price_lists");
  const { data, error } = await fromAny("promotions").delete().eq("id", id).select("id");
  if (error) throw error;
  // No error and no row back: the server refused it, so it is not deleted.
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export const advancesQuery = () =>
  queryOptions({
    queryKey: ["advances", scopeKey()],
    queryFn: async () => {
      const rows = await withOfflineFallback(
        "advances",
        (signal) => fetchAllRows<Advance>("rep_advances" as never, "*", "created_at", false, signal),
        [] as Advance[],
      );
      // عهدة المندوب بيكتبها المدير، فمالكها `member_id` مش اللي كتبها.
      return filterRowsForRep(rows, await repScopeNow(), "member_id");
    },
  });

export async function addAdvance(a: {
  id?: string;
  member_id: string;
  kind: "give" | "settle";
  amount: number;
  note: string | null;
}) {
  const { data, error } = await fromAny("rep_advances").insert(a).select("id");
  if (error) throw error;
  rowBack<unknown>(data, "العهدة");
}

export const targetsQuery = () =>
  queryOptions({
    queryKey: ["targets"],
    queryFn: () =>
      withOfflineFallback(
        "targets",
        async (): Promise<MemberTarget[]> => {
          const { data, error } = await fromAny("member_targets").select("*");
          if (error) throw error;
          return (data ?? []) as MemberTarget[];
        },
        [],
      ),
  });

export async function setMemberTarget(
  companyId: string,
  userId: string,
  month: string,
  target: number,
  commissionPct: number,
  salary = 0,
) {
  const { error } = await fromAny("member_targets").upsert({
    company_id: companyId,
    user_id: userId,
    month,
    target,
    commission_pct: commissionPct,
    salary,
  });
  if (error) throw error;
  const { data: back, error: readError } = await fromAny("member_targets")
    .select("target,commission_pct,salary")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .eq("month", month)
    .limit(1);
  if (readError) throw readError;
  const row = (back ?? [])[0] as { target?: number; commission_pct?: number; salary?: number } | undefined;
  if (!row) throw new NoRowBackError("هدف المندوب");
  if (
    Math.abs(Number(row.target) - Number(target)) > 0.0001 ||
    Math.abs(Number(row.commission_pct) - Number(commissionPct)) > 0.0001 ||
    Math.abs(Number(row.salary ?? 0) - Number(salary)) > 0.0001
  ) {
    throw new NoRowBackError("هدف المندوب");
  }
}

/** Uploads the company logo and returns its storage path. */
export async function uploadLogo(userId: string, file: File): Promise<string> {
  const ext =
    (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
  const path = `${userId}/logo-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("branding")
    .upload(path, file, { contentType: file.type || "image/png", upsert: true });
  if (error) throw error;
  return path;
}

/** Public URL of the company logo (the branding bucket is public). */
export function logoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const { data } = supabase.storage.from("branding").getPublicUrl(path);
  return data?.publicUrl ?? null;
}

/**
 * Deletes all of the signed-in user's business data (account deletion support).
 *
 * **النداء بيتعاد لو اتقطع** (٣٠ ديسمبر ٢٠٢٦، عيبان ٤٨ و٥٢): كان نداء RPC واحد، وأي مهلة أو قطع في
 * النص على بيانات بحجم بيانات مينا كان بيوقّف الحذف في نصّه والمستخدم يشوف «تعذر». الحذف متكرر
 * بأمان (النداء التاني بيمسح صفر)، فاللي بيتغيّر هو المحاولات، مش الحذف نفسه ولا تأكيد الكلمة.
 */
export async function deleteMyData() {
  await runDeleteWithRetry(() => supabase.rpc("delete_my_data" as never));
  await bumpDataEpoch();
  // The data is gone, the account is not: it must still have a company to work in. The function is
  // a no-op when the company is there, so this only matters on a database that removed it.
  await ensureMyCompany();
}

/**
 * Says on the server that the data under every saved copy has been replaced, so a copy written
 * before this moment is dropped on every device instead of being shown as current.
 *
 * Called from the two places that replace the data - the import from the old program, and
 * "delete my data" - instead of from inside those database functions. Rewriting one of them to
 * notice meant sending a copy of it, and a replaced function whose return type differs from the
 * live one stops the whole script: that is how the epoch file failed on the first run.
 *
 * A database that has not had the epoch file run yet answers "no such function". That is ignored:
 * the data change itself already landed and must not be reported as failed because of the stamp.
 */
export async function bumpDataEpoch(): Promise<void> {
  try {
    const { error } = await supabase.rpc("bump_data_epoch" as never);
    if (error && !missingFunction(error)) {
      console.warn("data epoch: could not stamp the change", error.message);
    }
  } catch (e) {
    console.warn("data epoch: could not stamp the change", e);
  }
}

/* ---- Company and team roles ---- */

export type MemberRole = "owner" | "manager" | "rep";

export interface Membership {
  company_id: string;
  user_id: string;
  role: MemberRole;
  rep_code: string | null;
  display_name: string | null;
  /** The branch a rep works in; null = the company's main branch. */
  branch_id?: string | null;
}

export interface CompanyInfo {
  id: string;
  name: string;
  join_rep: string | null;
  join_manager: string | null;
  /** Manager notification thresholds (admins only). */
  notify_invoice_over?: number | null;
  notify_discount_pct?: number | null;
  /** Owner only: the install counter row is readable and its screen is reachable. */
  show_install_stats?: boolean;
  /** The public order link token: the customer opens it without an account. */
  public_order_token?: string | null;
}

// company_members / companies are not in the generated Database types yet, so cast.
const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/** The signed-in user's membership (own row) plus the company and, for admins, the join codes. */
export const teamQuery = () =>
  queryOptions({
    queryKey: ["team"],
    // الدور بيتحفظ من **أي** إجابة: من السيرفر أو من نسخة الجهاز. قبل كده كان بيتحفظ جوّه قراءة
    // السيرفر بس، فجهاز فتح أول مرة وهو أوفلاين كان بيفضل بلا دور — وفلتر المندوب ما يشتغلش،
    // فيشوف مستندات مندوب تاني لو النسخة القديمة فيها شغل حد غيره (قاسه التشغيل: P75).
    queryFn: async () => {
      // **الجهاز المحلي مالهوش أعضاء غير المالك** (٢٣ ديسمبر ٢٠٢٦): القراءة من `company_members`
      // كانت بترجع فاضية، فالشاشات اللي بتسأل «أنا مالك؟» كانت بتقول لأ — وشاشة الصلاحيات تطلع
      // فاضية. الحكم هنا قبل أي نداء، فمفيش طلب بيفشل في وضع مالوش فيه سيرفر أصلًا.
      const localTeam = localOwnerTeam();
      if (localTeam) {
        saveRoleOnDevice(localTeam.me.user_id, localTeam.me.role);
        return localTeam;
      }
      const team = await withOfflineFallback(
        "team",
        async (): Promise<{
          me: Membership | null;
          members: Membership[];
          company: CompanyInfo | null;
        }> => {
          // The id is on the device: `auth.getUser()` is another network round-trip that can hang, and
          // this list is not worth one. The members read below is the only request it needs.
          const uid = storedUserId() ?? undefined;
          const { data: memRows, error: memErr } = await fromAny("company_members").select("*");
          if (memErr) throw memErr;
          const members = (memRows ?? []) as Membership[];
          const me = members.find((m) => m.user_id === uid) ?? null;
          // الدور بيتحفظ على الجهاز هنا، عشان فلتر المندوب يشتغل بعد كده من غير شبكة.
          saveRoleOnDevice(uid ?? null, me?.role ?? null);
          let company: CompanyInfo | null = null;
          if (me) {
            const { data: c } = await fromAny("companies")
              // select * so a company row from an older database (missing an optional column) still loads
              // instead of failing the whole read and hiding the team and alerts cards.
              .select("*")
              .eq("id", me.company_id)
              .maybeSingle();
            let codes: { rep_code: string; manager_code: string } | null = null;
            if (me.role === "owner" || me.role === "manager") {
              const { data: jc } = await fromAny("company_join_codes")
                .select("rep_code, manager_code")
                .eq("company_id", me.company_id)
                .maybeSingle();
              if (jc)
                codes = { rep_code: String(jc.rep_code), manager_code: String(jc.manager_code) };
            }
            const row = c as {
              id: string;
              name: string | null;
              notify_invoice_over?: number | null;
              notify_discount_pct?: number | null;
              show_install_stats?: boolean | null;
              public_order_token?: string | null;
            } | null;
            if (row)
              company = {
                id: row.id,
                name: row.name ?? "",
                join_rep: codes?.rep_code ?? null,
                join_manager: codes?.manager_code ?? null,
                notify_invoice_over: row.notify_invoice_over ?? null,
                notify_discount_pct: row.notify_discount_pct ?? null,
                // العلم ما بيتفعّلش تلقائي للمدير: عدّاد الأجهزة لصاحب الحساب بس (P38).
                show_install_stats: row.show_install_stats === true || me.role === "owner",
                public_order_token: row.public_order_token ?? null,
              };
          }
          return { me, members, company };
        },
        { me: null, members: [], company: null },
      );
      const role = team?.me?.role;
      if (role) saveRoleOnDevice(storedUserId() ?? null, role);
      return team;
    },
  });

/**
 * A company for this account, created if it has none.
 *
 * A fresh signup used to land with no company at all: the trigger that should give every account a
 * one-person company was never attached to auth.users. The database function reads first and writes
 * only when something is missing, so calling it on app open costs one cheap call and fixes an account
 * that signed up while the trigger was absent.
 */
export async function ensureMyCompany(): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("ensure_my_company" as never);
    if (error) return null;
    return (data as string) ?? null;
  } catch {
    return null;
  }
}

export async function joinCompany(code: string): Promise<MemberRole> {
  const { data, error } = await supabase.rpc(
    "join_company" as never,
    { p_code: code.trim() } as never,
  );
  if (error) throw error;
  return data as unknown as MemberRole;
}

export async function renameCompany(companyId: string, name: string) {
  const { data, error } = await fromAny("companies").update({ name }).eq("id", companyId).select("id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/**
 * New join codes, and a row created when the company never had one. The old version only ran an
 * UPDATE, so a company whose codes row was missing kept showing nothing and the button did nothing.
 * The function is an upsert now.
 */
export async function regenerateJoinCodes(): Promise<{
  rep_code: string;
  manager_code: string;
} | null> {
  const { data, error } = await supabase.rpc("regenerate_join_codes" as never);
  if (error) throw error;
  const row = (data as Array<{ rep_code?: string; manager_code?: string }> | null)?.[0];
  return row?.rep_code
    ? { rep_code: String(row.rep_code), manager_code: String(row.manager_code) }
    : null;
}

/** Fills in missing join codes without changing the ones already in use. */
export async function ensureJoinCodes(): Promise<{
  rep_code: string;
  manager_code: string;
} | null> {
  const { data, error } = await supabase.rpc("ensure_join_codes" as never);
  if (error) throw error;
  const row = (data as Array<{ rep_code?: string; manager_code?: string }> | null)?.[0];
  return row?.rep_code
    ? { rep_code: String(row.rep_code), manager_code: String(row.manager_code) }
    : null;
}

export async function setMemberRole(userId: string, role: MemberRole) {
  guardCommand("users");
  const { data, error } = await fromAny("company_members").update({ role }).eq("user_id", userId).select("user_id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

/**
 * Moves a rep to another branch (owner or manager). Only the member changes: every invoice and
 * record keeps the branch it was made in, and his van stock goes with him.
 */
export async function assignMemberBranch(userId: string, branchId: string) {
  const { error } = await supabase.rpc("assign_member_branch" as never, { p_user: userId, p_branch: branchId } as never);
  if (error) throw error;
}

export async function removeMember(userId: string) {
  guardCommand("users");
  const { data, error } = await fromAny("company_members").delete().eq("user_id", userId).select("user_id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new NotAllowedError("no rows");
}

export async function transferOwnership(userId: string) {
  const { error } = await supabase.rpc("transfer_ownership" as never, { p_user: userId } as never);
  if (error) throw error;
}

/** Deletes the account itself (and, for a sole owner, the whole company). */
export async function deleteMyAccount() {
  const { error } = await supabase.rpc("delete_my_account" as never);
  if (error) throw error;
}

/**
 * **الأصناف من الجهاز لما مفيش دفع للسيرفر** (٢٥ ديسمبر ٢٠٢٦، vc274).
 *
 * الشرط كان `isLocalOnly()`، والوضع ممكن يكون `unknown` — فشاشة قوائم الأسعار كانت بتقرا أصناف
 * السيرفر (فاضية على الجهاز) وتقول «مفيش صنف بالاسم ده» لأي صنف موجود. القاعدة واحدة في البرنامج:
 * `!mayPush()`.
 */
export function productsFromDevice(uid: string | null | undefined, canPush: boolean): boolean {
  return !!uid && !canPush;
}
