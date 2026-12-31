import { unitOf, unitSuffix } from "@/lib/units";
import { ExportButton } from "@/components/app/ExportXlsx";
import { useAllowed } from "@/components/app/NotAllowed";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { shownSendProblem } from "@/lib/offline-errors";
import { compareNewest, compareOldest } from "@/lib/invoice-order";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileSpreadsheet, Plus, SearchCheck, SlidersHorizontal } from "lucide-react";
import { invoicesFirstPageQuery, invoicesQuery, paymentsQuery, purchasePriceItemsQuery, settingsQuery } from "@/lib/data";
import { invoiceCountFromDb, invoicePageFromDb } from "@/lib/local-db-session";
import { INVOICE_TYPE_LABELS, type Invoice, type InvoiceType, type Payment } from "@/lib/types";
import { formatDate, formatDateTime, invoiceNo, round2, moneyWithCurrency, formatQty, formatMoney, arabicCount } from "@/lib/format";
import { linkedPaidToInvoice, remainingOf } from "@/lib/accounting";
import { exportPaid } from "@/lib/invoice-export";
import { allocatePaidToInvoicesAll } from "@/lib/paid-allocation";
import { Money, moneyTone } from "@/components/app/Money";
import { downloadXlsx } from "@/lib/xlsx";
import { invoiceMatchesSearch, invoiceSearchIndex, searchNeedle } from "@/lib/invoice-search-text";
import { normalizeArabicName } from "@/lib/party-search";
import { MissingDeviceCopyNotice } from "@/components/app/MissingDeviceCopyNotice";
import { IncompleteDocsNote } from "@/components/app/IncompleteDocsNote";
import { lastEntriesReadWasComplete } from "@/lib/offline-cache";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded, useOnlineNow } from "@/lib/offline-status";
import { queuedEditIds } from "@/lib/offline-queue";
import { isLocalOnly } from "@/lib/local-only";
import { usePendingQueue } from "@/lib/pending";
import { SearchBox } from "@/components/app/SearchBox";
import { DateField } from "@/components/app/DateField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { applyQueuedInvoiceWrites, discardPending, usePendingInvoices, usePendingWrites, type PendingInvoice } from "@/lib/pending";
import { retryQueued } from "@/lib/offline-queue";
import { storedUserId } from "@/lib/auth-session";
import { t } from "@/lib/i18n";
import { askConfirm } from "@/components/app/ask-confirm";
import { cairoDay } from "@/lib/cairo-time";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch, viewForChoice, type BranchChoice } from "@/lib/branch-scope";
import { BranchBadge, BranchChoiceChips, BranchNote } from "@/components/app/BranchScope";

export const Route = createFileRoute("/_authenticated/invoices")({
  // Arriving from a number elsewhere in the app: the invoice types it was built from, and the days.
  validateSearch: (
    s: Record<string, unknown>,
  ): { types?: string | undefined; from?: string | undefined; to?: string | undefined; branch?: string | undefined } => ({
    types: typeof s["types"] === "string" ? s["types"] : undefined,
    from: typeof s["from"] === "string" ? s["from"] : undefined,
    to: typeof s["to"] === "string" ? s["to"] : undefined,
    // كارت الرئيسية بيجمع كل الفروع، فلازم يفتح القايمة على «كل الفروع» مش على فرع واحد.
    branch: typeof s["branch"] === "string" ? s["branch"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "الفواتير — المندوب" },
      { name: "description", content: "كل فواتير البيع والشراء والمرتجعات مع البحث بالاسم أو التاريخ أو الرقم." },
      { property: "og:title", content: "الفواتير — المندوب" },
      { property: "og:description", content: "كل فواتير البيع والشراء والمرتجعات." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InvoicesPage,
});

type InvoiceSort = "newest" | "oldest" | "amountDesc" | "amountAsc";
const SORTS: Array<[InvoiceSort, string]> = [
  ["newest", "الأحدث"],
  ["oldest", "الأقدم"],
  ["amountDesc", "المبلغ الأكثر"],
  ["amountAsc", "المبلغ الأقل"],
];

const FILTERS: Array<{ key: InvoiceType | "all"; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "cash_sale", label: "نقدي" },
  { key: "credit_sale", label: "آجل" },
  { key: "purchase", label: "مشتريات" },
  { key: "sale_return", label: "مرتجع بيع" },
  { key: "purchase_return", label: "مرتجع شراء" },
];

export const TYPE_BADGE: Record<InvoiceType, string> = {
  cash_sale: "bg-badge-cash",
  credit_sale: "bg-badge-credit",
  purchase: "bg-badge-purchase",
  sale_return: "bg-badge-sale-return",
  purchase_return: "bg-badge-purchase-return",
};

/**
 * Unpaid remainder; returns and fully-paid invoices have none.
 *
 * `linked` is what vouchers tied to this invoice already collected (`payments.invoice_id`) — the
 * screen's own «الباقي» and the paper both subtract it. Without it a fully-paid credit invoice kept
 * showing its whole total in the list, the «غير المدفوع» filter and the Excel export.
 */
export function invoiceRemaining(inv: Invoice, linked = 0): number {
  if (inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return") return 0;
  return Math.max(round2(remainingOf(inv) - linked), 0);
}

/**
 * يوم القاهرة (yyyy-mm-dd) لفلترة المدى. كان بياخد يوم الموبايل، فبيعة ٢٣:٣٠ على موبايل بتوقيت
 * تاني كانت بتتفتكر في يوم تاني غير اللي التقارير بتحسبها بيه.
 */
export function localDay(iso: string | Date): string {
  return cairoDay(iso);
}

/** Rows in the live first page (invoicesFirstPageQuery's default limit). */
const FIRST_PAGE = 300;


function InvoicesPage() {
  const navigate = useNavigate();
  const { data: settings } = useQuery(settingsQuery());
  const { types: typesParam, from: fromParam, to: toParam, branch: branchParam } = Route.useSearch();
  /**
   * **الفلتر بيتقال بمعناه، مش «مفلتر من شاشة تانية»** (٢٣ ديسمبر ٢٠٢٦، المراجع ٢٥٩).
   *
   * الشريط ده كان بيقول للمستخدم إن الشاشة اتفلترت من مكان تاني — وهو ما عملش حاجة. والأسوأ إن
   * اللي داخل من كارت «بيع اليوم» في الرئيسية كان بيفتكر إن دي كل فواتيره. دلوقتي الشريط بيقول
   * الفلتر اللي شغال فعلًا، وجنبه «مسح الفلتر».
   */
  const filterWhat = (): string => {
    const today = cairoDay(new Date());
    const day = (key: string) => (key === today ? t("النهارده") : key);
    if (fromParam && toParam) return fromParam === toParam ? day(fromParam) : t("من {a} إلى {b}", { a: day(fromParam), b: day(toParam) });
    if (fromParam) return t("من {a}", { a: day(fromParam) });
    if (toParam) return t("إلى {b}", { b: day(toParam) });
    return t("نوع محدد");
  };
  // The newest invoices open the screen instantly; the rest of the history streams in behind it,
  // so search and the CSV export still cover every invoice once it has landed.
  // Not a suspense read: the screen paints from the copy on the device at once and fills in behind
  // it. A loader that waited on this request is what left a bare spinner on the whole screen.
  const firstPageRead = useQuery(invoicesFirstPageQuery());
  const firstPage = firstPageRead.data;
  /**
   * The full history waits for the first paint.
   *
   * It is the biggest list on the phone, and reading it deserializes every invoice row — doing that
   * while the screen is drawing held the first content back by more than a second even though the
   * newest page was already here (Mena, 16 December 2026). The screen paints the page it has, then
   * this read starts and the rest of the history joins the same list.
   */
  const [fullReady, setFullReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFullReady(true), 0);
    return () => clearTimeout(t);
  }, []);
  // The whole history, with its own handle: while it is still coming the screen has to say so and
  // offer «جرّب تاني», instead of printing the rows it has as if they were the whole book (P57).
  const fullHistory = useQuery({ ...invoicesQuery(), enabled: fullReady });
  /**
   * **القراءة الناقصة بتتعاد في الخلفية، والشاشة ما بتقفش** (٣١ ديسمبر ٢٠٢٦): علم القراءة
   * (`lastEntriesReadWasComplete`) كان بيترمي بعد ما بيتحسب. هنا بيتقرا بعد كل قراءة؛ لو ناقص،
   * محاولة واحدة في الخلفية بعد لحظة، ولو لسه ناقص بعدها يظهر سطر واحد هادي. الأرقام اللي على
   * الشاشة بتفضل زي ما هي — مفيش بلوك ولا لودر على الشاشة كلها.
   */
  const [docsIncomplete, setDocsIncomplete] = useState(false);
  const docsRetried = useRef(false);
  const qcList = useQueryClient();
  useEffect(() => {
    const incomplete = !lastEntriesReadWasComplete();
    setDocsIncomplete(incomplete);
    if (!incomplete || docsRetried.current) return;
    docsRetried.current = true;
    const timer = setTimeout(() => {
      void qcList.invalidateQueries({ queryKey: ["invoices"] });
      void qcList.invalidateQueries({ queryKey: ["invoices_page"] });
    }, 1200);
    return () => clearTimeout(timer);
  }, [fullHistory.dataUpdatedAt, qcList]);
  const allInvoices = fullHistory.data;
  const onlineNow = useOnlineNow();
  const pendingInvoices = usePendingInvoices();
  /**
   * **المستندات المحلية بتتعرض محفوظة** (٢٠ ديسمبر ٢٠٢٦): في الشركة ذات المستخدم الواحد مفيش إرسال،
   * فالكارت البرتقالي «بانتظار الإرسال» وسطر «هتتبعت لوحدها» و«جرّب تاني» مش مكانهم — المستند محفوظ
   * على الجهاز وخلاص. الأرقام ما بتتغيّرش: نفس الصف ونفس القيمة.
   */
  const localIds = useMemo(
    () => new Set(pendingInvoices.filter((p) => p.local).map((p) => p.id)),
    [pendingInvoices],
  );
  // Nothing saved on the device and no answer from the server: an empty list here is not "none".
  const notLoaded = useNotLoaded("invoices_page");
  // The newest 300 are fetched on every visit; the full history streams in behind them. Take both,
  // newest first and once each, so an invoice saved a moment ago cannot be hidden by a list that is
  // still sitting in the cache from an earlier visit.
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const invoices = useMemo(() => {
    const seen = new Set<string>();
    const merged: Invoice[] = [];
    const page = firstPage ?? [];
    for (const row of page) {
      seen.add(row.id);
      merged.push(row);
    }
    // The newest page is always fetched live, so it is the truth for its own time window. A row of
    // the full history that falls inside that window but is not in the page was deleted: a copy of
    // the history kept on the device (or one that failed to refresh) must not bring it back.
    const windowStart = page.length >= FIRST_PAGE ? page[page.length - 1]!.created_at : "";
    // الحد **حاسم**: الصفوف الأقدم من أقدم صف في الصفحة بتتاخد من التاريخ، والصفوف اللي **بنفس
    // اللحظة** بتتاخد كمان. الفواتير القديمة كلها متسجلة ١٢:٠٠ الضهر، فـ٤٠٠ فاتورة في يوم واحد
    // كانت الصفحة (٣٠٠) تقف عند ١٢:٠٠ والباقي بيتشال معاها: الشاشة كانت تعرض ٣٧٦ فاتورة وصافي
    // البيع ٣٧٦٠٠٠ بدل ٤٠٠٠٠٠ (مني، ١٨ ديسمبر ٢٠٢٦). الحذف اللي بيتحامى منه الفلتر بقى صفه أقدم
    // من الحد (الفواتير الجديدة ليها وقتها الحقيقي)، فمفيش فاتورة متمسوحة بترجع.
    for (const row of allInvoices ?? []) {
      if (seen.has(row.id)) continue;
      if (windowStart && row.created_at > windowStart) continue;
      seen.add(row.id);
      merged.push(row);
    }
    merged.sort(compareNewest);
    // التعديل اللي على الجهاز هو الرقم الصح: القايمة كانت بتعرض قيمة السيرفر (1,000) والفاتورة
    // نفسها بتعرض التعديل (900) — رقمين لنفس الفاتورة (مني، 15 ديسمبر 2026).
    return applyQueuedInvoiceWrites(merged, queue, writes);
  }, [allInvoices, firstPage, queue, writes]);
  // Owners and managers: the branch on screen by default, or another one, or all of them.
  const branchView = useBranchView();
  const [branchChoice, setBranchChoice] = useState<BranchChoice>(branchParam === "all" ? "all" : "active");
  const shownView = viewForChoice(branchView, branchChoice);
  const [filter, setFilter] = useState<InvoiceType | "all">("all");
  const [sort, setSort] = useState<InvoiceSort>("newest");
  // **البحث بيتأخر ٢٥٠ مللي** (٢٢ ديسمبر ٢٠٢٦): الفلترة كانت بتتنفّذ مع كل حرف على القايمة كلها.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);
  // Cards on screen: the first 100, then 200 more per tap on عرض المزيد. The count belongs to the
  // current search and filters, so changing either starts again from the first 100 instead of
  // re-rendering the thousands of cards he had already expanded.
  const [expanded, setExpanded] = useState({ key: "", n: 100 });
  const [showFilters, setShowFilters] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  /**
   * **قايمة المرتجعات اللي بزيادة عن المباع** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): المستند بيتحفظ ويتعلّم،
   * والفلتر ده هو القايمة اللي يفتحها ويراجعها بنفسه. مفيش مستند بيتعدّل من هنا.
   */
  const [excessOnly, setExcessOnly] = useState(false);
  // Whose invoices: a customer's or a supplier's. Purchase types are the supplier side.
  const [partySide, setPartySide] = useState<"all" | "customers" | "suppliers">("all");
  /**
   * **فلتر عميل/مورد بالاسم** (٢٥ ديسمبر ٢٠٢٦، المراجع: «مفيش فلتر عميل بالاسم»، و«نوع الطرف»
   * بيفرّق عميل/مورد بس). الخيارات من الفواتير اللي على الشاشة نفسها: مفيش قايمة عملاء كاملة
   * لازم تتحمّل عشان تفلتر، والفلتر بيعرض اللي عنده فواتير فعلًا.
   */
  const [partyFilter, setPartyFilter] = useState("");
  const partyKeyOf = (inv: Invoice) => (inv.party_id ? `id:${inv.party_id}` : `name:${inv.party_name ?? ""}`);
  const partyOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invoices) {
      if (!inv.party_id && !inv.party_name) continue;
      const key = partyKeyOf(inv);
      if (!map.has(key)) map.set(key, inv.party_name || t("نقدي"));
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "ar"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices]);
  // Cash or credit: the invoice type itself, so nothing new has to be stored.
  const [payKind, setPayKind] = useState<"all" | "cash" | "credit">("all");
  const [priceOpen, setPriceOpen] = useState(false);
  const [priceQuery, setPriceQuery] = useState("");

  /**
   * اللي اتحصّل بسندات مربوطة بالفواتير. مش `useSuspenseQuery`: القايمة لازم ترسم حتى لو السندات
   * لسه بتوصل، والباقي بيتظبط لما تنزل. من غيرها الفاتورة المسدّدة كاملة كانت تفضل في «غير المدفوع»
   * وبباقيها في إكسل (١٨ ديسمبر ٢٠٢٦).
   */
  const paymentsRead = useQuery({ ...paymentsQuery(), staleTime: 30_000 });
  const linkedPaid = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of paymentsRead.data ?? []) {
      if (!p.invoice_id || p.direction === "out") continue;
      map.set(p.invoice_id, (map.get(p.invoice_id) ?? 0) + (Number(p.amount) || 0));
    }
    return map;
  }, [paymentsRead.data]);
  /**
   * **نصيب السندات غير المربوطة** (٢٩ ديسمبر ٢٠٢٦): القايمة كانت بتخصم السند المربوط بس، و٣٬٩٢٣ سند
   * من ٣٬٩٢٤ مش مربوطين — فكل فاتورة كانت تبان غير مدفوعة. التوزيع وقت العرض بس.
   */
  const fifoPaid = useMemo(
    () => allocatePaidToInvoicesAll((allInvoices ?? []) as Invoice[], (paymentsRead.data ?? []) as Payment[]),
    [allInvoices, paymentsRead.data],
  );
  const remainingWithLinked = useCallback(
    (inv: Invoice) => invoiceRemaining(inv, (linkedPaid.get(inv.id) ?? 0) + (fifoPaid.get(inv.id) ?? 0)),
    [linkedPaid, fifoPaid],
  );

  const s = search.trim().toLowerCase();
  // A link from another screen names the invoice types it counted, e.g. cash_sale,credit_sale.
  const allowedTypes = useMemo(() => (typesParam ? new Set(typesParam.split(",").filter(Boolean)) : null), [typesParam]);
  // مفتاح «فواتير الشراء»: مقفول ⇒ المشتريات ومرتجعاتها مش ظاهرة (ده الافتراضي للمندوب).
  const canSeePurchases = useAllowed("purchase_invoices") === true;

  // The text each invoice is searched by, built once per data change.
  // It used to be rebuilt for every invoice on every keystroke, with three Intl formatters per
  // row: on 13k invoices that is ~1.5s of blocked main thread per character on a laptop, several
  // seconds on a phone, so the field looked like it was not accepting typing at all.
  const searchText = useMemo(() => (s ? invoiceSearchIndex(invoices) : null), [invoices, s]);
  // الحاجة اللي بندوّر عليها بتتطبع مرة واحدة، مش مرة لكل فاتورة.
  const needle = useMemo(() => searchNeedle(s), [s]);

  /**
   * **الفلاتر كلها في دالة واحدة** (٣٠ ديسمبر ٢٠٢٦): التصدير بقى بيلف على صفحات من قاعدة الجهاز،
   * فلازم يمرّ على **نفس** الشروط بالحرف — نسخة تانية من الفلتر معناها ملف فيه صفوف مش زي الشاشة.
   */
  const matches = useCallback(
    (inv: Invoice) => {
        /**
         * **فواتير الشراء** (مينا، ٢٣ ديسمبر ٢٠٢٦: «المندوب والمشرف مايشوفوش أي حاجة تخص الموردين
         * ولا فواتير الشراء»): الصفوف دي بتختفي من القايمة والمجاميع لما المفتاح مقفول. المفتاح
         * بند في كشف الصلاحيات، وصاحب الحساب بيفتحه — مش قاعدة ثابتة.
         * «مش معروف» (أول فتحة أوفلاين) بتتعامل كمسموح: ما نخبّيش بيانات عن حد من غير دليل.
         */
        if (!canSeePurchases && (inv.invoice_type === "purchase" || inv.invoice_type === "purchase_return")) return false;
        if (filter !== "all" && inv.invoice_type !== filter) return false;
        if (allowedTypes && !allowedTypes.has(inv.invoice_type)) return false;
        const day = localDay(inv.created_at);
        if (fromParam && day < fromParam) return false;
        if (toParam && day > toParam) return false;
        if (from && day < from) return false;
        if (to && day > to) return false;
        if (unpaidOnly && remainingWithLinked(inv) <= 0.004) return false;
        if (excessOnly && !inv.return_flag?.items?.length) return false;
        const supplierSide = inv.invoice_type === "purchase" || inv.invoice_type === "purchase_return";
        if (partySide === "customers" && supplierSide) return false;
        if (partySide === "suppliers" && !supplierSide) return false;
        if (partyFilter && partyKeyOf(inv) !== partyFilter) return false;
        // «نقدي/آجل» هو المدفوع مش نوع المستند: المشتريات نوعها `purchase` والفرق في المدفوع،
        // فالفلتر كان بيخفي كل مشترى نقدي (مني، ١٨ ديسمبر ٢٠٢٦). للبيع النوع هو الصح، وللشراء
        // المتبقي هو اللي بيقول.
        const purchaseRow = supplierSide;
        const cashRow = purchaseRow ? remainingWithLinked(inv) <= 0.004 : inv.invoice_type === "cash_sale";
        if (payKind === "cash" && !cashRow) return false;
        if (payKind === "credit" && cashRow) return false;
        return invoiceMatchesSearch(searchText, inv, needle);
    },
    [searchText, filter, from, to, unpaidOnly, excessOnly, partySide, partyFilter, payKind, allowedTypes, fromParam, toParam, needle, canSeePurchases],
  );
  const filtered = useMemo(() => filterByBranch(invoices, shownView).filter(matches), [invoices, shownView, matches]);

  // An edit still on the device is a document the books do not have yet: the row says so. The queue
  // is on the device (localStorage), so reading it costs nothing and never holds the list.
  const pendingEdits = useMemo(() => queuedEditIds(queue), [queue]);

  // The order he picked. Newest first is how the list arrives, so it needs no sort.
  const sorted = useMemo(() => {
    const rows = [...filtered];
    if (sort === "oldest") rows.sort(compareOldest);
    // Same amount: the newer invoice first, so the order does not depend on how the rows arrived.
    else if (sort === "amountDesc") rows.sort((a, b) => Number(b.total) - Number(a.total) || compareNewest(a, b));
    else if (sort === "amountAsc") rows.sort((a, b) => Number(a.total) - Number(b.total) || compareNewest(a, b));
    else rows.sort(compareNewest);
    return rows;
  }, [filtered, sort]);
  /**
   * **الرقم اللي بيتكرر في العرض بيتقال مع نوعه** (٢٥ ديسمبر ٢٠٢٦، المراجع: ٣ فواتير برقم 00001 في
   * «الكل»). الترقيم في التخزين فريد لأنه بيحمل بادئة النوع (CS-00001 · CR-00001 · PU-00001)،
   * بس الشاشة بتعرض الأرقام لوحدها (`invoiceNo` بتشيل البادئة) — فثلاث فواتير مختلفة بتبان رقم واحد
   * مكرر. اللي بيتكرر في القايمة المعروضة بيتكتب بنوعه قدامه، والباقي بيفضل رقم زي ما هو.
   */
  const repeatedNumbers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const inv of sorted) {
      const n = invoiceNo(inv.number);
      if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, c]) => c > 1).map(([n]) => n));
  }, [sorted]);
  // The line under the list used to add every row as it stands: a sale, its return and a purchase all
  // went in positive, so a day with a 1,000 return read higher than a day without it. Sales are net
  // of their returns, purchases are their own line, and the two are never added together.
  const sums = useMemo(() => {
    let sales = 0;
    let returns = 0;
    let purchases = 0;
    let purchaseReturns = 0;
    for (const inv of sorted) {
      const total = Number(inv.total) || 0;
      if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") sales += total;
      else if (inv.invoice_type === "sale_return") returns += total;
      else if (inv.invoice_type === "purchase") purchases += total;
      else if (inv.invoice_type === "purchase_return") purchaseReturns += total;
    }
    return { netSales: round2(sales - returns), purchases: round2(purchases - purchaseReturns) };
  }, [sorted]);

  /**
   * **فجوة في ترقيم الفواتير تتقال مرة واحدة** (٢٥ ديسمبر ٢٠٢٦، vc286 — قرار مينا).
   *
   * الأرقام مابتتكررش بعد الحذف (ده اللي بيحمي من التضارب بعد أي استرجاع)، فالقايمة ممكن تقفز من
   * 00015 لـ00023 بعد ما فواتير تجارب تتمسح. من غير شرح، المستخدم يفتكر إن فيه فواتير ضايعة.
   */
  const numberGap = useMemo(() => {
    const nums = sorted.map((inv) => Number(inv.number)).filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length < 2) return 0;
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    return Math.max(0, hi - lo + 1 - new Set(nums).size);
  }, [sorted]);

  const listKey = `${s}|${filter}|${from}|${to}|${unpaidOnly ? 1 : 0}|${partySide}|${partyFilter}|${payKind}|${typesParam ?? ""}|${sort}`;  // أول ٥٠ صف بس في أول رسم، والباقي بزرار «عرض المزيد» — رسم ١٠٠ صف مرة واحدة كان بياخد
  // جزء من الوقت اللي الشاشة بتفتح فيه (Mena، 16 ديسمبر).
  const shown = expanded.key === listKey ? expanded.n : 50;
  /**
   * **فلتر شغّال مش نفس الكتاب الفاضي** (٢٥ ديسمبر ٢٠٢٦، المراجع: فلتر تاريخ بيرجع صفر كان بيقول
   * «مفيش فواتير لسه — أول فاتورة بتتكتب من زرار +»). النص ده بيوعد المستخدم إن دفتره فاضي وهو مش
   * فاضي، والصح إن الشاشة تقول «مفيش فواتير في المدى ده» وتدّي طريق يرجع منه للكل.
   */
  const anyFilter =
    filter !== "all" || Boolean(from || to || fromParam || toParam || typesParam) || unpaidOnly || excessOnly || partySide !== "all" || payKind !== "all" || partyFilter !== "";
  const clearFilters = () => {
    setFilter("all");
    setFrom("");
    setTo("");
    setUnpaidOnly(false);
    setPartySide("all");
    setPartyFilter("");
    setPayKind("all");
    setSearchInput("");
    setSearch("");
    // فلتر جاي في الرابط (من كارت في الرئيسية أو من شاشة تانية) بيتشال بالتنقل.
    if (fromParam || toParam || typesParam) void navigate({ to: "/invoices", search: {} });
  };

  /**
   * **التصدير بيلف على صفحات، مش على القايمة الكاملة** (٣٠ ديسمبر ٢٠٢٦، قياس الذاكرة: الأساس على
   * الشاشة ٦٣ ميجا وكان محجوز عشان البحث والتصدير). الملف بيتكتب من صفحات ٥٠٠ صف من قاعدة الجهاز
   * بنفس ترتيب الشاشة (`pageInvoices`)، والفلتر هو `matches` نفسه — نفس الصفوف، والذاكرة بحجم صفحة.
   *
   * المستندات اللي لسه في الطابور (مش في القاعدة) بتتضاف في الآخر بنفس الفلتر، وبتتكرّر بالمعرّف —
   * عشان التصدير ما ينقصش مستند.
   */
  const csvRow = (inv: Invoice) => [
    invoiceNo(inv.number),
    INVOICE_TYPE_LABELS[inv.invoice_type],
    inv.party_name ?? "",
    formatDateTime(inv.created_at),
    Number(inv.subtotal),
    Number(inv.discount),
    Number(inv.extra_total) || 0,
    Number(inv.total),
    exportPaid(inv, remainingWithLinked(inv)),
    remainingWithLinked(inv),
    inv.notes ?? "",
  ];
  const exportCsv = async () => {
    const head = [
      t("الرقم"), t("النوع"), t("الاسم"), t("التاريخ"), t("الإجمالي"), t("الخصم"),
      t("مصاريف إضافية"), t("الصافي"), t("المدفوع"), t("المتبقي"), t("ملاحظات"),
    ];
    const rows: Array<Array<string | number>> = [head];
    const seen = new Set<string>();
    const uid = storedUserId() ?? "";
    let paged = false;
    /**
     * **الصفحات بتيجي بترتيب القاعدة (الأحدث)** — والترتيب الافتراضي هو الأحدث، فالتصدير بيطابق
     * الشاشة بالحرف. لو المستخدم اختار «الأقدم» أو ترتيب بالمبلغ، الترتيب مش في القاعدة، فبنرجع
     * للقايمة اللي على الشاشة (نفس الملف، ترتيب مختلف) — أوضح من ملف بترتيب تاني من غير ما يقول.
     */
    if (uid && sort === "newest") {
      const total = await invoiceCountFromDb(uid).catch(() => null);
      if (total !== null && total > 0) {
        paged = true;
        for (let offset = 0; offset < total; offset += 500) {
          const page = await invoicePageFromDb(uid, offset, 500).catch(() => null);
          if (!page || page.length === 0) break;
          for (const inv of page) {
            if (!inv?.id || seen.has(inv.id) || !matches(inv)) continue;
            seen.add(inv.id);
            rows.push(csvRow(inv));
          }
        }
      }
    }
    // الاحتياطي (القاعدة لسه ما اتبنتش): نفس القايمة اللي على الشاشة.
    if (!paged) for (const inv of sorted) rows.push(csvRow(inv));
    for (const inv of pendingInvoices) {
      if (!inv?.id || seen.has(inv.id) || !matches(inv)) continue;
      seen.add(inv.id);
      rows.push(csvRow(inv));
    }
    downloadXlsx(`${t("الفواتير")}-${localDay(new Date())}.xlsx`, rows);
  };

  return (
    <div>
      <PageHeader
        title={t("الفواتير")}
        stackActions
        actions={
          <div className="flex w-full items-center gap-1.5">
            <Button size="icon" variant="outline" className="shrink-0 rounded-xl" aria-label={t("استعلام سعر الشراء")} onClick={() => setPriceOpen(true)}>
              <SearchCheck className="size-5" />
            </Button>
            <ExportButton onExport={() => void exportCsv()} disabled={sorted.length === 0}>
              <FileSpreadsheet className="size-5" />
            </ExportButton>
            {/* زرار حقيقي بينادي التنقل، مش لينك جوه زرار. */}
            <Button
              size="icon"
              className="shrink-0 rounded-xl"
              aria-label={t("فاتورة بيع جديدة")}
              onClick={() => void navigate({ to: "/new-invoice", search: { type: "sale" } as never })}
            >
              <Plus className="size-5" />
            </Button>
          </div>
        }
      />
      {/* فواتير اتحفظت على السيرفر بس نسختها ما اتكتبتش على الجهاز. */}
      <MissingDeviceCopyNotice />
      {/* **مش في الوضع المحلي** (٢٩ ديسمبر ٢٠٢٦): كل مستند على الجهاز، فالسطر ده ما يظهرش أصلًا. */}
      <IncompleteDocsNote show={docsIncomplete && !isLocalOnly()} />
      <SearchBox value={searchInput} onChange={setSearchInput} placeholder={t("بحث بالاسم أو التاريخ أو رقم الفاتورة أو المبلغ")} />
      <div className="mt-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Button key={f.key} size="chip" variant={filter === f.key ? "chipActive" : "chip"} onClick={() => setFilter(f.key)}>
            {t(f.label)}
          </Button>
        ))}
        <Button size="chip" variant={showFilters || from || to || unpaidOnly || excessOnly || partySide !== "all" || payKind !== "all" || partyFilter ? "chipActive" : "chip"} onClick={() => setShowFilters((v) => !v)}>
          <SlidersHorizontal className="size-3.5" /> {t("فلاتر")}
        </Button>
      </div>
      <BranchChoiceChips view={branchView} value={branchChoice} onChange={setBranchChoice} />
      <BranchNote view={shownView} />
      <div className="mt-2">
        <p className="mb-1 text-xs text-muted-foreground">
          {t("الترتيب")}: <b className="text-primary">{t(SORTS.find(([k]) => k === sort)?.[1] ?? "الأحدث")}</b>
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {SORTS.map(([k, l]) => (
            <Button key={k} size="chip" variant={sort === k ? "chipActive" : "chip"} className="w-full" onClick={() => setSort(k)}>
              {t(l)}
            </Button>
          ))}
        </div>
      </div>
      {(typesParam || fromParam || toParam) && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary-soft p-2.5 text-xs font-semibold text-primary-deep">
          <span>{t("فلتر: {what} — {n}", { what: filterWhat(), n: arabicCount(sorted.length, "فاتورة", "فاتورتين", "فواتير") })}</span>
          <Link to="/invoices" search={{}} className="shrink-0 underline">{t("مسح الفلتر")}</Link>
        </div>
      )}
      {/* An empty list that was never downloaded says so once, below, instead of counting zero. */}
      {!notLoaded && firstPage !== undefined && (
        <p className="mt-2 text-xs text-muted-foreground">
          {allInvoices === undefined && onlineNow ? (
            // The newest page is on screen and the history is still coming (P57). Adding up what is
            // here and calling it «صافي البيع» is a figure of the phone, not of the book — and the
            // download may be hung, so it also has to offer a way to try again.
            <>
              {t("لسه بتنزّل باقي القايمة — {n} على الموبايل لحد دلوقتي.", { n: arabicCount(sorted.length, "فاتورة", "فاتورتين", "فواتير") })}{" "}
              <button type="button" className="underline" onClick={() => void fullHistory.refetch()}>
                {t("جرّب تاني")}
              </button>
            </>
          ) : (
            <>
              {/* **العدّاد بيقول «مستندات»** (٢٣ ديسمبر ٢٠٢٦): «3 فاتورة» وفيهم مرتجع، والمرتجع مش
                  فاتورة. والعدد بيلبس الصيغة الصح: مستند / مستندين / مستندات. */}
              {t("{n} — صافي البيع {v}", {
                n: arabicCount(sorted.length, "مستند", "مستندين", "مستندات"),
                v: moneyWithCurrency(sums.netSales, settings),
              })}
              {sums.purchases !== 0 && <> — {t("المشتريات {v}", { v: moneyWithCurrency(sums.purchases, settings) })}</>}
            </>
          )}
        </p>
      )}
      {showFilters && (
        <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-3 shadow-card">
          <label className="space-y-1 text-xs text-muted-foreground">
            {t("من تاريخ")}
            <DateField value={from} onChange={setFrom} aria-label={t("من تاريخ")} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            {t("إلى تاريخ")}
            <DateField value={to} onChange={setTo} aria-label={t("إلى تاريخ")} />
          </label>
          <Button size="chip" variant={unpaidOnly ? "chipActive" : "chip"} className="col-span-2" onClick={() => setUnpaidOnly((v) => !v)}>
            {t("غير المسددة بالكامل فقط")}
          </Button>
          <Button size="chip" variant={excessOnly ? "chipActive" : "chip"} className="col-span-2" onClick={() => setExcessOnly((v) => !v)}>
            {t("مرتجعات بزيادة عن المباع")}
          </Button>
          <div className="col-span-2">
            <p className="mb-1 text-xs text-muted-foreground">{t("نوع الطرف")}</p>
            <div className="flex flex-wrap gap-1.5">
              {([["all", "الكل"], ["customers", "عملاء"], ["suppliers", "موردين"]] as const).map(([k, l]) => (
                <Button key={k} size="chip" variant={partySide === k ? "chipActive" : "chip"} onClick={() => setPartySide(k)}>
                  {t(l)}
                </Button>
              ))}
            </div>
          </div>
          <div className="col-span-2">
            <p className="mb-1 text-xs text-muted-foreground">{t("عميل / مورد")}</p>
            <select
              className="h-11 w-full px-3 text-sm"
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
              aria-label={t("عميل / مورد")}
            >
              <option value="">{t("الكل")}</option>
              {partyOptions.map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <p className="mb-1 text-xs text-muted-foreground">{t("طريقة الدفع")}</p>
            <div className="flex flex-wrap gap-1.5">
              {([["all", "الكل"], ["cash", "نقدي"], ["credit", "آجل"]] as const).map(([k, l]) => (
                <Button key={k} size="chip" variant={payKind === k ? "chipActive" : "chip"} onClick={() => setPayKind(k)}>
                  {t(l)}
                </Button>
              ))}
            </div>
          </div>
          {(from || to || unpaidOnly || excessOnly || partySide !== "all" || payKind !== "all" || partyFilter) && (
            <Button variant="outline" size="sm" className="col-span-2" onClick={() => { setFrom(""); setTo(""); setUnpaidOnly(false); setPartySide("all"); setPayKind("all"); setPartyFilter(""); }}>
              {t("مسح الفلاتر")}
            </Button>
          )}
        </div>
      )}
      <div className="mt-3 space-y-2">
        {/* **الوضع المحلي: مفيش «بانتظار الإرسال»** (٢٠ ديسمبر ٢٠٢٦، مينا: شارة «هتتبعت لوحدها» على
            مستندات في برنامج محلي بالكامل). الشركة ذات المستخدم الواحد مفيش فيها إرسال خالص، فكل
            مستند محفوظ نهائي — حتى الصفوف القديمة اللي في الطابور من قبل التحول وما اتعلمتش `local`.
            الحكم على الوضع مش على علامة الصف: في الوضع المحلي كل صف محفوظ. */}
        {sorted.slice(0, shown).map((inv) => ("pending" in inv && !isLocalOnly() && !localIds.has(inv.id) ? (
          <Link key={inv.id} to="/invoice/$id" params={{ id: inv.id }} className="flex items-center gap-3 rounded-xl border border-dashed border-amber-500 bg-amber-50 p-3.5 dark:bg-amber-950/30">
            <div className="min-w-0 flex-1">
              <span className="inline-block rounded-md bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">{t("بانتظار الإرسال")}</span>{" "}
              <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold text-tile-foreground ${TYPE_BADGE[inv.invoice_type]}`}>{INVOICE_TYPE_LABELS[inv.invoice_type]}</span>{" "}
              {inv.return_flag?.items?.length ? (
                <span className="inline-block rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive-deep">{t("مرتجع بزيادة")}</span>
              ) : null}{" "}
              <BranchBadge id={inv.branch_id} branches={branchView.branches} multi={branchView.multi} />
              <p className="truncate text-xs text-muted-foreground">{inv.party_name || t("نقدي")} • {formatDate(inv.created_at)}</p>
              <p className="text-xs text-muted-foreground">
                {inv.number
                  ? `${t("الرقم:")} ${invoiceNo(inv.number)} — ${t("هتتبعت لوحدها")}`
                  : t("ستُرسل وتأخذ رقمها تلقائيا عند عودة الإنترنت")}
              </p>
              {/* السطر الرمادي اللي فيه سبب الفشل كان جوه شرط lastError، فلو السيرفر رجّع نص خام
                  من غير ما يتطابق مع أي نمط عربي (lastError فاضي وlastErrorRaw موجود) السطر ما كانش يظهر
                  خالص — وده اللي مينا شافه على كارت الفاتورة. بقى الشرط على الاتنين مع بعض. */}
              {((inv as PendingInvoice).lastError || (inv as PendingInvoice).lastErrorRaw) && (
                <div className="mt-1">
                  <p className={`text-xs ${(inv as PendingInvoice).stuck ? "font-semibold text-destructive-deep" : "text-muted-foreground"}`}>
                    {(inv as PendingInvoice).stuck ? t("مش بتتبعت — محتاجة تدخل منك:") : t("آخر محاولة:")} {shownSendProblem((inv as PendingInvoice).lastError)}
                  </p>
                  {(inv as PendingInvoice).lastErrorRaw && (
                    <p dir="auto" className="mt-0.5 select-all break-all text-xs text-muted-foreground/80">{(inv as PendingInvoice).lastErrorRaw}</p>
                  )}
                  {/* «جرّب تاني» ظاهر دايمًا: المستند اللي فشل لازم يبقى قدام مينا زرار يحاول بيه فورًا
                      بدل ما يستنى الدورة الجاية — والمحاولة الجديدة بتسجّل نص الخطأ من السيرفر. */}
                  {true && (
                    <button
                      type="button"
                      className="mt-1 text-xs font-semibold text-primary underline"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const uid = storedUserId();
                        if (uid) retryQueued(uid, inv.id);
                      }}
                    >
                      {t("جرّب تاني")}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={`text-lg font-bold ${moneyTone(Number(inv.total), Number(inv.total) < 0 ? "text-destructive-deep" : "text-primary")}`}><Money value={inv.total} settings={settings} /></span>
              <button type="button" className="text-xs text-destructive-deep underline" onClick={async (e) => { e.preventDefault(); e.stopPropagation(); if (await askConfirm({ message: t("هتتشال المسودة من جهازك — الفاتورة دي ما اتبعتتش ولا ليها رقم."), confirmLabel: t("امسح المسودة"), cancelLabel: t("رجوع"), danger: true })) void discardPending(inv.id); }}>{t("حذف")}</button>
            </div>
          </Link>
        ) : (
          <Link key={inv.id} to="/invoice/$id" params={{ id: inv.id }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold text-tile-foreground ${TYPE_BADGE[inv.invoice_type]}`}>
                {INVOICE_TYPE_LABELS[inv.invoice_type]}
              </span>{" "}
              <BranchBadge id={inv.branch_id} branches={branchView.branches} multi={branchView.multi} />
              {!isLocalOnly() && pendingEdits.has(inv.id) && (
                <>
                  {" "}
                  <span className="inline-block rounded-md bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">
                    {t("لسه ما اتبعتتش")}
                  </span>
                </>
              )}
              <p className="mt-1 text-sm font-bold">
                {repeatedNumbers.has(invoiceNo(inv.number))
                  ? `${t(INVOICE_TYPE_LABELS[inv.invoice_type])} ${invoiceNo(inv.number)}`
                  : invoiceNo(inv.number)}
              </p>
              <p className="truncate text-xs text-muted-foreground">{inv.party_name || t("نقدي")} • {formatDate(inv.created_at)}</p>
            </div>
            <span className={`text-lg font-bold ${moneyTone(Number(inv.total), Number(inv.total) < 0 ? "text-destructive-deep" : "text-primary")}`}><Money value={inv.total} settings={settings} /></span>
          </Link>
        )))}
        {sorted.length === 0 && (s ? (
          /**
           * **بحث مش لاقي حاجة ما يعلّقش الشاشة** (٢٣ ديسمبر ٢٠٢٦): لو الصفحة الأولى لسه ما وصلتش
           * والشاشة كانت بتفضل على «بيجيب الفواتير...» للأبد حتى مع بحث مكتوب. البحث ليه نتيجة
           * معروفة (صفر) فبتتقال، ومعاها زرار يمسحه.
           */
          <div className="py-8 text-center">
            <p className="text-sm text-muted-foreground">{t("مفيش نتايج للبحث ده")}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => {
                setSearchInput("");
                setSearch("");
              }}
            >
              {t("مسح البحث")}
            </Button>
          </div>
        ) : notLoaded && !isLocalOnly() ? (
          // **الجهاز هو المصدر**: «لسه ما نزلتش» مش حالة موجودة في وضع محلي، وكانت بتسيب الشاشة
          // بيضا خالص (٢٨٤). في الوضع المحلي الشاشة بتكمل للحالة الفاضية اللي ليها نص وزرار.
          <NotLoadedState what={t("الفواتير")} queryKey={["invoices_page"]} />
        ) : firstPage === undefined && firstPageRead.isError ? (
          // **قراءة فشلت = رسالة، مش لودر أبدي** (٢٧ ديسمبر ٢٠٢٦): الشاشة كانت بتفضل على
          // «بيجيب الفواتير...» للأبد لما القراءة تفشل، والمستخدم مش عارف يعمل إيه.
          <div className="py-8 text-center">
            <p className="text-sm font-semibold">{t("مش قادر أقرا الفواتير من الجهاز")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void firstPageRead.refetch()}>
              {t("جرّب تاني")}
            </Button>
          </div>
        ) : firstPage === undefined ? (
          // Still reading the copy on the device: "no invoices" here would be a guess, and a wrong one.
          <p className="py-8 text-center text-sm text-muted-foreground">{t("بيجيب الفواتير...")}</p>
        ) : anyFilter ? (
          <div className="py-8 text-center">
            <p className="text-sm font-semibold text-muted-foreground">{t("مفيش فواتير في المدى ده")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("الفلتر اللي مختاره مش لاقي حاجة — جرّب مدى أوسع أو امسحه.")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={clearFilters}>
              {t("مسح الفلاتر")}
            </Button>
          </div>
        ) : (
          <EmptyState
            hint={t("أول فاتورة بتتكتب من زرار + فوق، وبتتحسب في الحساب والمخزون فورًا.")}
            action={
              <Link to="/new-invoice" search={{ type: "sale" }} className="rounded-xl bg-primary-fill px-4 py-2 text-sm font-bold text-primary-foreground shadow-card">
                {t("فاتورة جديدة")}
              </Link>
            }
          >
            {t("مفيش فواتير لسه")}
          </EmptyState>
        ))}
        {sorted.length > shown && (
          <Button variant="outline" className="w-full" onClick={() => setExpanded({ key: listKey, n: shown + 200 })}>
            {t("عرض المزيد — باقي {n}", { n: arabicCount(sorted.length - shown, "فاتورة", "فاتورتين", "فواتير") })}
          </Button>
        )}
        {numberGap > 0 && (
          <p className="px-1 pt-2 text-center text-xs leading-relaxed text-muted-foreground">
            {t("الأرقام بتكمل من آخر رقم اتستخدم — الفواتير المحذوفة مابتاخدش رقمها تاني.")}
          </p>
        )}
      </div>

      <Dialog open={priceOpen} onOpenChange={setPriceOpen}>
        <DialogContent className="max-h-[80vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("الاستعلام عن سعر شراء صنف (من فواتير الموردين)")}</DialogTitle></DialogHeader>
          <Input autoFocus value={priceQuery} onChange={(e) => setPriceQuery(e.target.value)} placeholder={t("اسم الصنف")} aria-label={t("اسم الصنف")} />
          <PurchasePriceResults query={priceQuery} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Past purchase prices for an item name, newest first, each linked to its invoice. */
function PurchasePriceResults({ query }: { query: string }) {
  const { data: settings } = useQuery(settingsQuery());
  const q = query.trim();
  const online = useOnlineNow();
  // The server filters: only the matching purchase lines come back, not the whole invoice history.
  const { data: rows = [], isFetching } = useQuery({ ...purchasePriceItemsQuery(q), enabled: q.length >= 2 });
  if (q.length < 2) return <p className="py-4 text-center text-sm text-muted-foreground">{t("اكتب اسم الصنف للبحث في فواتير الشراء")}</p>;
  // With no connection the answer comes from the device copy, so an empty list means "not in the
  // last 90 days on this phone", not "you never bought it". Saying the second when the first is true
  // is the kind of wrong that makes him stop trusting the search.
  if (rows.length === 0)
    return (
      <p className="py-4 text-center text-sm text-muted-foreground">
        {isFetching ? t("جارٍ البحث...") : !online ? t("مفيش فواتير شراء بالاسم ده في نسخة الجهاز (آخر 90 يوم)") : t("مفيش فواتير شراء بالاسم ده")}
      </p>
    );
  return (
    <div className="mt-2 space-y-1.5">
      {/*
        **السعر والتاريخ والمورد في صف واحد** (طلب مينا، ٣٠ ديسمبر ٢٠٢٦): كل نتيجة سطر واحد مقروء
        من الشمال لليمين: اسم الصنف، وجنبه السعر، وتحته في
        نفس السطر اسم المورد والتاريخ والكمية. الاسم الناقص بقى بيقول «مورد غير معروف» بدل «مورد»،
        والتاريخ الناقص «تاريخ غير معروف» بدل فراغ — السطر اللي فيه فراغ بيتقري كأنه مش موجود.
      */}
      {rows.slice(0, 50).map((r) => (
        <Link
          key={r.id}
          to="/invoice/$id"
          params={{ id: r.invoice_id }}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-lg border border-border bg-secondary/50 px-3 py-2"
        >
          <p className="truncate text-sm font-semibold">{r.product_name}</p>
          <span className="shrink-0 text-sm font-bold tabular-nums text-primary">
            <Money value={Number(r.price)} settings={settings} />
          </span>
          <p className="col-span-2 truncate text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{r.invoices?.party_name || t("مورد غير معروف")}</span>
            {" • "}
            {r.invoices?.created_at ? formatDate(r.invoices.created_at) : t("تاريخ غير معروف")}
            {" • "}
            {formatQty(Number(r.qty))} {r.unit}
          </p>
        </Link>
      ))}
    </div>
  );
}
