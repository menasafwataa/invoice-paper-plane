import { unitOf, unitSuffix } from "@/lib/units";
import { pendingOpeningsNow } from "@/lib/pending-opening";
import { createFileRoute, useBlocker, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, useDeferredValue } from "react";
import { applyPurchaseCosts, setsPurchaseCost } from "@/lib/purchase-cost";
import { renderTrace } from "@/lib/render-trace";
import { timed } from "@/lib/flow-trace";

/** علامة وقت الضغطة على «تعديل» — الشاشة الجاية بتقيس منها. */
export const EDIT_OPEN_MARK = "edit-open-at";
import { noteScreenCost } from "@/lib/screen-cost";
import { toast } from "sonner";
import {
  Calculator as CalculatorIcon,
  Copy,
  FileDown,
  FileInput,
  FilePlus2,
  Mic,
  Plus,
  Printer,
  ScanLine,
  Search,
  StickyNote,
  TrendingDown,
  Trash2,
  Wallet,
  Wrench,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { currentUserId } from "@/lib/session";
import { readWrites } from "@/lib/write-queue";
import { storedUserId } from "@/lib/auth-session";
import { stockApplyBegin, stockApplyDone, stockTrace } from "@/lib/stock-trace";
import { markQueuedStockApplied } from "@/lib/offline-queue";
import { markPrinted } from "@/lib/number-changes";
import {
  priceListPricesForQuery,
  priceListsQuery,
  searchInvoicesByNumber,
  savePaidParts,
  linkFreeLinesToProducts,
} from "@/lib/data";
import { linesForSave, subtotalForSave } from "@/lib/line-total-keep";
import { ensureNumbers, takeInvoiceNumber } from "@/lib/invoice-numbers";
import { reserveInvoiceNumbers } from "@/lib/data";
import { dropLocalQueued, enqueueInvoice, enqueueInvoiceUpdate, queueSizeChars, queuedUpdateFor, readQueue } from "@/lib/offline-queue";
import type { NewInvoice as NewInvoiceData } from "@/lib/data";
import { writeOrQueue } from "@/lib/write-queue";
import { duplicateNameKeys, nameKey, uniqueByName } from "@/lib/name-match";
import { isLocalOnly, mayPush } from "@/lib/local-only";
import { applyQueuedLocally } from "@/lib/local-queue-compact";
import { useReadAll } from "@/lib/read-all";
import { resolveEditTarget } from "@/lib/edit-target";
import { seedHeaderFromInvoice, seedItemsFromInvoice } from "@/lib/edit-seed";
import { priceOrNull, searchProducts, useDebouncedValue, useProductIndex } from "@/lib/product-search";
import { useSuggestSheetStyle } from "@/lib/suggest-sheet";
import { logBoundaryError } from "@/lib/boundary-log";
import { adoptSavedInvoice, applyInvoiceStockEdit, applyInvoiceStockToDevice, applyInvoiceStockToDeviceAsync, applyPurchaseCostToDevice, ensureInvoiceDocument, clearMissingDeviceCopy, noteMissingDeviceCopy, refreshBalancesNow, rememberInvoice, rememberLocalInvoice } from "@/lib/invoice-cache";
import {
  clearInvoiceDraft,
  newInvoiceDraftKey,
  readInvoiceDraft,
  draftTypeMatches,
  readNewInvoiceDraft,
  writeInvoiceDraft,
  type InvoiceDraft,
  shouldWriteDraft,
} from "@/lib/invoice-draft";
import {
  allStoredPurchasePrices,
  lastSupplierPurchasePrices,
  newestPurchaseLine,
  readStoredPurchasePrice,
  writeStoredPurchasePrice,
} from "@/lib/purchase-price";
import {
  fetchPurchaseLines,
  invoiceQuery,
  invoicesQuery,
  markOrderInvoiced,
  markOrderInvoicedOnDevice,
  markQuotationInvoiced,
  ordersQuery,
  returnInvoicesQuery,
  lineTotal,
  partiesQuery,
  partyItemsQuery,
  paymentsQuery,
  chequesQuery,
  productsQuery,
  promotionsQuery,
  notifyLargeInvoiceOnce,
  pushNotification,
  partyInvoicesQuery,
  partyPaymentsQuery,
  quotationsQuery,
  KindSwitchError,
  saveInvoiceOnce,
  settingsQuery,
  stockQuery,
  teamQuery,
  updateInvoice,
  StaleEditError,
  warehousesQuery,
} from "@/lib/data";
import { copyAsOf } from "@/lib/paper-balance";
import { discountKindOf, discountValueOf, shownPercent } from "@/lib/invoice-discount";
import { recordTotalMismatch } from "@/lib/invoice-total-check";
import { openingForPaper, paperAccountFor, paperPaymentsFor } from "@/lib/paper-account";
import { blockForSave } from "@/lib/invoice-balance-block";
import { chainAdjusted, chainChangesFor, effectOf, writeChainAtomically } from "@/lib/balance-chain";
import { adjustStoredBalance, rememberStoredBalance } from "@/lib/stored-balance";
import { readPendingOpenings } from "@/lib/pending-opening";
import type { Cheque, Payment } from "@/lib/types";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { matchParties, nearPartyMatches, partyIndex, normalizeArabicName } from "@/lib/party-search";
import { isNotLoaded, lastUserId, readOfflineEntry, writeOfflineEntry, writeOfflineEntryVerified } from "@/lib/offline-cache";
import { isDefiniteRejection, withSaveDeadline } from "@/lib/save-errors";
import { LOCAL_WRITE_MS, markSaveInFlight, settleLocalWrite, settleSave, withDeadlineValue } from "@/lib/save-deadline";
import { isNetworkFailure, userFacingError } from "@/lib/offline-errors";
import { recordVisitForInvoice } from "@/lib/visits";
import {
  displayedBalance,
  type InvoiceBalance,
  lastPartyNetPrices,
  lastPartyPrices,
  linkedPaidToInvoice,
  liveLineCost,
  piecesTotal,
  priceVsCost,
  addStockDeltas,
  stockDeltaBetween,
  remainingOf,
  statementRows,
  paidOnInvoice,
} from "@/lib/accounting";
import { allocatePaidToInvoices } from "@/lib/paid-allocation";
import { balanceSide, sideAmount, invoiceHtml, invoicePagesHtml, invoiceText, shareOrDownloadFile, sharePdf } from "@/lib/share";
import { normalizePaidParts, paidBoxBlank, paidFromInput, paidPartsGap, partsAfterPaidChange, partsTotal, type DraftPart } from "@/lib/paid-parts";
import {
  balanceAfterEdit,
  balanceStaysPut,
  collectibleOnEdit,
  formIsDirty,
  kindSwitchBlocked,
  paidAmountOnSave,
  storedKindOf,
  type PayKind,
  cashWithoutPartyRefusal,
  editSaveGate,
  rebuildLinesSummary,
  rebuildStockEffect,
  returnsOfInvoice,
} from "@/lib/invoice-edit-save";
import { mergeAddedLine } from "@/lib/invoice-lines";
import { createSaveGate } from "@/lib/save-gate";
import { applyPendingItemWrites, applyPriceWrite, applyQtyWrite } from "@/lib/item-writes";
import { saveActionFor } from "@/lib/invoice-save-button";
import { seedDecision, seedReturnLines } from "@/lib/return-lines";
import { REQUIRE_RETURN_PRICE, firstLineMissingPrice } from "@/lib/return-price-required";
import { refundPlan, cashRefundBlockReason } from "@/lib/return-refund";
import { repriceUntouchedLines } from "@/lib/invoice-reprice";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  invoiceNo,
  parseNumber,
  round2, currencyOf, formatQty, moneyWithCurrency } from "@/lib/format";
import { Money } from "@/components/app/Money";
// الضريبة اتشالت (قرار مينا، ١٩ ديسمبر ٢٠٢٦): الشاشة بتحتاج `isTaxLine` بس — عشان تعرف سطر
// الضريبة في **فاتورة قديمة** وتسيبه بمبلغه. مفيش نسبة محفوظة ولا مبلغ بيتحسب.
import { isTaxLine, returnTaxShare } from "@/lib/tax";
import { fixedTaxFor, reconcileTaxLine } from "@/lib/invoice-tax-line";
import { perfLog } from "@/lib/perf-log";
import { isCashierInvoice, resolveSaveParty, syncPartyFromSource } from "@/lib/invoice-party";
import {
  EXTRA_CHARGE_PRESETS,
  INVOICE_TYPE_LABELS,
  EMPTY_SETTINGS,
  formatStockQty,
  hasUnit2,
  invoiceExtras,
  isStopped,
  unitFactorFor,
  type ExtraCharge,
  type Invoice,
  type InvoiceItem,
  type InvoiceType,
  type Party,
  type Product,
} from "@/lib/types";
import { applyPromotions, nextPromo } from "@/lib/promotions";
import { DateField } from "@/components/app/DateField";
import { useAllowed, useDenied } from "@/components/app/NotAllowed";
import { PageHeader } from "@/components/app/PageHeader";
import { VoiceOrderDialog } from "@/components/app/VoiceOrderDialog";
import type { VoiceOrder } from "@/lib/voice-order";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { ImportInvoiceList } from "@/components/app/ImportInvoiceList";
import { useNotLoaded, useServedSavedAt } from "@/lib/offline-status";
import { interstitialAtBreak } from "@/lib/ads";
import { NumberField } from "@/components/app/NumberField";
import { printDocPages } from "@/lib/print-doc";
import { Calculator } from "@/components/app/Calculator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BarcodeScanner } from "@/components/app/BarcodeScanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import {
  applyQueuedPartyWrites,
  usePendingQueue,
  pendingAsInvoices,
  usePartyBalanceMapIfReady,
  usePendingPayments,
  usePendingWrites,
  useProductsWithPending,
  useStockFiguresPending,
  useWarehousesWithPending,
  pendingAsOrders,
  pendingAsQuotations,
  markQueuedOrderInvoiced,
  markQueuedQuotationInvoiced,
  usePriceListsWithPending,
} from "@/lib/pending";
import { openingPrice } from "@/lib/pricing";
import { t } from "@/lib/i18n";
import { productByName } from "@/lib/product-by-name";
import { askConfirm } from "@/components/app/ask-confirm";
import { withServerBranch } from "@/lib/branch-pin";
import { useBranchView, useBranchStock } from "@/lib/branch-view";
import { stockText } from "@/components/app/BranchScope";
import { activeBranchId, activeCompanyId } from "@/lib/scope";
import { cairoDay, cairoSameTimeOn } from "@/lib/cairo-time";
import { INVOICE_METHODS } from "@/lib/pay-methods";
import { itemNote, partyNote } from "@/lib/new-invoice-notes";
import { unitSwitchLine, unitSwitchPrice, unitSwitchQty } from "@/lib/unit-switch";
import { useSelectAllOnFocus } from "@/lib/select-on-focus";
import { LOCAL_ORDER_UID, markOrderDoneOnDevice, orderTrace } from "@/lib/order-done";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";

/** One tool in the row under the totals: an icon and its word, the same width as its neighbours. */


function ToolButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center justify-center gap-1 rounded-lg py-1.5 text-muted-foreground active:bg-muted"
    >
      <span className="grid size-6 place-items-center">{children}</span>
      <span className="text-xs font-semibold leading-none">{label}</span>
    </button>
  );
}

type Kind = "sale" | "purchase" | "sale_return" | "purchase_return" | "quote";
const KINDS: Kind[] = ["sale", "purchase", "sale_return", "purchase_return", "quote"];

export const Route = createFileRoute("/_authenticated/new-invoice")({
  validateSearch: (
    s: Record<string, unknown>,
  ): {
    type: Kind;
    edit?: string | undefined;
    return_of?: string | undefined;
    copy?: string | undefined;
    quote?: string | undefined;
    pos?: string | undefined;
    order?: string | undefined;
  } => ({
    type: KINDS.includes(s["type"] as Kind) ? (s["type"] as Kind) : "sale",
    edit: typeof s["edit"] === "string" ? (s["edit"] as string) : undefined,
    return_of: typeof s["return_of"] === "string" ? (s["return_of"] as string) : undefined,
    copy: typeof s["copy"] === "string" ? (s["copy"] as string) : undefined,
    quote: typeof s["quote"] === "string" ? (s["quote"] as string) : undefined,
    pos: typeof s["pos"] === "string" ? (s["pos"] as string) : undefined,
    order: typeof s["order"] === "string" ? (s["order"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "فاتورة جديدة — المندوب" },
      {
        name: "description",
        content: "إنشاء فاتورة بيع أو شراء أو مرتجع مع البحث عن الأصناف ومسح الباركود.",
      },
      { property: "og:title", content: "فاتورة جديدة — المندوب" },
      { property: "og:description", content: "إنشاء فاتورة بيع أو شراء أو مرتجع." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({
    edit: search.edit,
    copy: search.copy,
    return_of: search.return_of,
  }),
  // الشاشة ترسم من الجهاز فورًا: كل قراءة هنا بتبدأ في الخلفية، والـloader ما بيستناش حاجة.
  // (قاعدة مينا: مفيش شاشة تستنى نت قبل أول رسم.)
  loader: ({ context: { queryClient: qc }, deps }) => {
    if (deps.edit || deps.copy || deps.return_of)
      void qc.ensureQueryData(invoiceQuery((deps.edit ?? deps.copy ?? deps.return_of)!)).catch(() => null);
    void qc.ensureQueryData(productsQuery()).catch(() => null);
    void qc.ensureQueryData(promotionsQuery()).catch(() => null);
    /**
     * **تاريخ الشركة كله مش بيتنزّل مع فتحة الفاتورة** (٢٠ ديسمبر ٢٠٢٦، مينا: ١٣٠٢ مللي لفتحة
     * `/new-invoice`، والبرنامج بيقفل وهو بيكتب). الـloader كان بيطلب قايمة الفواتير كلها
     * (١٠٧٣٢ صف) وقايمة السندات (٣٣٠٠) وعروض الأسعار مع كل فتحة — والشاشة مش بتقرا منهم غير
     * اللي في الكاش أصلًا (`getQueryData`)، والورق بيقرا حساب العميل من `partyInvoicesQuery` وقت
     * الطباعة. اللي اتشال: الفواتير وعروض الأسعار. اللي فضل: الأصناف والعروض والإعدادات والفريق
     * والمخازن والأطراف — كلهم صغيرين ومحتاجين قبل أول حرف.
     */
    void qc.ensureQueryData(settingsQuery()).catch(() => null);
    void qc.ensureQueryData(teamQuery()).catch(() => null);
    void qc.ensureQueryData(warehousesQuery()).catch(() => []);
    void qc.prefetchQuery(partiesQuery("customers"));
    void qc.prefetchQuery(partiesQuery("suppliers"));
  },
  component: NewInvoiceGate,
});

const METHODS = INVOICE_METHODS;
type Method = (typeof METHODS)[number]["key"];

/**
 * The methods he can actually record money with. «آجل» stays in METHODS only because the invoice
 * type is held in the same state; it is not a way money arrived and must never be offered as one —
 * offering it is what put «آجل: 1,600» under «المدفوع 1,600» on the same invoice.
 */
const METHOD_CHOICES = METHODS.filter((m) => m.key !== "credit");

/**
 * A copy or a return is one invoice, and the form is built from it the moment it is in hand: the
 * fields take their first value once and keep it. Waiting here for that one invoice means the screen
 * either draws filled or says it could not load it - never an empty draft wearing the old invoice's
 * number.
 */
function NewInvoiceGate() {
  const { copy, return_of, order, type: askedKind } = Route.useSearch();
  const id = copy ?? return_of;
  const { data, isError } = useQuery({ ...invoiceQuery(id ?? ""), enabled: !!id });
  /**
   * **المنع ما يتحوّلش لنوع تاني** (٢٥ ديسمبر ٢٠٢٦، P0): الشاشة كانت بتستقبل `?type=purchase`،
   * تلاقي الصلاحية مقفولة، **وتحوّل النوع لبيع وتكمّل**. النتيجة: فاتورة شراء بتتحفظ **بيع** —
   * المخزون ينقص بدل ما يزيد، والتكلفة ما تتسجلش، ورصيد المورد ما يتحركش، ورصيد عميل وهمي يزيد.
   * ومفيش رسالة. دلوقتي: أي فتح لنوع شراء (جديد · مرتجع · نسخة · **تعديل فاتورة شراء موجودة**)
   * بيتحجب بشاشة «مش مسموح» — والفاتورة الأصلية ما تتلمسش.
   */
  const purchaseGate = useDenied("purchase_invoices", "فواتير الشراء");
  const askedPurchase = askedKind === "purchase" || askedKind === "purchase_return";
  const editingPurchase = data?.invoice_type === "purchase" || data?.invoice_type === "purchase_return";
  if ((askedPurchase || editingPurchase) && purchaseGate) return purchaseGate;
  // An order is invoiced here: wait for it, so the draft starts with its customer and lines.
  const { data: orderRows, isError: orderFailed } = useQuery({
    ...ordersQuery(),
    enabled: !!order,
  });
  if (order && !orderRows) {
    if (!orderFailed) {
      return (
        <div className="p-4" role="status">
          <div className="rounded-xl border border-border bg-secondary/40 p-4 text-center text-sm text-muted-foreground">
            {t("جارٍ تحميل الطلبية…")}
          </div>
        </div>
      );
    }
    return (
      <div className="p-4">
        <NotLoadedState what={t("الطلبية اللي عايز تحوّلها")} queryKey={["orders"]} />
      </div>
    );
  }
  if (id && !data) {
    if (!isError) {
      return (
        <div className="p-4" role="status">
          <div className="rounded-xl border border-border bg-secondary/40 p-4 text-center text-sm text-muted-foreground">
            {t("جارٍ تحميل الفاتورة…")}
          </div>
        </div>
      );
    }
    return (
      <div className="p-4">
        <NotLoadedState what={t("الفاتورة اللي عايز تنسخها")} queryKey={["invoice", id]} />
      </div>
    );
  }
  // A suspension is not a failure: the items are still arriving. Without this the thrown promise
  // reached the route's error boundary, which drew «تعذر تحميل الصفحة» for a screen that was only
  // fetching — the screen that converts an order died on the tap because of it. The draft's other
  // lists no longer suspend, so this covers the items alone.
  return (
    <Suspense
      /* **صفر حالات انتظار** (٢٩ ديسمبر ٢٠٢٦): الفالباك كان بيطبع «بنجهّز الفاتورة…» على الشاشة كلها
         وقت ما البنود لسه بتيجي. بقى `null` — الشاشة بتترسم لما تجهز، ومفيش سطر انتظار. */
      fallback={null}
    >
      <InvoiceCrashGuard>
        <NewInvoice key={id ?? order ?? "new"} />
      </InvoiceCrashGuard>
    </Suspense>
  );
}

/**
 * **الشاشة ما تقعش وهي بتفتح فاتورة أو بعد ما تحفظها** (٢٨ ديسمبر ٢٠٢٦، مينا: «أول ما دوست تعديل
 * طلعت تعذر تحميل الصفحة» و«بعد الحفظ الشاشة بتقع»).
 *
 * حدود الخطأ في `__root.tsx` بتاخد الشاشة كلها. في مسار الفاتورة ده غلط: المستند بيتحفظ، وبعدها أي
 * استثناء في الرسم أو في إفكت بيطلّع صفحة «تعذر تحميل الصفحة» — يعني الشاشة تقول لمينا إن الحفظ فشل
 * وهو نجح، وهو يقعد يعيد المحاولة ويكتب الفاتورة تاني.
 *
 * الحارس ده بيمسك الخطأ جوه شاشة الفاتورة: بيسجّله في سجل الأخطاء اللي على الجهاز (الإعدادات →
 * سجل الأخطاء)، ويعرض رسالة + طريق للفواتير. **مش بيمسك خطأ الحفظ نفسه** — الحفظ عنده رسايله.
 */
class InvoiceCrashGuard extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: unknown) {
    logBoundaryError(error, "new-invoice");
    console.warn("[new-invoice-crash]", error);
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="p-4">
        <div className="rounded-xl border border-border bg-secondary/40 p-4 text-center">
          <p className="text-sm font-bold text-foreground">{t("حصل خطأ في شاشة الفاتورة")}</p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {t("الفاتورة اللي اتحفظت قبل كده موجودة في الفواتير. الخطأ اتسجل في الإعدادات ← سجل الأخطاء.")}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
              onClick={() => {
                window.location.href = "/invoices";
              }}
            >
              {t("الفواتير")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground"
              onClick={() => this.setState({ error: null })}
            >
              {t("جرّب تاني")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

function NewInvoice() {
  const { type: kind, edit, return_of, copy, quote, pos, order } = Route.useSearch();
  /** دوسة على خانة الكمية/السعر بتحدد القديم — قبل أي `return` مبكر (قاعدة الهوكس). */
  const selectOnFocus = useSelectAllOnFocus();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const products = useProductsWithPending();
  /** المخزون لسه بيتحمّل؟ الشاشة تقولها بالكلام بدل «متوفر: ٠» على كل صنف (عيب ٣٥٩). */
  const stockPending = useStockFiguresPending();
  // None of the draft's lists suspends. A phone that has not finished downloading them yet is a
  // phone that has to open the draft anyway: the customer name, the items and the paper are made
  // from what is here, and an empty promotion or quotation list costs a suggestion, not the screen.
  // Suspending on them is what turned a missing device copy into «تعذر تحميل الصفحة» on the tap
  // that converts an order.
  // الأطراف اللي لسه على الجهاز بتتضم للاختيار: عميل اتكتب من غير شبكة لازم يتعمل له فاتورة
  // في نفس اللحظة، وإلا الكتابة على الجهاز ملهاش لازمة.
  const pendingWrites = usePendingWrites();
  // The list itself, not only its rows: a name typed while the list is still coming is not a new
  // customer, and the screen has to know the difference before it says so.
  const customersQuery = useQuery(partiesQuery("customers"));
  const suppliersQuery = useQuery(partiesQuery("suppliers"));
  const serverCustomers = customersQuery.data ?? [];
  const serverSuppliers = suppliersQuery.data ?? [];
  const customers = useMemo(() => applyQueuedPartyWrites(serverCustomers, pendingWrites, "customers"), [serverCustomers, pendingWrites]);
  const suppliers = useMemo(() => applyQueuedPartyWrites(serverSuppliers, pendingWrites, "suppliers"), [serverSuppliers, pendingWrites]);
  // قياس خطوات الرسم: بيسجّل وقت كل خطوة لما الرسم يعدّي ٥٠٠ مللي (render-trace).
  const rt = renderTrace("new-invoice");
  rt.mark("parties");
  /**
   * **من الكاش بس — مش اشتراك** (٢٠ ديسمبر ٢٠٢٦): `useQuery(invoicesQuery())` هنا كان بيخلي شاشة
   * الإدخال تشترك في القايمة كلها، وعلى جهاز بلا نسخة كاملة بيبدأ تنزيل ~٢٠ ميجا في الذاكرة —
   * التجميد، وبعده أندرويد بيقتل الـWebView. الشاشة بتقرا اللي على الجهاز دلوقتي؛ اللي مش موجود
   * بيوصل مع تنزيل الخلفية العادي.
   */
  const invoices = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? [];
  // **فواتير الطابور جزء من حساب العميل من دلوقتي** (مراجعة مسار الفاتورة، ١٩ ديسمبر ٢٠٢٦).
  // ورقة الفاتورة من شاشة الإدخال كانت بتحسب «الحساب السابق» من قوايم السيرفر بس: عميل عليه ٥٠٠
  // على السيرفر و٣٠٠ في الطابور كانت الورقة تقول ٥٠٠، وشاشة الفاتورة تقول ٨٠٠ — نفس الفاتورة،
  // رقمين، حسب منين طبعتها. وأوفلاين ده وضع الشغل الأساسي مش حالة نادرة.
  /**
   * **شاشة الإدخال ما بتشتركش في قايمة الفواتير كلها** (٢٠ ديسمبر ٢٠٢٦).
   *
   * كانت بتستدعي `useInvoicesWithPending()` — واللي بيعمل `useSuspenseQuery(invoicesQuery())`. على جهاز
   * مالوش نسخة كاملة، الاشتراك ده بينادي `downloadInvoicesInBackground` (~٢٠ ميجا في الذاكرة +
   * `JSON.stringify` + كتابة) — وده بيجمّد الشاشة، وأندرويد بيقتل الـWebView لما الذاكرة تخلص، فالبرنامج
   * «بيقفل لوحده». الشاشة محتاجة فواتير عميل واحد بس، وبتقراها وقت الطباعة من كاش الجهاز.
   */
  const pendingQueueForDraft = usePendingQueue();
  const devicePayments = usePendingPayments();
  // A draft with no settings still has to print a paper: the empty set keeps the currency and the
  // global price mode, which is what a shop that never changed its settings would have anyway.
  const { data: storedSettings } = useQuery(settingsQuery());
  // السندات المربوطة بالفاتورة: «الباقي» عليها بيقلّ بما اتحصّل، و«دفع» بيتقرر من نفس الرقم.
  /**
   * **السندات من الكاش برضه** (٢٠ ديسمبر ٢٠٢٦): `usePaymentsWithPending()` كان `useSuspenseQuery(paymentsQuery())`
   * — على جهاز لسه ما نزّلش السندات، الشاشة كانت بتعلّق وتبدأ التنزيل قبل ما يكتب حرف. الشاشة محتاجة
   * سندات العميل المختار بس، وبتقراها من الكاش + سندات الجهاز.
   */
  const payments = qc.getQueryData<Payment[]>(paymentsQuery().queryKey) ?? [];
  const settings = storedSettings ?? EMPTY_SETTINGS;
  /**
   * **عرض السعر بيتقرا لما يتحوّل، مش مع كل فتحة** (٢٠ ديسمبر ٢٠٢٦): شاشة الإدخال بتفتح في ١.٣ ثانية
   * ومينا بيقفل فيها وهو بيكتب. القايمة دي مش محتاجة إلا لو الشاشة جاية تحوّل عرض سعر (`quote`).
   */
  const { data: serverQuotations = [] } = useQuery({ ...quotationsQuery(), enabled: !!quote });
  /**
   * **عرض السعر اللي لسه في الطابور بيتحوّل** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع): الحفظ بيكتب
   * `op: "quotation"` في `owrites-v1`، والقايمة كانت بتقرا الجدول بس — فالتحويل من عرض اتكتب على
   * الجهاز كان بيفتح فاتورة فاضية. اللي في الطابور بيتقدّم على اللي جاي من السيرفر.
   */
  const quotations = useMemo(() => {
    if (!quote) return serverQuotations;
    const queued = pendingAsQuotations(pendingWrites).filter((q) => q.id === quote);
    return queued.length ? [...queued, ...serverQuotations] : serverQuotations;
  }, [serverQuotations, pendingWrites, quote]);
  // Includes a warehouse made on the device that has not reached the server yet.
  const warehouses = useWarehousesWithPending();
  const { data: team } = useQuery(teamQuery());

  // ارتفاع شريط الحفظ السفلي، مقيس بالبكسل — الجدول بياخد مساحة تحته بنفس القيمة.
  const barRef = useRef<HTMLDivElement | null>(null);
  const [barHeight, setBarHeight] = useState(144);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => setBarHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isQuote = kind === "quote";
  /**
   * **نوع الشراء بيتقفل قبل ما الشاشة تتبني** (٢٥ ديسمبر ٢٠٢٦، مراجعة الصلاحيات): النوع جاي من
   * `search.type` في الـURL، ومكانش فيه أي فحص — فالمندوب يفتح `?type=purchase`، يكتب مورد بنفسه،
   * يملا الفاتورة كلها، وبعدين **الحفظ يترفض من القاعدة** (أو أوفلاين تدخل الطابور وتفضل مرفوضة
   * للأبد). القفل هنا: النوع يتحوّل لبيع، وسطر فوق الشاشة يقول السبب.
   */
  /**
   * **مفيش تحويل نوع** (٢٥ ديسمبر ٢٠٢٦، P0): كان `effectiveKind = purchaseDenied ? "sale" : kind` —
   * فطلب شراء بلا صلاحية كان بيتحفظ **بيع**. البوابة بقت في `NewInvoiceGate` (شاشة «مش مسموح»
   * وخلاص)، والنوع هنا هو اللي المستخدم طلبه بالحرف.
   */
  const effectiveKind = kind;
  const isSale = effectiveKind === "sale" || isQuote;
  const isPurchase = kind === "purchase" || kind === "purchase_return";
  // An edit, a copy or a return reads its own invoice with its lines - the loader already put it in
  // the cache, so the form starts filled even with no connection. Nothing here waits on the whole
  // history: that load never settled on his ten thousand invoices.
  const { data: editTarget } = useQuery({ ...invoiceQuery(edit ?? ""), enabled: !!edit });
  const { data: copyTarget } = useQuery({ ...invoiceQuery(copy ?? ""), enabled: !!copy });
  const { data: returnTarget } = useQuery({
    ...invoiceQuery(return_of ?? ""),
    enabled: !!return_of,
  });
  /**
   * **التعديل بيدوّر على الفاتورة في كل المصادر** (٢٠ ديسمبر ٢٠٢٦): نداء الفاتورة، الطابور، قايمة
   * الفواتير في الكاش، ونسخة الجهاز — أول واحد فيه الفاتورة هو اللي بيفتح. قبل كده كان بيعتمد على
   * نداء واحد، فأي فشل فيه كان بيقول «الفاتورة مش موجودة» والفاتورة موجودة في شاشة العرض.
   */
  const queuedForEdit = useMemo(() => pendingAsInvoices(pendingQueueForDraft), [pendingQueueForDraft]);
  const listForEdit = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? null;
  const resolvedEdit = useMemo(
    () => (edit ? resolveEditTarget({ id: edit, cached: editTarget, queued: queuedForEdit, list: listForEdit }) : null),
    [edit, editTarget, queuedForEdit, listForEdit],
  );
  // نسخة الجهاز للفاتورة نفسها: بتتقري مرة واحدة لو مفيش حاجة فوق.
  const [deviceEdit, setDeviceEdit] = useState<Invoice | null>(null);
  useEffect(() => {
    if (!edit || resolvedEdit) return undefined;
    let alive = true;
    void readOfflineEntry<Invoice>(`invoice:${edit}`)
      .then((row) => {
        if (alive && row) setDeviceEdit(row);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [edit, resolvedEdit]);
  const editing = edit ? (resolvedEdit ?? deviceEdit ?? null) : null;
  /**
   * **مسار التعديل ما يفتحش شاشة فاضية** (٢٠ ديسمبر ٢٠٢٦، مينا: داس تعديل على فاتورة محفوظة ففتحت
   * فاتورة جديدة فاضية — مفيش بنود ولا عميل ولا أرقام).
   *
   * السبب: الشاشة بتبني النموذج من `editing`، ولحد ما الفاتورة توصل (أو لو ما وصلتش أصلًا) النموذج
   * بيفضل فاضي زي «فاتورة جديدة». والحفظ عليه كان بيمسح بنود الفاتورة الأصلية.
   *
   * القاعدة: في مسار التعديل مفيش نموذج فاضي أبدًا. إما الفاتورة موجودة ببنودها، أو رسالة واضحة
   * وزرار رجوع.
   */
  const [editWaited, setEditWaited] = useState(false);
  useEffect(() => {
    if (!edit || editing) {
      setEditWaited(false);
      return undefined;
    }
    const timer = setTimeout(() => setEditWaited(true), 2000);
    return () => clearTimeout(timer);
  }, [edit, editing]);
  // الفاتورة اللي اتعدلت على جهاز تاني: بنعرض رسالة وزرار يفتح النسخة الجديدة بدل ما نقول «اتحفظت».
  const [staleId, setStaleId] = useState<string | null>(null);
  /**
   * **الفاتورة المحلية بتتفتح للمرتجع وللنسخ** (٢٠ ديسمبر ٢٠٢٦): الفاتورة اللي على الجهاز مش في
   * `invoiceQuery` (مالهاش صف على السيرفر)، فكان «عمل مرتجع» و«نسخ الفاتورة» بيفتحوا على «الفاتورة
   * مش موجودة» أو فاتورة فاضية. بنجمع نفس مصادر التعديل: النداء ← الطابور ← قايمة الكاش.
   */
  const resolveAny = (id: string | undefined, cached: Invoice | null | undefined) =>
    id ? resolveEditTarget({ id, cached, queued: queuedForEdit, list: listForEdit }) : null;
  const source = return_of ? (returnTarget ?? resolveAny(return_of, editTarget)) : null;
  // Duplicating an invoice: same party/items/discount as a brand-new draft; new number and date.
  const copying = copy ? (copyTarget ?? resolveAny(copy, editTarget)) : null;
  // What is left to return needs the returns already made against this invoice - and only those.
  const { data: returnsOfSource = [], isError: returnsFailed } = useQuery({
    ...returnInvoicesQuery(return_of ?? ""),
    enabled: !!return_of,
  });
  // المرتجعات اللي لسه على الجهاز (الطابور) بتتحسب زي المحفوظة: من غيرها «الباقي للإرجاع» بيطلع
  // أكبر من الحقيقة، فيقدر يرجّع كمية اترجعت خلاص (٢٠ ديسمبر ٢٠٢٦).
  const queuedReturnsOfSource = useMemo(
    () => (return_of ? queuedForEdit.filter((i) => (i as { ref_invoice_id?: string | null }).ref_invoice_id === return_of) : []),
    [return_of, queuedForEdit],
  );
  const lineInvoices = useMemo(
    () => (source ? [source, ...returnsOfSource, ...queuedReturnsOfSource] : invoices),
    [source, returnsOfSource, queuedReturnsOfSource, invoices],
  );
  rt.mark("invoices+lines");
  // Converting a quotation: same party/items/discount/extras as a brand-new invoice draft.
  const quoting = quote ? (quotations.find((q) => q.id === quote) ?? null) : null;
  // An order being invoiced: same customer and lines, and the type is picked here in «دفع».
  const { data: serverOrderRows } = useQuery({ ...ordersQuery(), enabled: !!order });
  /** نفس علاج العرض: الطلبية اللي لسه في الطابور لازم تتلاقى (٢٤ ديسمبر ٢٠٢٦). */
  const orderRows = useMemo(() => {
    if (!order) return serverOrderRows;
    const queued = pendingAsOrders(pendingWrites).filter((o) => o.id === order);
    return queued.length ? [...queued, ...(serverOrderRows ?? [])] : serverOrderRows;
  }, [serverOrderRows, pendingWrites, order]);
  const ordering = order ? (orderRows?.find((o) => o.id === order) ?? null) : null;
  /** Quantity of each product still returnable from the original invoice, in BASE units. */
  const returnable = useMemo(() => {
    const map = new Map<string, number>();
    if (!source) return map;
    for (const it of source.invoice_items ?? [])
      if (it.product_id)
        map.set(
          it.product_id,
          (map.get(it.product_id) ?? 0) + Number(it.qty) * (Number(it.unit_factor) || 1),
        );
    for (const inv of lineInvoices) {
      if (inv.ref_invoice_id !== source.id) continue;
      for (const it of inv.invoice_items ?? [])
        if (it.product_id)
          map.set(
            it.product_id,
            (map.get(it.product_id) ?? 0) - Number(it.qty) * (Number(it.unit_factor) || 1),
          );
    }
    return map;
  }, [source, lineInvoices]);
  const [saleKind, setSaleKind] = useState<"cash" | "credit">(
    editing?.invoice_type === "credit_sale" || copying?.invoice_type === "credit_sale"
      ? "credit"
      : "cash",
  );
  /**
   * **التعديل بيفتح على نوع الفاتورة الأصلي** (٢٥ ديسمبر ٢٠٢٦، P0 فلوس: فاتورة آجل ٣٠٠ → «تعديل»
   * فتحت و«نقدي» مختارة، والحفظ كان هيحوّلها نقدية مدفوعة وينقص رصيد العميل ٣٠٠).
   *
   * الـ`useState` بيقرا `editing` وقت أول رسم — والفاتورة بتوصل من القراءة بعد الرسم الأول، فالحالة
   * تفضل على الافتراضي «نقدي» للأبد. الإفكت ده بيثبّت النوع أول ما الفاتورة توصل، ومرة واحدة بس
   * (لو المستخدم غيّره بنفسه بعد كده، اختياره هو اللي يفضل).
   */
  const kindSeeded = useRef(false);
  /**
   * **المستخدم غيّر النوع بإيده؟** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: L-CR-16729 كانت **نقدي مدفوعة
   * ٦٬٨٨٧** في تصدير ٢:٣٦، وبعد تعديل بقيت **آجل مدفوعة ٠** في تصدير ٧:٢٨).
   *
   * التعديل ما يغيّرش نوع الفاتورة ولا يمسّ مدفوعها، إلا لو المستخدم دوس على «نقدي/آجل» بنفسه.
   * العلم ده بيتحط من أزرار النوع بس — مش من التهيئة ولا من مسودة راجعة.
   */
  const kindTouched = useRef(false);
  useEffect(() => {
    if (kindSeeded.current || !editing) return;
    kindSeeded.current = true;
    if (editing.invoice_type === "credit_sale") setSaleKind("credit");
    else if (editing.invoice_type === "cash_sale") setSaleKind("cash");
    if (editing.invoice_type === "purchase") {
      const total = Number(editing.total) || 0;
      setPurchaseKind(total > 0 && Number(editing.paid_amount) >= total - 0.004 ? "cash" : "credit");
    }
  }, [editing]);
  // A purchase is one type in the database: cash means paid in full when it is saved, credit means
  // it lands on the supplier's balance. Editing reads it back from what was paid.
  const [purchaseKind, setPurchaseKind] = useState<"cash" | "credit">(() => {
    if (!editing || editing.invoice_type !== "purchase") return "credit";
    const total = Number(editing.total) || 0;
    return total > 0 && Number(editing.paid_amount) >= total - 0.004 ? "cash" : "credit";
  });
  /**
   * طريقة الدفع على الشاشة. في التعديل بتتقرا من اللي محفوظ على الفاتورة نفسها (جزء واحد بطريقة
   * معروفة)، مش من «نقدي» الافتراضية — الـselect كان بيقول «نقدي» على فاتورة اتدفعت بتحويل.
   */
  const [method, setMethod] = useState<Method>(() => {
    if (editing?.invoice_type === "credit_sale") return "credit";
    const stored = editing?.paid_parts?.length === 1 ? editing.paid_parts[0] : null;
    const label = String(stored?.method ?? "").trim();
    const found = label ? METHODS.find((m) => t(m.label) === label) : undefined;
    return found?.key ?? "cash";
  });
  /**
   * هل اتلمست طريقة الدفع أو أجزاؤها على الشاشة دي؟
   *
   * التعديل بيسيب تقسيم الفاتورة المحفوظ زي ما هو (تعديل سعر مش إعادة كتابة لطريقة الدفع)، وده
   * صح طول ما محدش لمس الطرق. لكن لما يختار طريقة تانية، لازم هي اللي تتكتب — وإلا الشاشة تقول
   * «تحويل بنكي» والفاتورة تفضل «نقدي» (١٨ ديسمبر ٢٠٢٦).
   */
  const [methodTouched, setMethodTouched] = useState(false);
  const [partsTouched, setPartsTouched] = useState(false);
  const type: InvoiceType = isSale ? (saleKind === "cash" ? "cash_sale" : "credit_sale") : kind;
  /**
   * نقدي/آجل as the screen has it now, and as the invoice is stored. A saved invoice can change it,
   * a sale by its own type and a purchase by what was paid — so both kinds of invoice get the same
   * choice, and the money follows it.
   */
  const screenKind: PayKind = isPurchase ? purchaseKind : saleKind;
  const storedKind = storedKindOf(editing, Number(editing?.total) || 0);
  const kindChanged = !!editing && !!storedKind && screenKind !== storedKind;
  const parties = isPurchase ? suppliers : customers;
  // «سيتم إضافة كعميل جديد» is a decision about the customer list, so it waits for the list: an
  // empty list while it downloads read as "this customer does not exist" on the very first letters
  // he typed, and the invoice offered to create a twin of a customer the phone simply had not read.
  const partiesState = isPurchase ? suppliersQuery : customersQuery;
  const partyListKey = isPurchase ? "suppliers" : "customers";
  const partyListMissing = useNotLoaded(partyListKey);
  const partiesReady = !partiesState.isPending && !partyListMissing;
  const partyType: "supplier" | "customer" = isPurchase ? "supplier" : "customer";
  const priceField: "sale_price" | "cost_price" = isPurchase ? "cost_price" : "sale_price";

  const base = editing ?? source ?? copying ?? quoting;
  // قاعدة الكاشير في مكان واحد: `isCashierInvoice` في `lib/invoice-party.ts` (٢٧٥ و٢٧٨).
  const isCashierDoc = isCashierInvoice;
  // An order carries the customer as customer_name/customer_id, an invoice as party_name/party_id.
  const [partyName, setPartyName] = useState(base?.party_name ?? ordering?.customer_name ?? "");
  const [partyId, setPartyId] = useState<string | null>(
    base?.party_id ?? ordering?.customer_id ?? null,
  );
  const [showParties, setShowParties] = useState(false);
  /**
   * **عميل المرتجع بيوصل بعد أول رسم** (٢٠ ديسمبر ٢٠٢٦): الحقلين بيتقراوا من `source` جوه مُهيّئ
   * `useState` بس، و`source` بتيجي من `useQuery` بعد أول رسم — فلو الفاتورة الأصلية مش في كاش
   * الجهاز، العميل يفضل فاضي. المزامنة دي بتملّي الفاضي بس: لو المستخدم اختار أو كتب، ما بتلمسش.
   */
  useEffect(() => {
    // ٢٧٨: مرتجع فاتورة كاشير بيفتح كاشير — زي التعديل بالحرف.
    if (isCashierDoc(source)) setNoParty(true);
    const sync = syncPartyFromSource({ partyId, partyName, source });
    if (!sync) return;
    if (sync.partyId) setPartyId(sync.partyId);
    if (sync.partyName) setPartyName(sync.partyName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id]);

  /**
   * **تكلفة السطر من نفس مصدر الشاشات التانية** (٢٩ ديسمبر ٢٠٢٦، بيانات مينا الحقيقية).
   *
   * الخريطة كانت بتاخد `cost_price` الخام. على حسابه **٢٨٢ صنف من ٣٩١** سعرهم ٠، و**٢٦٥** منهم
   * لهم فواتير شراء بأسعار — فكل بيعة من الصنف ده بتتجمّد بتكلفة **صفر**، والربح يطلع ١٠٠٪ في كل
   * تقرير بيقرا `unit_cost`. الدليل من نسخته: **٦٣ سطر بيع** بتكلفة صفر، **١٠** منهم لصنف تكلفته
   * معروفة، ربحهم مضخّم بـ**٣٣٦ ج**، وآخرهم **٢٧ ديسمبر** — يعني لسه بيحصل.
   *
   * القاعدة اللي مينا بيقولها في كل شاشة: تكلفة الصنف لو مكتوبة، وإلا **آخر سعر شراء** — نفس
   * `shownPurchaseCost` اللي الجرد والأصناف والحركة بيقروا منه بعد إصلاحات ٢٩ ديسمبر.
   */
  const needsInvoiceCost = useMemo(() => products.some((p) => !(Number(p.cost_price) > 0)), [products]);
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  const costByProduct = useMemo(
    () => new Map(products.map((p) => [p.id, shownPurchaseCost(p, invoiceCosts.data).value])),
    [products, invoiceCosts.data],
  );
  rt.mark("costs");

  /**
   * The cost frozen onto a sale line at the moment it is saved: the item's cost today, scaled to the
   * unit being sold. It is written into the line and never recalculated, so changing a purchase
   * price afterwards cannot move this sale's profit or any report that reads it.
   */
  const freezeCost = (productId: string | null | undefined, factor?: number | null) => {
    const c = (costByProduct.get(productId ?? "") ?? 0) * (Number(factor) || 1);
    return c > 0 ? round2(c) : null;
  };

  /**
   * **قياس شاشة الفاتورة على جهازه** (٢١ ديسمبر ٢٠٢٦، مينا: «تجميل أثناء كتابة فاتورة»). شاشة الجرد
   * بتبعت قياسها من زمان (`noteScreenCost`)، والفاتورة لأ — فكنا بنخمّن. السطر ده بيسجل زمن الرسم
   * وعدد البنود، **مرة كل ثانية بالكتير**، عشان القياس نفسه ما يبقاش حمل على مسار الكتابة.
   */
  const renderStart = useRef(0);
  renderStart.current = typeof performance !== "undefined" ? performance.now() : 0;
  const lastCost = useRef(0);
  useEffect(() => {
    const now = Date.now();
    if (now - lastCost.current < 1000) return;
    lastCost.current = now;
    const took = typeof performance !== "undefined" ? Math.round(performance.now() - renderStart.current) : 0;
    noteScreenCost("new-invoice", `بنود ${items.length} · رسم ${took}ms`);
    rt.flush(took);
    /**
     * **فتح التعديل بيتقاس** (٢٢ ديسمبر ٢٠٢٦، مينا: «التعديل بياخد وقت»): الضغطة بتسجّل وقتها،
     * والشاشة لما الفاتورة تبقى جاهزة بتكتب الفرق — سطر واحد كل مرة، حتى لو كان سريع.
     */
    if (edit && editing) {
      try {
        const at = Number(sessionStorage.getItem(EDIT_OPEN_MARK) || 0);
        if (at) {
          sessionStorage.removeItem(EDIT_OPEN_MARK);
          noteScreenCost("edit-open", `فتح تعديل ${Math.max(0, Math.round(now - at))}ms · بنود ${editing.invoice_items?.length ?? 0}`);
        }
      } catch {
        /* القياس مساعد */
      }
    }
  });

  const [items, setItems] = useState<InvoiceItem[]>(() => {
    if (copying)
      return (copying.invoice_items ?? []).map((i) => ({
        product_id: i.product_id,
        product_name: i.product_name,
        unit: i.unit,
        qty: Number(i.qty),
        price: Number(i.price),
        discount: Number(i.discount) || 0,
        unit_factor: Number(i.unit_factor) || 1,
        total: lineTotal(Number(i.qty), Number(i.price), Number(i.discount) || 0),
      }));
    if (ordering)
      return (ordering.items ?? []).map((i) => {
        // An order line says «كرتونة» but always carries factor 1. Copying that into the invoice
        // made the sale deduct pieces: the item's own carton size answers instead.
        const item = i.product_id ? products.find((p) => p.id === i.product_id) : undefined;
        const factor =
          Number(i.unit_factor) > 1 ? Number(i.unit_factor) : unitFactorFor(item, i.unit);
        return {
          product_id: i.product_id,
          product_name: i.product_name,
          // الوحدة من سطر الطلبية، ولو فاضي من الصنف نفسه (٢٤ ديسمبر: «()» فاضية على فاتورة محوّلة من طلبية)
          unit: i.unit || item?.unit || "",
          qty: Number(i.qty),
          price: Number(i.price),
          discount: Number(i.discount) || 0,
          unit_factor: factor,
          total: lineTotal(Number(i.qty), Number(i.price), Number(i.discount) || 0),
        };
      });
    if (quoting)
      return (quoting.items ?? []).map((i) => ({
        product_id: i.product_id,
        product_name: i.product_name,
        unit: i.unit,
        qty: Number(i.qty),
        price: Number(i.price),
        discount: Number(i.discount) || 0,
        unit_factor: Number(i.unit_factor) || 1,
        total: lineTotal(Number(i.qty), Number(i.price), Number(i.discount) || 0),
      }));
    if (editing) return seedItemsFromInvoice(editing, freezeCost);
    // Keep the line's unit factor and discount: dropping them would return cartons as single
    // pieces in stock. The same function fills them again if the original invoice arrives late.
    if (source) return seedReturnLines(source, returnable, freezeCost);
    return [];
  });
  /**
   * The order a sale is converted from is read from the list, and that list can land after this
   * screen has already drawn — or never, when the phone has no copy of it. The initializer above
   * runs once, so a draft that opened before the order arrived stayed empty for good: the person
   * saw a conversion that "worked" and an invoice with nothing on it. Fill it when the order lands,
   * and only while the draft is still untouched, so nothing he has typed is ever replaced.
   */
  const filledFromOrder = useRef(Boolean(ordering));
  useEffect(() => {
    if (!ordering || filledFromOrder.current) return;
    filledFromOrder.current = true;
    const lines = (ordering.items ?? []).map((i) => {
      // An order line says «كرتونة» but always carries factor 1. Copying that into the invoice made
      // the sale deduct pieces: the item's own carton size answers instead.
      const item = i.product_id ? products.find((p) => p.id === i.product_id) : productByName(products, i.product_name);
      const factor =
        Number(i.unit_factor) > 1 ? Number(i.unit_factor) : unitFactorFor(item, i.unit);
      return {
        product_id: item?.id ?? i.product_id,
        product_name: i.product_name,
        unit: i.unit || item?.unit || "",
        qty: Number(i.qty),
        price: Number(i.price),
        discount: Number(i.discount) || 0,
        unit_factor: factor,
        total: lineTotal(Number(i.qty), Number(i.price), Number(i.discount) || 0),
      } as InvoiceItem;
    });
    setItems((current) => (current.length ? current : lines));
    setPartyName((current) => current || ordering.customer_name || "");
    setPartyId((current) => current ?? ordering.customer_id ?? null);
    // Nothing was typed here: a draft the order filled is not an edit he can lose by leaving.
    const settle = setTimeout(() => {
      cleanSnapshot.current = snapshotRef.current();
    }, 0);
    return () => clearTimeout(settle);
  }, [ordering, products]);
  /**
   * **التحويل من عرض سعر بيفتح فاضي** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع): عرض السعر بييجي من
   * `quotationsQuery` بعد الرندر الأول، و`useState` بيقرا `quoting` وقتها وهو `null` — فالشاشة تفتح
   * «فاتورة بيع» بلا عميل ولا أصناف وإجمالي صفر. نفس اللي بيحصل مع الطلبية، وليها إفكت فوق.
   * الإفكت ده بيملّي الفورم لما العرض يوصل، وبس لو لسه فاضي (ما كتبش حاجة بنفسه).
   */
  const filledFromQuote = useRef(Boolean(quoting));
  useEffect(() => {
    if (!quoting || filledFromQuote.current) return;
    filledFromQuote.current = true;
    const lines = (quoting.items ?? []).map((i) => {
      const item = i.product_id ? products.find((p) => p.id === i.product_id) : productByName(products, i.product_name);
      const factor =
        Number(i.unit_factor) > 1 ? Number(i.unit_factor) : unitFactorFor(item, i.unit);
      return {
        product_id: item?.id ?? i.product_id,
        product_name: i.product_name,
        unit: i.unit || item?.unit || "",
        qty: Number(i.qty),
        price: Number(i.price),
        discount: Number(i.discount) || 0,
        unit_factor: factor,
        total: lineTotal(Number(i.qty), Number(i.price), Number(i.discount) || 0),
      } as InvoiceItem;
    });
    setItems((current) => (current.length ? current : lines));
    const q = quoting as unknown as { party_id?: string | null; party_name?: string | null };
    setPartyName((current) => current || q.party_name || "");
    setPartyId((current) => current ?? q.party_id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoting, products]);

  /**
   * **الفاتورة بتوصل بعد الرندر الأول في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦): الـ`useState` بيبني الفورم
   * مرة واحدة، فلو `editing` كان null ساعتها الفورم بيفضل فاضي (عميل فاضي، بنود فاضية، إجمالي ٠) على
   * فاتورة حقيقية — والحفظ كان ممكن يمسحها. الفورم بيتبني تاني لما الفاتورة توصل، وبس لو المستخدم
   * ما كتبش حاجة بنفسه.
   */
  const filledFromEdit = useRef(!edit || Boolean(editing));
  useEffect(() => {
    if (!editing || filledFromEdit.current) return;
    filledFromEdit.current = true;
    if (itemsNow.current.length > 0) return; // هو كتب بنود بإيده: شغله ما يتلمسش
    const seed = seedHeaderFromInvoice(editing);
    setItems(seedItemsFromInvoice(editing, freezeCost));
    setPartyName(seed.partyName);
    setPartyId(seed.partyId);
    setNotes((cur) => cur || seed.notes);
    setPaid(seed.paid);
    if (seed.warehouseId) setWarehouseId(seed.warehouseId);
    const settle = setTimeout(() => {
      cleanSnapshot.current = snapshotRef.current();
    }, 0);
    return () => clearTimeout(settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  /**
   * The original invoice of a return can arrive after this screen has already drawn: the initializer
   * above runs once, so a return opened from an invoice that was not in the cache started with no
   * lines and never got them — every item had to be typed again, priced from the item's cost instead
   * of from the invoice being returned.
   *
   * Fills them when it lands, and only while he has not typed a line himself: his work always wins
   * over the original invoice's.
   */
  const itemsNow = useRef(items);
  itemsNow.current = items;
  /**
   * **التعمير بيفضل يحاول** (٢٤ ديسمبر ٢٠٢٦، vc271): قبل كده أول محاولة كانت بتقفل الباب — لو أول
   * نسخة من الفاتورة الأصلية وصلت بلا بنود، الشاشة تفضل فاضية حتى بعد ما البنود توصل. دلوقتي القرار
   * في `seedDecision`: «استنى» لما مفيش بنود، «سيبها» لو فيها شغل بإيده، و«عمّر» لو لسه فاضية أو
   * لسه زي ما عمرناها — ويعيد التعمير لو نسخة أوفى (بنود أكتر) وصلت.
   */
  const seededLines = useRef<InvoiceItem[] | null>(null);
  useEffect(() => {
    if (!source) return;
    const lines = seedReturnLines(source, returnable, freezeCost);
    if (seedDecision(itemsNow.current, seededLines.current, lines) !== "seed") return;
    seededLines.current = lines;
    setItems(lines);
    // Nothing was typed here: a draft the original invoice filled is not work he can lose.
    const settle = setTimeout(() => {
      cleanSnapshot.current = snapshotRef.current();
    }, 0);
    return () => clearTimeout(settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, returnable]);
  const [productSearch, setProductSearch] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  /**
   * **القايمة مكانها زي ٤٣٠ بالظبط، والحل زحزحة مش نقل** (٢٩ ديسمبر ٢٠٢٦، ريجريشن ٤٣١).
   *
   * محاولة «تفتح فوق الخانة» (`bottom-full`) خلت القايمة تختفي تمامًا على تليفون مينا: فوق الخانة
   * فيه الهيدر وحاوية بتقص الزيادة، فالقايمة اترسمت بره الكادر. الرجوع لتحت الخانة (`top-full`)
   * زي ما كانت، ومعاها `scrollIntoView` على أول ما تظهر — الصفحة تزحف لحد ما القايمة تبان فوق
   * الكيبورد، من غير أي تغيير في مكانها داخل الصفحة.
   */
  const suggestionListRef = useRef<HTMLUListElement | null>(null);
  const qtyRef = useRef<HTMLInputElement | null>(null);
  const [pick, setPick] = useState<Product | null>(null);
  // Lines whose price a person set by hand. A customer's price never overwrites one of those.
  const chosenLines = useRef(new Set<string>());
  const lineKey = (it: { product_id: string | null; product_name: string }) =>
    it.product_id ?? it.product_name.trim().toLowerCase();
  const markChosen = (idx: number) => {
    const it = items[idx];
    if (it) chosenLines.current.add(lineKey(it));
  };
  /** عدد الأصناف اللي الاسم بيلاقيها — بيتقال سطر تحت الخانة، مش فقاعة فوق الأرقام. */
  const [nearHint, setNearHint] = useState<number | null>(null);
  const [pickQty, setPickQty] = useState("");
  /**
   * **الكمية بتتقرا من الخانة نفسها لحظة الدوس** (٢٣ ديسمبر ٢٠٢٦، ٣٠٩-الكمية): الخانة كانت بتتكتب في
   * state، ودوسة «ضيف» بتيجي مع الخروج من الحقل قبل ما الرندر يحدّث القيمة — فالسطر بيتضاف بكمية ١
   * مهما كتب. الـref بيتكتب مع كل حرف، والحساب بيقرا منه.
   */
  const pickQtyRef = useRef("");
  const pickPriceRef = useRef("");
  const [pickPrice, setPickPrice] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  // **المرتجع بياخد الخصم والضريبة والمصاريف من الفاتورة الأصلية**: `source` كان ناقص من السلسلة،
  // فمرتجع على فاتورة عليها خصم ١٠٠ وضريبة ١٤٪ كان بيرجّع ٥٧٠ بدل ٥١٣، والربح شايف ٤٥٠ والفلوس
  // رجعت ٥٧٠ (١٨ ديسمبر ٢٠٢٦). سلسلة واحدة للتلاتة.
  /**
   * **الخانة اللي مينا كتب فيها هي اللي تحكم** (٢٨ ديسمبر ٢٠٢٦). قبل كده كان رقم واحد + بوليان،
   * فأي لمسة على الخانة التانية كانت بتقلب البوليان وتخلي النسبة تحكم — فاتورة 16729 اتحفظت بخصم
   * ٦٫٨٩ بدل ٧. الحساب كله بقى في `invoice-discount.ts`، والشاشة بتحتفظ بقيمة كل خانة لوحدها.
   */
  const discountSource = (editing ?? copying ?? quoting) as
    | { discount?: number | string | null; discount_kind?: string | null; discount_pct?: number | null }
    | null
    | undefined;
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">(() =>
    discountSource?.discount_kind === "percent" ? "percent" : "amount",
  );
  const [discountAmount, setDiscountAmount] = useState<number>(() => {
    if (!discountSource) return 0;
    // **المرتجع ما ياخدش خصم الأصل كامل**: نصيبه بيتحسب من نسبة قيمته (`returnDiscountShare` تحت)،
    // فالحالة دي بتفضل صفر والاشتقاق بيعمل الشغل.
    if (discountSource.discount_kind === "percent") return 0;
    return Number(discountSource.discount) > 0 ? Number(discountSource.discount) : 0;
  });
  const [discountPercent, setDiscountPercent] = useState<number>(() =>
    discountSource?.discount_kind === "percent"
      ? Math.min(Math.max(Number(discountSource.discount_pct) || 0, 0), 100)
      : 0,
  );
  /** الرقم اللي في الخانة اللي اتكتب فيها — هو الوحيد اللي بيدخل الحساب. */
  const discount = discountMode === "percent" ? discountPercent : discountAmount;
  const discountPct = discountMode === "percent";
  const [extras, setExtras] = useState<Array<{ name: string; amount: number }>>(() => {
    const src = editing ?? copying ?? quoting ?? source;
    return src ? invoiceExtras(src).map((e) => ({ name: e.name, amount: Number(e.amount) })) : [];
  });
  /**
   * **الضريبة اتشالت من البرنامج** (قرار مينا، ١٩ ديسمبر ٢٠٢٦).
   *
   * مفيش نسبة محفوظة، ومفيش سطر ضريبة تلقائي، ومفيش حساب ضريبة في فاتورة جديدة. اللي بيفضل حاجة
   * واحدة: **فاتورة قديمة فيها سطر ضريبة بتفضل بسطرها ومبلغها زي ما هما** — الشاشة ما بتحسبش
   * نسبة من جديد، وما بتشيلش السطر. أي رقم مخزّن في مستند موجود ما بيتغيّرش.
   */
  /**
   * سطر ضريبة بنسبته مش مكتوبة في اسمه («ضريبة القيمة المضافة» ١٤٠ على ١٠٠٠).
   *
   * `rateOfTaxLine` بيرجّع `null` لما الاسم بلا نسبة، والشاشة كانت بتروح على النسبة المفتكِرة على
   * الجهاز (غالبًا صفر) — فالـ`useEffect` تحت بيشيل السطر: نسخ فاتورة ١,١٤٠ بيطلع ١,٠٠٠ (١٨ ديسمبر
   * ٢٠٢٦). النسبة مش معروفة، فالسطر بيتساب بمبلغه زي ما هو بدل ما يختفي. أول ما حد يكتب نسبة
   * بإيده، المبلغ الثابت بيتشال والنسبة هي اللي بتحكم.
   */

  /**
   * **التوست مش فوق شريط الأزرار** (٢٦ ديسمبر ٢٠٢٦): القرار المسجّل إن التوست تحت الهيدر، ومكانه ما
   * اتغيّرش. في شاشة الفاتورة بس الشريط السفلي `fixed` وارتفاعه ~١٣٠px، فالتوست كان بيقع فوق زرار
   * «دفع». هنا بنقيس الشريط وبنرفع التوست بمقدار ارتفاعه + ١٢px، وبنشيل الكلاس أول ما نسيب الشاشة.
   */
  useEffect(() => {
    // الارتفاع المقيس للشريط نفسه (`barRef`)، ولو لسه ما اتقاسش بنستخدم `barHeight` المحسوب.
    const height = barRef.current?.offsetHeight || barHeight || 130;
    document.body.style.setProperty("--pay-bar-h", `${height}px`);
    document.body.classList.add("with-pay-bar");
    return () => {
      document.body.classList.remove("with-pay-bar");
    };
  }, [barHeight]);

  const [fixedTax] = useState<{ name: string; amount: number } | null>(() =>
    // **التعديل والنسخ** (٢٠ ديسمبر ٢٠٢٦): نسخ فاتورة فيها ضريبة لازم ينقلها بمبلغها. قبل كده
    // `fixedTax` كان من `editing` بس، والـeffect بيشيل سطر الضريبة لما يكون فاضي — فنسخة ٣٠٠ +
    // ضريبة ٣٧٫٨١ كانت تطلع ٣٠٠. عرض السعر والطلبية لسه من غير ضريبة، والجديد ما بيضيفش سطر.
    fixedTaxFor({ editing, copying }),
  );
  const [paid, setPaid] = useState<number>(
    editing && editing.invoice_type !== "cash_sale" ? Number(editing.paid_amount) : 0,
  );
  /**
   * **آخر رقم كتبه في «المدفوع» قبل ما React يعيد الرسم** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦): الحقل بيسلّم
   * الرقم عند الخروج منه، ودوسة «حفظ» بتيجي في نفس اللحظة — فالحفظ كان بيقرا الحالة القديمة
   * (الإجمالي) ويكتبها، والحوار كان بيعرض الرقم الصح. الـref بيتكتب لحظة الكتابة، والحفظ بيقرا منه.
   */
  const paidRef = useRef(paid);
  /** هل اتكتب في خانة المدفوع؟ «فاضي» غير «صفر» (٢٨٩). */
  const paidTouchedRef = useRef(false);
  /**
   * **الخانة بتفتح على المدفوع المحفوظ** (٢٣ ديسمبر ٢٠٢٦، ٣١٥): الفاتورة بتوصل من الجهاز بعد أول
   * رندر، فالـ`useState` بياخد صفر قبلها ويفضل صفر — فالتعديل كان بيفتح الخانة فاضية (أو بالإجمالي)
   * والباقي غلط، والحفظ بيرجّع المدفوع القديم. الـeffect ده بيملاها من الفاتورة لما توصل، وبس لو
   * المستخدم ما كتبش فيها حاجة.
   */
  useEffect(() => {
    if (!editing || paidTouchedRef.current) return;
    const stored = Math.max(Number(editing.paid_amount) || 0, 0);
    if (stored > 0) setPaid(stored);
  }, [editing?.id, editing?.paid_amount]);
  const [notes, setNotes] = useState(
    editing?.notes ??
      copying?.notes ??
      (ordering?.number ? `${t("طلبية")} ${invoiceNo(ordering.number)}` : ""),
  );
  // العروض بتحتاج بند موجود الأول: من غير بنود مفيش عرض يتحسب، فمفيش داعي نقراها مع الفتحة.
  const { data: promos = [] } = useQuery({ ...promotionsQuery(), enabled: items.length > 0 });
  const [scanning, setScanning] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importSearch, setImportSearch] = useState("");
  const [copyOpen, setCopyOpen] = useState(false);
  const [copySearch, setCopySearch] = useState("");
  const [saving, setSaving] = useState(false);
  /**
   * **«تم الحفظ» ثانيتين والمستند يفضل مفتوح** (٢٩ ديسمبر ٢٠٢٦، طلب مينا ٥:١٠ م): كان بعد الحفظ
   * بيطير على صفحة الفاتورة، فالمستند بيتقفل والقوايم ما بتتحدّثش غير بعد إعادة تشغيل. دلوقتي
   * الشاشة تفضل زي ما هي، والزرار يقول «تم الحفظ» ثانيتين، والقوايم بتتحدّث في نفس اللحظة.
   */
  const [justSaved, setJustSaved] = useState(false);
  const { data: stockRows = [] } = useQuery(stockQuery());
  // Owner or manager in one branch: the picker shows that branch's shelves, not the whole company's.
  const branchView = useBranchView();
  const branchStock = useBranchStock(branchView);
  // The key for this invoice, made once when the screen opens. A retry sends the same key, so the
  // database returns the invoice already saved instead of making a second one.
  const saveKey = useRef<string>(
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const newVoucherId = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;
  // What the last save attempt was sending, so a connection failure can park it on the device.
  const numberRef = useRef<{ key: string; number: string; type: InvoiceType } | null>(null);
  const editAttempt = useRef<{
    payload: unknown;
    items: InvoiceItem[];
  } | null>(null);
  const lastAttempt = useRef<{
    payload: NewInvoiceData;
    items: InvoiceItem[];
  } | null>(null);
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  /**
   * The invoice is stamped with the branch the device is working in, so it may only draw from that
   * branch's shelves: an invoice in one branch taking stock out of another would be one number with
   * two owners. A warehouse with no branch (made offline, or a legacy row) stays visible, and an
   * invoice being edited keeps its own warehouse even when that one is in another branch.
   */
  const branchWarehouses = useMemo(() => {
    const b = activeBranchId();
    if (!b) return warehouses;
    const inBranch = warehouses.filter((w) => !w.branch_id || w.branch_id === b);
    const own = editing?.warehouse_id ? warehouses.find((w) => w.id === editing.warehouse_id) : undefined;
    return own && !inBranch.some((w) => w.id === own.id) ? [...inBranch, own] : inBranch;
  }, [warehouses, editing?.warehouse_id]);
  const mainWarehouse = branchWarehouses.find((w) => w.kind === "main") ?? branchWarehouses[0] ?? null;
  const [warehouseId, setWarehouseId] = useState<string>(editing?.warehouse_id ?? "");
  // POS quick sale: cash only, no customer needed.
  /**
   * **فاتورة الكاشير تفضل كاشير في التعديل** (٢٧٥، ٢٣ ديسمبر ٢٠٢٦): الشاشة كانت بتفتح التعديل
   * بـ`noParty = false` دايمًا، ففاتورة اتكتبت من غير عميل كان لازم تخترع لها اسم عشان تتعدّل —
   * والبرنامج يرفض يحفظ تعديل على فاتورة هو نفسه أنشأها. القيمة الابتدائية بقت من الفاتورة نفسها:
   * لو ملهاش طرف وملهاش اسم، فهي كاشير.
   */
  const [noParty, setNoParty] = useState(
    (pos === "1" && !edit && !copy && !quote) || isCashierDoc(base),
  );

  // Quantity promotions: applied instantly (no network needed, promotions are cached), removed when the quantity drops.
  const promoUnits = useMemo(
    () => new Map(products.map((p) => [p.id, { unit: p.unit }])),
    [products],
  );
  rt.mark("promo");
  // The local day, not the UTC one: between midnight and 2 AM in Cairo `toISOString` still says
  // yesterday, so a new invoice defaulted to yesterday and the quantity promotions were checked
  // against yesterday's dates.
  const today = cairoDay(new Date());
  /**
   * The day written on the invoice. An existing invoice keeps its own day. A new one is dated today,
   * including a copy and a return started from an old invoice: copying a sale from last month is a
   * sale made now, and it used to open on the original's date.
   */
  const [invDate, setInvDate] = useState<string>(() => {
    const src = editing?.created_at;
    if (!src) return today;
    return cairoDay(src);
  });
  /** The day the invoice already carries, so a save can tell a changed date from an untouched one. */
  const originalDay = useRef(invDate);
  useEffect(() => {
    if (!isSale || editing) return;
    const next = applyPromotions(items, promos, promoUnits, today);
    if (JSON.stringify(next) !== JSON.stringify(items)) setItems(next);
  }, [items, promos, promoUnits, isSale, editing, today]);

  const subtotal = round2(items.reduce((s, it) => s + it.total, 0));

  /**
   * **نصيب المرتجع من ضريبة الأصل** (١٩ ديسمبر ٢٠٢٦): سطر ضريبة الأصل كان بيتنسخ للمرتجع بمبلغه
   * الكامل، أو بيتشال خالص — والاتنين غلط. المرتجع بياخد نصيبه بنسبة قيمته، **تراكمي**: نصيب كل
   * اللي اترجع (السابق + الحالي) ناقص اللي رجع خلاص، فآخر مرتجع بياخد الباقي بالقرش.
   * أصل ٣ × ١٠٠ بضريبة ٣٧٫٨١ و٣ مرتجعات وحدة-وحدة = ١٢٫٦٠ · ١٢٫٦١ · ١٢٫٦٠ = ٣٧٫٨١.
   */
  const returnTax = (() => {
    if (!(type === "sale_return" || type === "purchase_return") || !source || editing) return undefined;
    const origSubtotal =
      round2((source.invoice_items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0)) ||
      Number(source.subtotal) ||
      0;
    const alreadyReturnedSubtotal = round2(
      returnsOfSource.reduce(
        (sum, r) => sum + (Number(r.subtotal) || (r.invoice_items ?? []).reduce((x, it) => x + (Number(it.total) || 0), 0)),
        0,
      ),
    );
    const alreadyReturnedTax = round2(
      returnsOfSource.reduce(
        (sum, r) => sum + invoiceExtras(r).filter((e) => isTaxLine(e.name)).reduce((x, e) => x + (Number(e.amount) || 0), 0),
        0,
      ),
    );
    return returnTaxShare({ lines: invoiceExtras(source), subtotal, origSubtotal, alreadyReturnedSubtotal, alreadyReturnedTax });
  })();
  // **نصيب المرتجع من خصم الأصل** بنسبة قيمته: مرتجع كامل = الخصم كامل، ونصي = نصيبه بالظبط —
  // نفس اللي `documentProfit` بيعمله (`accounting.ts:676-682`). من غيره المرتجع الكامل كان
  // بياخد صفر (العميل بيتقيد ١٠٠ زيادة) والنصي كان بياخد الخصم كله (بيتقيد ٥٠ ناقص).
  const returnDiscountShare = (() => {
    if (!(type === "sale_return" || type === "purchase_return") || !source) return null;
    const origDiscount = Number(source.discount) || 0;
    const origSubtotal = round2((source.invoice_items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0)) || Number(source.subtotal) || 0;
    if (origDiscount <= 0 || origSubtotal <= 0) return null;
    return round2(Math.min(origDiscount * (subtotal / origSubtotal), subtotal));
  })();
  const discountValue = returnDiscountShare !== null
    ? returnDiscountShare
    : discountValueOf({ mode: discountMode, amount: discountAmount, percent: discountPercent, subtotal });
  const extraLines: ExtraCharge[] = extras
    .map((e) => ({ name: e.name.trim(), amount: round2(Math.max(e.amount, 0)) }))
    .filter((e) => e.amount > 0);
  // **مفيش حساب ضريبة.** فاتورة بتتعدّل وفيها سطر ضريبة: السطر بيفضل بمبلغه. غير كده مفيش سطر
  // ضريبة خالص — لا بنسبة محفوظة ولا بنسبة مفتكَرة.
  // **effect واحد لسطر الضريبة** (١٩ ديسمبر ٢٠٢٦): كان في اتنين — واحد بيحسب نصيب المرتجع وواحد
  // بيشيل أي سطر ضريبة لما `fixedTax` فاضي — والاتنين بيشتغلوا بعد أول رسم بالترتيب، فالتاني كان
  // بيمسح اللي الأول أضافه: مرتجع على ٣٣٧٫٨١ كان بيرجّع ٣٠٠، والضريبة تضيع من حق العميل.
  useEffect(() => {
    setExtras((l) =>
      reconcileTaxLine(l, {
        isReturn: type === "sale_return" || type === "purchase_return",
        returnTax: returnTax ?? null,
        fixedTax: fixedTax ?? null,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnTax?.name, returnTax?.amount, fixedTax?.name, fixedTax?.amount, type]);

  const extraTotal = round2(extraLines.reduce((s, e) => s + e.amount, 0));
  const total = round2(Math.max(subtotal - discountValue, 0) + extraTotal);
  const selected = parties.find((p) => p.id === partyId) ?? null;
  // الأرصدة بتيجي من السيرفر (party_balances) مش من تحميل كل فواتير الشركة على الجهاز.
  // تحميل كل الفواتير (١١ طلب ورا بعض) كان بيعدّي الـ٤ ثواني على شبكة بطيئة، والشاشة كانت بترجع
  // لنسخة قديمة محفوظة على الجهاز: عميل رصيده صفر كان بيظهر سالب بقيمة إجمالي سنداته.
  // The balance beside a name is a bonus, never something the list waits for: this reads what the
  // device already has and never fetches every customer's balance to draw a name list.
  const balanceView = usePartyBalanceMapIfReady();
  const balMap = balanceView ?? { map: new Map<string, number>(), withOpening: true, disagreements: [], missingDocs: 0 };
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  // الرصيد مش على الجهاز: ما نكتبش صفر مكان رقم حقيقي، السطر ما يظهرش لحد ما يوصل.
  // الأرصدة مش موثوقة لو الخدمة لسه ما اشتغلتش والنسخة اللي على الجهاز قديمة: السطر ما يظهرش.
  // The item list answered from the copy on the device instead of the server: the prices on this
  // invoice may be yesterday's. He is told before he types, not after the customer sees it.
  const priceCopyAt = useServedSavedAt("products");
  // رصيد العميل محسوب من مستندات الجهاز، فبيظهر أوفلاين زي أونلاين. «—» بس لما مفيش نسخة محفوظة.
  const balancesMissing = balanceView === null;
  /**
   * **الرصيد اللي على الشاشة = رقم الكشف بالحرف** (٢٤ ديسمبر ٢٠٢٦، vc263).
   *
   * السطر ده كان بياخد من `displayedBalance` + خريطة الأرصدة، والكشف بياخد من `statementRows` —
   * رقمين لنفس الطرف: المورد اللي عليه ٢٠٬٢٧٩ ظهر هنا ٧٠٠ (مرتجع بيزوّد، وسند وافتتاحي مش داخلين)،
   * والكشف صح. القاعدة اللي مينا طلبها: **مصدر واحد** — الشاشة بتاخد نفس دالة الكشف.
   */
  const cheques = qc.getQueryData<Cheque[]>(chequesQuery().queryKey) ?? [];
  /**
   * **المستندات من الجهاز في الوضع المحلي** (٢٤ ديسمبر ٢٠٢٦، vc269): `invoices` فوق بيتقرا من كاش
   * `invoicesQuery`، واللي بيبقى **فاضي** على جهاز مالوش سيرفر — فحساب الكشف كان بيشوف السندات بس
   * وميشوفش فواتير الشراء ولا مرتجعاتها (سطر الفاتورة كان أقل ٣٠٠ بالظبط).
   */
  // **قايمة الجهاز بتتحمّل في الوضع المحلي بس** (٢٨ ديسمبر ٢٠٢٦): البديل هو `invoices` (السيرفر)،
  // والشرط `mayPush()` تحت هو نفسه اللي بيحكم أي واحد بيتقرا. مفيش رقم بيتغيّر.
  const deviceInvoices = useReadAll<Invoice>("invoices", { enabled: !mayPush() });
  const statementInvoices = mayPush() ? invoices : deviceInvoices;
  const statementBalance = useMemo(() => {
    if (!selected) return 0;
    const opening = Number(selected.opening_balance) || 0;
    const rows = statementRows(selected.id, opening, statementInvoices, payments, partyType, cheques);
    return rows.length > 0 ? rows[rows.length - 1]!.balance : opening;
  }, [selected, statementInvoices, payments, partyType, cheques]);
  const balance = selected ? statementBalance : 0;
  const isReturnType = type === "sale_return" || type === "purchase_return";
  const cashSale = isSale && saleKind === "cash";
  const cashPurchase = type === "purchase" && purchaseKind === "cash";
  const cashMode = cashSale || cashPurchase;
  const typedPaid = Math.max(paid, 0);
  const [paidSplit, setPaidSplit] = useState<DraftPart[]>(() =>
    (editing?.paid_parts ?? []).map((p) => ({
      amount: Number(p.amount) || 0,
      method: p.method,
      reference: p.reference ?? "",
    })),
  );

  /**
   * Leaving with unsaved work.
   *
   * The form is plain state: the moment this screen unmounts, everything typed into it is gone —
   * and the back arrow, the Android back gesture and any link out all did it without asking. Two
   * things stand in the way now. A question before leaving while the form differs from the invoice
   * as it was loaded, and a copy of the edit kept on the device under the invoice id, so an exit
   * that gets past the question still costs nothing: reopening the invoice brings the edit back.
   */
  const [draftNotice, setDraftNotice] = useState(false);
  /**
   * الفاتورة الجديدة ملهاش معرّف، فمسودتها مفتاحها شركة+فرع (٢٠ ديسمبر ٢٠٢٦). بيع سريع (POS) أو
   * نسخة من فاتورة أو عرض سعر مش شغل الشاشة دي لوحدها، فمش بياخدوا مسودة هنا.
   */
  const newDraftKey = useMemo(
    () =>
      // **الطلبية كمان** (٢٤ ديسمبر ٢٠٢٦): التحويل من طلبية كان بياخد مفتاح مسودة، فمسودة فاضية
      // محفوظة من زيارة قديمة بترجع فوق السطور اللي الطلبية ملّتها — والفاتورة تفتح فاضية.
      !edit && !copy && !quote && !order && pos !== "1"
        ? newInvoiceDraftKey(activeCompanyId(), activeBranchId())
        : null,
    [edit, copy, quote, order, pos],
  );
  /** مسودة فاتورة جديدة موجودة وبتستنّى موافقته: مبنرجّعهاش من غير ما نقوله. */
  const [offeredDraft, setOfferedDraft] = useState<InvoiceDraft | null>(null);
  const cleanSnapshot = useRef<string | null>(null);
  const leavingAfterSave = useRef(false);
  const savedOk = useRef(false);
  const mountedRef = useRef(true);
  const snapshotOf = () =>
    JSON.stringify({
      items: items.map((it) => [
        it.product_id,
        it.product_name,
        it.unit,
        it.qty,
        it.price,
        it.discount,
        it.unit_factor,
        it.total,
      ]),
      partyName,
      partyId,
      saleKind,
      purchaseKind,
      method,
      discount,
      discountPct,
      extras,
      paid,
      paidSplit,
      notes,
      invDate,
      warehouseId,
      noParty,
    });
  const snapshotRef = useRef(snapshotOf);
  snapshotRef.current = snapshotOf;
  const dirtyRef = useRef(false);
  dirtyRef.current = formIsDirty(cleanSnapshot.current, snapshotRef.current());
  // The bar reads this on every render, so the screen says out loud that the edit is not saved yet.
  const dirty = dirtyRef.current;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** مسودة محفوظة بتتحط على الشاشة — نفس الخطوات للتعديل وللفاتورة الجديدة. */
  const applyDraft = (kept: InvoiceDraft) => {
    // نوع مختلف = مش مسودة الشاشة دي: ما بنطبّقهاش، عشان فاتورة شراء ما تتحولش لبيع.
    if (!draftTypeMatches(kept, kind)) return;
    setItems(kept.items);
    setPartyName(kept.partyName);
    setPartyId(kept.partyId);
    setSaleKind(kept.saleKind === "credit" ? "credit" : "cash");
    setPurchaseKind(kept.purchaseKind === "credit" ? "credit" : "cash");
    setMethod(kept.method as Method);
    // مسودة محفوظة هي شغل بإيده: طريقتها وأجزائها هي اللي هتتكتب لو كمّل الحفظ.
    setMethodTouched(true);
    setPartsTouched(true);
    setDiscountMode(kept.discountPct ? "percent" : "amount");
    setDiscountAmount(kept.discountPct ? 0 : kept.discount);
    setDiscountPercent(kept.discountPct ? kept.discount : 0);
    setExtras(kept.extras);
    setPaid(kept.paid);
    setPaidSplit(kept.paidSplit);
    setNotes(kept.notes);
    if (kept.invDate) setInvDate(kept.invDate);
    setWarehouseId(kept.warehouseId);
    setNoParty(kept.noParty);
  };

  // The invoice as it stands, then the kept edit laid over it — in that order, so the snapshot the
  // guard compares against is the invoice as saved and a restored edit still counts as unsaved work.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const settle = setTimeout(() => {
      cleanSnapshot.current = snapshotRef.current();
      const kept = edit ? readInvoiceDraft(edit) : null;
      if (!kept) {
        /**
         * **فاتورة جديدة: المسودة بتتعرض كسؤال** — إلا المرتجع الجاي من فاتورة (٢٥ ديسمبر ٢٠٢٦).
         *
         * المحاولة الأولى كانت تشيل مفتاح المسودة للمرتجع خالص (`newDraftKey = null`)، وده كسر
         * تعبئة البنود: المرتجع فتح فاضي (رجرشن vc337). الدرس: المرتجع بيمسك في مساره القديم
         * بالحرف — السطور والخصم والضريبة بيتعمّروا في مسودة الشاشة. اللي يتغيّر هو **السؤال بس**:
         * ما نعرضش مسودة قديمة فوق مرتجع مبني من فاتورته. مفتاح المسودة بيفضل زي ما هو. ‏
         */
        const offered = newDraftKey && !return_of ? readNewInvoiceDraft(newDraftKey) : null;
        // مسودة نوعها مختلف بتستنى على شاشتها: ما تتقدّمش كبيع.
        if (offered && draftTypeMatches(offered, kind)) setOfferedDraft(offered);
        return;
      }
      applyDraft(kept);
      setDraftNotice(true);
    }, 0);
    return () => clearTimeout(settle);
  }, [edit, newDraftKey, return_of]);

  /**
   * **المسودة بتتكتب مع كل تغيير، مش بعد فترة سكون** (٢٠ ديسمبر ٢٠٢٦).
   *
   * كانت مؤجّلة بموقّت، والتجميد بيقفل خيط الجافاسكريبت فالموقّت ما بيشتغلش أبدًا — يعني الفاتورة
   * اللي بيتجمّد وهو بيكتبها ما كانتش بتتكتب على الجهاز خالص، و«كتبتها أربع مرات وضاعت» ده سببه.
   * الكتابة نفسها صغيرة (بنود الشاشة وحقولها)، فبتتعمل على طول.
   */
  useEffect(() => {
    const draftKey = edit ?? newDraftKey;
    // **بنود من مستند تاني = شغل مستحق الحفظ** (٢٥ ديسمبر ٢٠٢٦، vc273): المرتجع/النسخ/التحويل
    // بيتعمّر لوحده والشاشة بتتعلّم «نضيفة»، فمسودته ما كانتش بتتكتب وتضيع في السكوت.
    const seededFromSource = Boolean(return_of || copy || quote || order);
    if (
      !draftKey ||
      !shouldWriteDraft({
        dirty: dirtyRef.current,
        seededFromSource,
        itemsCount: items.length,
        baselineReady: cleanSnapshot.current !== null,
      })
    )
      return undefined;
    const writeWith = (list: InvoiceItem[]) => {
      writeInvoiceDraft({
        version: 1,
        invoiceId: draftKey,
        /**
         * **المسودة بتسجّل نوعها دايمًا** (٢٣ ديسمبر ٢٠٢٦): `kind` جاي من الرابط، ولو الشاشة
         * اتفتحت من غير `?type=` كان بيتسجل `null` — والمسودة اللي بلا نوع كانت بتتعرض على **أي**
         * شاشة، فمسودة شراء رجعت كفاتورة بيع (شكوى مينا). النوع المحلول بيتسجل مش الخام.
         */
        invoiceType: kind ?? (isPurchase ? "purchase" : "sale"),
        savedAt: Date.now(),
        items: list,
        partyName,
        partyId,
        saleKind,
        purchaseKind,
        method,
        discount,
        discountPct,
        extras,
        paid,
        paidSplit,
        notes,
        invDate,
        warehouseId,
        noParty,
      });
    };
    /**
     * **آخر رقم مكتوب لازم يكون في المسودة** (٢٥ ديسمبر ٢٠٢٦، vc274): خانة الكمية/السعر بتأجّل
     * الكتابة ٢٥٠ مللي، فاللي بيتكتب في آخر لحظة قبل الخروج كان بيضيع والمسودة ترجع بالرقم القديم.
     */
    const writeNow = () => {
      const pending = new Map(itemWriteValues.current);
      writeWith(pending.size ? applyPendingItemWrites(itemsNow.current, pending) : itemsNow.current);
    };
    writeWith(items);
    window.addEventListener("visibilitychange", writeNow);
    window.addEventListener("pagehide", writeNow);
    return () => {
      window.removeEventListener("visibilitychange", writeNow);
      window.removeEventListener("pagehide", writeNow);
    };
  }, [
    edit,
    newDraftKey,
    items,
    partyName,
    partyId,
    saleKind,
    purchaseKind,
    method,
    discount,
    discountPct,
    extras,
    paid,
    paidSplit,
    notes,
    invDate,
    warehouseId,
    noParty,
  ]);

  /** آخر فاتورة اتحفظت فعلًا، ببنودها: الحارس اللي بيتأكد من نسخة الجهاز قبل الخروج. */
  const lastSavedDoc = useRef<{ invoice: Invoice; lines: InvoiceItem[] } | null>(null);
  /**
   * A way out that costs nothing: the invoice is written, so there is nothing to ask about and no
   * kept edit left behind.
   */
  const beforeLeaveSaved = () => {
    if (edit) clearInvoiceDraft(edit);
    // الفاتورة الجديدة اتحفظت (أو اتحفظت على الجهاز): مسودتها خلصت.
    else if (newDraftKey) clearInvoiceDraft(newDraftKey);
    savedOk.current = true;
    leavingAfterSave.current = true;
    /**
     * **آخر حارس: المستند ببنوده قبل ما الشاشة تسيبه** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة اتعملت النهاردة
     * وطلعت «بنود الفاتورة مش على الجهاز»). الرأس بيتكتب في الطابور والقايمة، ونسخة الجهاز بعده؛ لو
     * حصل استثناء أو وقوع بينهم، الفاتورة تفضل رأس بلا بنود. بنتأكد هنا — على كل طريق خروج بعد
     * الحفظ، ماشي بالزرار أو بالرجوع.
     */
    const doc = lastSavedDoc.current;
    if (doc) {
      const uid = storedUserId();
      if (uid) {
        void ensureInvoiceDocument(uid, doc.invoice, doc.lines)
          .then((wrote) => {
            if (wrote) stockTrace("save:doc-repaired", { invoiceId: doc.invoice.id, lines: doc.lines.length });
          })
          .catch((e) => logBoundaryError(e, `invoice-doc-verify:${doc.invoice.id}`));
      }
    }
  };

  // The question itself. shouldBlockFn is asked for every way out — the header arrow, the Android
  // back gesture, an in-app link — and enableBeforeUnload covers closing the browser tab.
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current && !leavingAfterSave.current,
    enableBeforeUnload: () => dirtyRef.current && !leavingAfterSave.current,
    withResolver: true,
  });
  // A paid amount can arrive by more than one method. Empty means the single field below is used,
  // exactly as before; once he splits it, the parts are the record and their sum is what was paid.
  const splitTotal = partsTotal(paidSplit);
  /**
   * What the invoice records as paid. The paid figure is money that actually moved, so it is kept as
   * he typed it: a figure above the invoice total is not a second document. The difference comes off
   * the party's previous balance, and the printed invoice carries it on its own «المدفوع» line —
   * Mena's five-line layout (10 December 2026), no separate voucher.
   */
  const paidNow = paidFromInput({ cashMode, total, partsTotal: paidSplit.length ? splitTotal : 0, typed: typedPaid, touched: paidTouchedRef.current });
  // The paid amount this save writes: the invoice's own figure, unless the screen changed نقدي/آجل.
  // The «المدفوع» box on an edit: a figure he typed replaces the invoice's paid amount.
  const paidBoxShown = !!editing && !isQuote && !isReturnType && !cashMode;
  /**
   * **اللي بيكتبه في «المدفوع» هو اللي بيتحفظ — حتى على نقدي** (٢٤ ديسمبر ٢٠٢٦، ٣٣٢): الشرط كان
   * `!cashMode`، ففاتورة نقدي مدفوعة ٣٠ من ٥٣، لمّا كتب ٢٠ في نافذة «دفع» الرقم اترمى: «الباقي» فضل
   * ٢٣ والمدفوع اتحفظ ٣٠. النافذة نفسها بتفتح على المدفوع المحفوظ وبتسجّل اللمس (`paidTouchedRef`)،
   * فالمطلوب إن أي رقم مكتوب فيها يعدّي — مش إن الخانة تظهر أو تختفي.
   */
  const editedPaidAllowed = !!editing && !isQuote && !isReturnType;
  const editedPaid =
    editedPaidAllowed && paidTouchedRef.current && editing && Math.abs((Number(paid) || 0) - (Number(editing.paid_amount) || 0)) > 0.004
      ? Math.max(Number(paid) || 0, 0)
      : null;
  /**
   * **نداء واحد للمدفوع** (٢٥ ديسمبر ٢٠٢٦): كان فيه نداءين — واحد للورقة والمسودة وواحد للحفظ —
   * والإصلاح اتحط في واحد منهم بس، ففاتورة نقدي ٥٠ مدفوعة اتعدّلت لـ٧٠ والمدفوع فضل ٥٠ في القاعدة
   * و٧٠ على الورقة. الرقم بيتحسب من هنا مرة واحدة، والاتنين بياخدوا نفس الناتج.
   */
  /**
   * **المدفوع المحفوظ مجمّد في مسار إعادة إدخال البنود** (٢٨ ديسمبر ٢٠٢٦): العلم لازم يكون `ref` هنا
   * لأن `computePaid` بيتنادى قبل تعريف حالة الشاشة اللي تحت (استخدام متغيّر قبل تعريفه بيرمي في
   * الرندر). بيتفتح من زرار التأكيد بس، وبيتقفل لو المستخدم عدّل المدفوع بإيده (ده بيكسب دايمًا).
   */
  const rebuildFrozen = useRef(false);
  /**
   * **التجميد ما بيتسربش لفاتورة تانية** (٢٨ ديسمبر ٢٠٢٦، مراجع الفلوس): `rebuildFrozen` بيتحط `true`
   * عند التأكيد ومفيش سطر بيرجّعه، والشاشة **ما بتتبنيش من جديد** لما تتغيّر الفاتورة — مفتاح
   * المكوّن `key={id ?? order ?? "new"}` في `NewInvoiceGate` و`id` فيه `copy ?? return_of` **من غير
   * `edit`**. يعني فتح تعديل فاتورة تانية على نفس الشاشة بيسيب التجميد شغال عليها، وفاتورة نقدي عادية
   * كانت هتتحفظ بمدفوع قديم (أو صفر على فاتورة جديدة).
   *
   * القاعدة: التجميد فعّال بس لو (١) المستخدم أكّد، (٢) إحنا فعلًا في تعديل، (٣) الفاتورة أصلًا
   * بلا بنود. وأي تغيير في `edit` بيصفّره.
   */
  const rebuildFreeze = () =>
    rebuildFrozen.current && !!edit && (editing?.invoice_items?.length ?? 0) === 0;
  const computePaid = () =>
    paidAmountOnSave({
      isReturn: isReturnType,
      editing,
      paidNow: paidFromInput({
        cashMode,
        total,
        partsTotal: paidSplit.length ? splitTotal : 0,
        typed: Math.max(Number(paidRef.current) || 0, 0),
        touched: paidTouchedRef.current,
      }),
      kind: screenKind,
      editingTotal: Number(editing?.total) || 0,
      total,
      editedPaid,
      // إعادة إدخال بنود فاتورة قديمة: المدفوع المحفوظ ما يتغيّرش إلا لو المستخدم كتبه بنفسه.
      freezePaid: rebuildFreeze(),
    });
  const paidToSave = computePaid();
  /**
   * The parts are how the paid amount was split across methods, not a second paid amount: the
   * «المدفوع» figure is the money, the parts say where it came from. When the two disagree it is said
   * on the spot — a part that silently changes nothing is the kind of quiet wrongness he cannot see.
   */
  const partsDiff = paidSplit.length ? paidPartsGap(paidSplit, Number(paidToSave) || 0) : 0;
  /**
   * **أجزاء مش مطابقة للمدفوع = مفيش حفظ** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
   *
   * التقسيم بيوصف المدفوع، فمستحيل يجمّع رقم تاني. كان بيتسجل زي ما هو: تقرير تسوية المندوب
   * (`rep-settlement` ← `cashPaid`) بيحسب «الكاش في إيد المندوب» من الأجزاء، فمندوب مدفوعه ٧٠٠
   * وأجزاؤه ١٠٠٠ كان بيتطالب بـ١٠٠٠. الحفظ بقى مقفول والرسالة تقول الرقمين والفرق، واللي بيعدّل
   * بيدخل على «دفع» ويظبطه في ثانية.
   */
  const partsMismatch = Math.abs(partsDiff) > 0.004;
  /**
   * **الأجزاء تتبع المدفوع، والمدفوع يتبع الأجزاء** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
   *
   * في المسار العادي الأجزاء هي اللي بتحكم المدفوع (`paidFromInput` بياخد `partsTotal`)، والخانة
   * بتتقفل. بس المدفوع بيتغيّر لوحده في حالتين: تعديل بند في فاتورة نقدي (القاعدة: النقدي مدفوع
   * بالكامل ⇒ المدفوع = الإجمالي الجديد) والفاتورة اللي رجعت من الطابور. ساعتها الفرق بيتحمّل على
   * **آخر جزء** (آخر طريقة دفع هي اللي بتكمّل)، والفرق السالب بيتقصّ عند صفر — لو ما كفاش، الحفظ
   * بيفضل مقفول والرسالة بتقول الفرق.
   */
  useEffect(() => {
    if (!paidSplit.length) return;
    const gap = paidPartsGap(paidSplit, Number(paidToSave) || 0);
    if (Math.abs(gap) <= 0.004) return;
    setPaidSplit((cur) => {
      if (!cur.length) return cur;
      const sum = cur.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
      const diff = round2((Number(paidToSave) || 0) - sum);
      const last = cur.length - 1;
      return cur.map((p, i) =>
        i === last ? { ...p, amount: round2(Math.max((Number(p.amount) || 0) + diff, 0)) } : p,
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paidToSave]);
  // An edit's balance already holds the invoice as it is stored, so the old effect comes out and the
  // new one goes in; a new invoice only adds its own.
  // نفس الدالة في الحالتين: فاتورة جديدة = حالة مخزّنة صفرية. المعادلة المكتوبة هنا كانت نسخة
  // تانية من نفس القاعدة، وأي فرق بينهم = «الرصيد بعد الفاتورة» يخالف أثر الحفظ (مراجعة ١٨ ديسمبر).
  const balanceAfter = balanceAfterEdit({
    balance,
    stored: editing ?? { invoice_type: null, total: 0, paid_amount: 0 },
    next: { isReturn: isReturnType, total, paid: paidToSave },
  });
  /** What the change does to the party's balance: shown next to the choice, before it is saved. */
  const balanceMove = Math.round((balanceAfter - balance) * 100) / 100;
  /** The row may only say «الرصيد زي ما هو» when this save cannot move the balance. */
  const cashNoteTrue = balanceStaysPut({ cashMode, extraPaid: 0, stored: editing ?? null });

  // Lines of the picked party's invoices, fetched only when a party is chosen (price history).
  const { data: partyItems, isFetched: partyItemsFetched } = useQuery({
    ...partyItemsQuery(selected?.id ?? ""),
    enabled: !!selected?.id,
  });
  /**
   * **فواتير الطرف من عند الطرف، مش بمسح تاريخ الشركة كله** (٢٠ ديسمبر ٢٠٢٦).
   *
   * كانت بتفلتر قايمة الفواتير كلها (١٠٧٣٢ على جهازه) في كل رندر بيتغيّر فيه العميل أو الأسعار،
   * وبتعمل نسخة جديدة لكل صف بيفلتر. النداء ده بيرجّع فواتير الطرف بس (وفيه نسخة على الجهاز
   * باسمه)، فالشاشة بتشتغل على قايمة بالمئات مش بالآلاف — والفلترة الكاملة فضلت احتياطي لما
   * النداء ما يكونش جاب حاجة.
   */
  const { data: partyOwnInvoices } = useQuery({ ...partyInvoicesQuery(selected?.id ?? ""), enabled: !!selected?.id });
  const partyInvoices = useMemo(() => {
    if (!selected || !partyItems) return [];
    const byInvoice = new Map<string, Invoice["invoice_items"]>();
    for (const it of partyItems) {
      if (!it.invoice_id) continue;
      const list = byInvoice.get(it.invoice_id);
      if (list) list.push(it);
      else byInvoice.set(it.invoice_id, [it]);
    }
    const rows = partyOwnInvoices && partyOwnInvoices.length > 0 ? partyOwnInvoices : invoices.filter((i) => i.party_id === selected.id);
    return rows.map((i) => ({ ...i, invoice_items: byInvoice.get(i.id) ?? [] }));
  }, [selected, partyItems, partyOwnInvoices, invoices]);
  const partyPrices = useMemo(
    // Both sides: a customer's last price for the item, and a supplier's last price for it too.
    () =>
      // في وضع القايمة كمان: آخر سعر للعميل بيظهر كمرجع جنب السطر، والسعر الافتراضي يفضل سعر القايمة.
      selected && (settings.pricing_mode === "party" || settings.pricing_mode === "list")
        ? lastPartyPrices(
            selected.id,
            partyInvoices,
            isPurchase ? ["purchase", "purchase_return"] : ["cash_sale", "credit_sale"],
          )
        : new Map<string, number>(),
    [selected, isPurchase, settings.pricing_mode, partyInvoices],
  );

  // Standalone returns default to the net price this party was actually charged (after line and
  // quantity-promotion discounts): a sales return goes back at what this customer paid, a purchase
  // return at what this supplier charged. Falls back to the current price when there is no history.
  const returnPrices = useMemo(
    () =>
      isReturnType && selected
        ? lastPartyNetPrices(
            selected.id,
            partyInvoices,
            isPurchase ? ["purchase"] : ["cash_sale", "credit_sale"],
          )
        : new Map<string, number>(),
    [isReturnType, selected, isPurchase, partyInvoices],
  );

  /** What this supplier last charged for each item, with the day of that invoice. */
  const supplierPurchase = useMemo(
    () =>
      isPurchase
        ? lastSupplierPurchasePrices(selected?.id, partyInvoices)
        : new Map<string, { price: number; at: string }>(),
    [isPurchase, selected?.id, partyInvoices],
  );

  /**
   * The same item bought from someone else: shown when this supplier has never sold it, named so he
   * can see whose price it is. The lookup is one item at a time and its last answer stays on the
   * device, so a second delivery is priced with no connection.
   */
  const [otherPrices, setOtherPrices] = useState<
    Record<string, { price: number; supplier: string; at: string }>
  >({});
  // Re-read when a lookup lands, so a price written on this screen is on the next render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storedPrices = useMemo(() => allStoredPurchasePrices(selected?.name ?? null), [otherPrices, selected?.name]);
  rt.mark("prices");
  const [lastPick, setLastPick] = useState<{ id: string; name: string } | null>(null);
  const { data: pickedLines, isError: pickedLinesFailed } = useQuery({
    queryKey: ["purchase_lines_pick", lastPick?.id],
    enabled: isPurchase && !!lastPick?.id,
    staleTime: 300_000,
    queryFn: async () => {
      try {
        return await fetchPurchaseLines(lastPick?.id ?? null, lastPick?.name ?? "", 50);
      } catch {
        // بلع صامت كان معناه: الفاتورة تفتح بسعر مش آخر سعر، ومحدش يقول ليه (P71).
        return [] as Awaited<ReturnType<typeof fetchPurchaseLines>>;
      }
    },
  });
  // آخر أسعار المورد ما وصلتش: نقولها مرة، واللي في الخانة يفضل من آخر مرة على الجهاز.
  const priceMissReported = useRef(false);
  useEffect(() => {
    if (!pickedLinesFailed || priceMissReported.current) return;
    priceMissReported.current = true;
    toast.warning(
      t("مش عارف آخر أسعار {s} دلوقتي — السعر اللي في الخانة من آخر مرة على الجهاز", { s: lastPick?.name ?? "" }),
    );
  }, [pickedLinesFailed, lastPick?.name]);
  useEffect(() => {
    if (!lastPick?.id || !pickedLines?.length) return;
    const line = newestPurchaseLine(pickedLines, lastPick.id, lastPick.name);
    // **السعر لكل وحدة أساس**: السطر اللي جاي من الشراء ممكن يكون بكرتونة (معامل ١٢)، والسطر هنا
    // وحدة أساس. قبل كده كان الرقم بيتاخد زي ما هو، فالتكلفة تطلع ×١٢ والربح غلط لكل بيعة بعدها.
    const factor = Number((line as { unit_factor?: number | null } | undefined)?.unit_factor) || 1;
    const price = Math.round(((Number(line?.price) || 0) / factor) * 10000) / 10000;
    if (!line || !(price > 0)) return;
    const info = { price, supplier: line.party_name ?? "", at: line.created_at };
    const before = readStoredPurchasePrice(lastPick.id, selected?.name ?? null);
    writeStoredPurchasePrice(lastPick.id, { ...info, sameSupplier: false });
    setOtherPrices((cur) => ({ ...cur, [lastPick.id]: info }));
    // The line takes the price only while it is still the price the screen put there: a number he
    // typed himself is his, and nothing on this screen overwrites it.
    setItems((cur) =>
      cur.map((it) => {
        if (it.product_id !== lastPick.id) return it;
        const shown = Number(it.price) || 0;
        const untouched = shown === 0 || (!!before && Math.abs(shown - before.price) < 0.005);
        if (!untouched) return it;
        return { ...it, price, total: lineTotal(it.qty, price, Number(it.discount) || 0) };
      }),
    );
  }, [pickedLines, lastPick]);

  // Names are lowercased once per list, and the search reads that, instead of rebuilding every name
  // on every render — twice — while he types.
  const partyIdx = useMemo(() => partyIndex(parties), [parties]);
  const partyMatches = useMemo(() => matchParties(partyIdx, partyName), [partyIdx, partyName]);
  const matched = partyMatches.rows;
  const exact = partyMatches.exact;
  // The note under the name box waits for the list, and says it is searching until it has it.
  const partyNoteHere = partyNote({ typed: partyName.trim(), exact: !!exact, matches: partyMatches.count, ready: partiesReady, missing: partyListMissing });
  // Nothing matched by name: the shop may still be in the list under the spelling he did not use.
  // Suggestions he picks from — never picked for him, because the wrong customer is money on the
  // wrong account.
  const nearParties = useMemo(
    () => (partyMatches.count === 0 && partyName.trim().length >= 3 ? nearPartyMatches(partyIdx, partyName) : []),
    [partyIdx, partyName, partyMatches.count],
  );

  const ps = productSearch.trim().toLowerCase();
  // Two rows with the same name read as one item to him. The list keeps both - each has its own
  // stock and cost - and marks them so the duplicate is seen and merged, not silently picked.
  const duplicatedNames = useMemo(() => duplicateNameKeys(products), [products]);
  /**
   * **البحث على فهرس محضّر، مش مسح لكل الأصناف مع كل حرف** (٢٠ ديسمبر ٢٠٢٦).
   *
   * الشاشة كانت بتفلتر القايمة كلها في كل حرف وترسم منها ٨ — على جهاز فيه آلاف الأصناف ده بيقفل
   * البرنامج. دلوقتي: الفهرس بيتبني مرة لما الأصناف تتغيّر، البحث بيتأخر ١٥٠ مللي، والحد الأقصى
   * `PRODUCT_SEARCH_LIMIT` نتيجة مع سطر «في نتايج أكتر».
   */
  const searchTerm = useDebouncedValue(productSearch, 150);
  const productIndex = useProductIndex(products);
  /**
   * **فهرس الصنف بالمعرّف** (٢٣ ديسمبر ٢٠٢٦، التجميد): كل سطر في الفاتورة كان بيدوّر على صنفه بـ
   * `products.find` جوه الرسم — على ٣٩٠ صنف و٢٠ سطر ده ~٧٨٠٠ مقارنة **مع كل حرف** بيتكتب في أي خانة.
   * الخريطة بتتبني مرة لما الأصناف تتغيّر، والبحث بقى O(1) للسطر.
   */
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p] as const)), [products]);
  const { rows: productMatches, more: productMore } = useMemo(
    () => searchProducts(productIndex, searchTerm, nameKey),
    [productIndex, searchTerm],
  );
  // الأصناف الموقوفة مش بتتعرض للبيع. الاسم بالظبط تحت بيفضل يلاقيها عشان تعديل فاتورة قديمة.
  const sellableMatches = useMemo(
    () => productMatches.filter((p) => !isStopped(p)),
    [productMatches],
  );
  /**
   * **الكتابة في خانة الصنف ما تستناش رسم القايمة** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٨).
   *
   * الخانة بتترسم من الحالة فورًا، وقايمة الاقتراحات بتترسم من القيمة المتأخرة — فالحرف بيظهر في
   * مكانه، والقايمة تيجي بعده بلحظة بدل ما توقف الإدخال.
   */
  const deferredMatches = useDeferredValue(sellableMatches);
  /**
   * **مكان الشيت محسوب على المساحة اللي بتتشاف** (٣٠ ديسمبر ٢٠٢٦): الكيبورد بيفتح بيقصّر الشاشة،
   * والشيت كان `relative` في تدفّق الصفحة فكان بيقع تحتها في فاتورة البيع (الأطول). المكان بقى
   * `fixed` محسوب من `visualViewport`: تحت الخانة لو فيه مساحة، وفوقها لو مفيش.
   */
  const suggestBox = useSuggestSheetStyle(searchRef, !!ps && !pick);
  /**
   * **القايمة تتزحف لحد ما تبان** (٢٩ ديسمبر ٢٠٢٦): `top-full` بتحطها تحت الخانة، والكيبورد ممكن
   * يغطيها. الزحزحة بتخليها فوق الكيبورد من غير ما نغيّر مكانها — والحل ده ما بيقدرش يخفيها.
   */
  useEffect(() => {
    if (!ps || pick || deferredMatches.length === 0) return undefined;
    const el = suggestionListRef.current;
    if (!el) return undefined;
    const t = setTimeout(() => el.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
    return () => clearTimeout(t);
  }, [ps, pick, deferredMatches.length]);
  rt.mark("search");
  // A typed name that reads the same as one item (ة/ه, ي/ى, alef forms) is that item, never a new
  // one: otherwise the invoice creates a twin and the sale is not linked to the item's cost.
  const productsMissing = useNotLoaded("products");
  const productsReady = !productsMissing;
  const itemNoteHere = itemNote({ typed: ps, ready: productsReady, missing: productsMissing });
  /**
   * **«نزّل الأصناف» في الوضع المحلي وعد بتنزيل مش موجود** (٢٩ ديسمبر ٢٠٢٦، ٤٤٠): `startWarmUp` كل
   * خطواتها بتبدأ بـ`if (isLocalOnly()) return` (`warmup.ts:110/154/172/195`)، فالدوس على الزرار ما
   * بيعملش حاجة ولا بيقول حاجة. في الوضع المحلي بقى طريق للاسترجاع من نسخة احتياطية — اللي هو
   * الحاجة الحقيقية اللي بترجّع الأصناف.
   */
  const itemsDownloadOrRestore = isLocalOnly() ? (
    <button
      type="button"
      className="text-xs font-semibold text-primary underline"
      onClick={() => void navigate({ to: "/backup" })}
    >
      {t("الاسترجاع من نسخة احتياطية")}
    </button>
  ) : (
    <DownloadNowButton what={t("الأصناف")} />
  );
  const exactProduct = ps
    ? (products.find((p) => p.name.trim().toLowerCase() === ps) ?? uniqueByName(products, ps))
    : undefined;
  // An exact code works like an exact name: typing the code and pressing Enter adds the item.
  const exactCode = ps
    ? products.find((p) => (p.code ?? "").trim().toLowerCase() === ps)
    : undefined;

  /** Adds a line for a product that does not exist yet; it is created when the invoice is saved. */
  const addNewProduct = () => {
    const name = productSearch.trim();
    if (!name) return;
    setProductSearch("");
    setItems((cur) => {
      const ex = cur.find(
        (it) => !it.product_id && it.product_name.trim().toLowerCase() === name.toLowerCase(),
      );
      if (ex)
        return cur.map((it) =>
          it === ex ? { ...it, qty: it.qty + 1, total: lineTotal(it.qty + 1, it.price, Number(it.discount) || 0) } : it,
        );
      return [
        ...cur,
        { product_id: null, product_name: name, unit: "قطعة", qty: 1, price: 0, total: 0 },
      ];
    });
    toast.success(t('هيتعمل صنف "{name}" ويتحفظ مع الفاتورة — اكتب السعر', { name }));
  };

  // قايمة أسعار العميل: هي الافتراضي في الفاتورة، وآخر سعر للعميل بيظهر جنب السطر كمرجع.
  /**
   * **قايمة العميل بتحكم حتى لو الوضع العام «سعر بيع»** (٢٥ ديسمبر ٢٠٢٦، vc277): الشرط كان
   * `settings.pricing_mode === "list"` بس، فعميل متسجل عليه قايمة «جملة» كان السطر بيطلع بسعر
   * البيع العادي — سعر غلط على العميل. القاعدة: فيه قايمة للعميل ⇒ تتطبق؛ مفيش ⇒ سعر البيع.
   */
  const partyHasList = !!(selected as { price_list_id?: string | null } | null)?.price_list_id;
  const listMode = !isPurchase && (settings.pricing_mode === "list" || partyHasList);
  // **القوايم اللي على الجهاز كمان** (٢٥ ديسمبر ٢٠٢٦، vc279): `priceListsQuery` بيرجّع المحفوظ بس،
  // فقايمة اتعملت على الجهاز ما كانتش موجودة هنا — والسطر كان يقول «مفيش قايمة أسعار للعميل ده»
  // والسعر نفسه جاي من القايمة. البانر لازم يقرا نفس المصدر اللي السعر بيقرا منه.
  const priceLists = usePriceListsWithPending();
  // قايمة العميل، وإلا الافتراضية. أسعار القايمة دي بس اللي بتتقري.
  const chosenList = useMemo(
    () =>
      listMode
        ? ((selected as { price_list_id?: string | null } | null)?.price_list_id ??
          priceLists.find((l) => l.is_default)?.id ??
          null)
        : null,
    [listMode, selected, priceLists],
  );
  const { data: listPrices = [], isFetched: listPricesFetched } = useQuery(
    priceListPricesForQuery(chosenList),
  );
  /** اسم القايمة اللي السعر بيتحسب منها — الشاشة تقول السعر جاي منين (٢٥ ديسمبر ٢٠٢٦، vc276). */
  const chosenListName = useMemo(
    () => (chosenList ? (priceLists.find((l) => l.id === chosenList)?.name ?? null) : null),
    [chosenList, priceLists],
  );
  const listPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    // حارس زيادة: السطور المفروض كلها للقايمة المختارة، وأي سطر من قايمة تانية ميتحطش.
    for (const row of listPrices)
      if (!chosenList || row.list_id === chosenList) map.set(row.product_id, Number(row.price));
    return map;
  }, [listPrices, chosenList]);

  // سعر القايمة الأول (لو الوضع «قايمة أسعار»)، وبعده آخر سعر للعميل، وبعده سعر الصنف.
  /**
   * A purchase line opens on what the item last cost from this supplier, then on the last price paid
   * for it anywhere, and only then on the item's own cost. Re-pricing every delivery by hand from
   * the last bill was the whole complaint.
   */
  const priceFor = (p: Product) => {
    // A purchase return is priced at what this supplier actually charged (net), not at the last
    // price paid, so the return keeps its own rule.
    if (isPurchase && !isReturnType) {
      const fromSupplier = supplierPurchase.get(p.id);
      if (fromSupplier) return fromSupplier.price;
      // المورد بيتبعت مع القراءة، وإلا النص بيقول «مورد تاني» على سعر المورد نفسه (٢٤ ديسمبر ٢٠٢٦).
      const fromAnyone = readStoredPurchasePrice(p.id, selected?.name ?? null);
      if (fromAnyone) return fromAnyone.price;
    }
    // A return keeps the price of the sale it returns; everything else follows the one chain:
    // the customer's list price, then what he last paid for the item, then the item's own price.
    // A zero in the list or in his history means «not set», never «free».
    return (
      returnPrices.get(p.id) ??
      openingPrice({
        listPrice: listPriceMap.get(p.id),
        lastPaid: partyPrices.get(p.id),
        itemPrice: Number(p[priceField]) || 0,
      })
    );
  };

  /**
   * The customer's price reaches the lines the moment he is chosen, and a draft filled from an order
   * gets priced at all — a customer's own order link carries no prices, so every line arrives at
   * zero. A price somebody typed is never touched; that is what `chosenLines` is for.
   */
  /**
   * **آخر سعر حطّته الشاشة بنفسها لكل سطر** (٢٤ ديسمبر ٢٠٢٦). سعر المورد مش سعر كارت الصنف، فالسطر
   * اللي جاي من سعر المورد القديم كان بيتقرا «سعر اختاره هو» وما بيتحدّثش لما المورد يتغيّر —
   * والتحسّن كان بيحصل بس لو الصنف اتضاف بعد اختيار المورد.
   */
  const autoPriceRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (editing || source) return;
    setItems((cur) =>
      repriceUntouchedLines(
        cur,
        // **سعر الوحدة اللي السطر مكتوب بيها** (٢٩ ديسمبر ٢٠٢٦): كان بيرجّع سعر الوحدة الأساس دايمًا،
        // فسطر كرتونة (معامل ١٢) سعره صفر — مسودة طلب أو صنف لسه مالوش سعر — كان بياخد سعر القطعة
        // لما العميل أو قايمة الأسعار توصل. نفس دالة الإضافة (`autoUnitPrice`) هي اللي تسعّر.
        (id, it) => {
          const p = products.find((x) => x.id === id);
          if (!p) return 0;
          return autoUnitPrice(p as never, (Number((it as { unit_factor?: number | null } | undefined)?.unit_factor) || 1) > 1);
        },
        (id) => Number(products.find((x) => x.id === id)?.[priceField]) || 0,
        (it) => chosenLines.current.has(lineKey(it)),
        (it) => autoPriceRef.current.get(lineKey(it)),
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, partyPrices, listPriceMap, products, priceField, editing, source, isPurchase, supplierPurchase]);

  // بيتسجل بعد التسعير: الرندر اللي المورد بيتغيّر فيه بيلاقي أسعار المورد القديم في السجل.
  useEffect(() => {
    const snap = new Map<string, number>();
    for (const it of items) {
      if (!it.product_id) continue;
      const p = productById.get(it.product_id);
      if (p) snap.set(lineKey(it), round2(priceFor(p)));
    }
    autoPriceRef.current = snap;
  });

  // الأمر الصوتي: الكلام بيتقرا لعميل وأصناف، وبعد ما العميل يتظبط السطور بتتحسب على قايمته.
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voicePending, setVoicePending] = useState<VoiceOrder | null>(null);
  const applyVoice = (order: VoiceOrder) => {
    if (order.customerId) {
      setPartyId(order.customerId);
      setPartyName(order.customerName ?? "");
    }
    if (!isPurchase && order.payment) setSaleKind(order.payment);
    setVoicePending(order);
  };
  useEffect(() => {
    if (!voicePending) return;
    // سعر السطر بيعتمد على العميل: لو الوضع «قايمة» أو «آخر سعر»، بنستنى بيانات العميل توصل
    // عشان السطر ما يتحسبش بسعر الصنف العادي بدل سعره الحقيقي.
    if (listMode && chosenList && !listPricesFetched) return;
    if (settings.pricing_mode === "party" && voicePending.customerId && !partyItemsFetched) return;
    const lines: InvoiceItem[] = [];
    for (const it of voicePending.items) {
      const p = products.find((x) => x.id === it.productId);
      if (!p) continue;
      const price = priceFor(p);
      lines.push({
        product_id: p.id,
        product_name: p.name,
        unit: p.unit,
        qty: it.qty,
        price,
        total: round2(price * it.qty),
        unit_factor: 1,
      });
    }
    if (lines.length) {
      setItems((cur) => {
        const next = [...cur];
        for (const line of lines) {
          const at = next.findIndex((x) => x.product_id === line.product_id);
          const existing = at >= 0 ? next[at] : undefined;
          if (existing) {
            const qty = round2(existing.qty + line.qty);
            next[at] = { ...existing, qty, total: lineTotal(qty, Number(existing.price) || 0, Number(existing.discount) || 0) };
          } else next.push(line);
        }
        return next;
      });
    }
    setVoicePending(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    voicePending,
    selected,
    listPrices,
    listPricesFetched,
    partyItemsFetched,
    listMode,
    chosenList,
  ]);

  const addProduct = useCallback(
    (p: Product) => {
      setProductSearch("");
      if (isPurchase) setLastPick({ id: p.id, name: p.name });
      setItems((cur) => {
        const ex = cur.find((it) => it.product_id === p.id);
        if (ex)
          return cur.map((it) =>
            it.product_id === p.id
              ? { ...it, qty: it.qty + 1, total: lineTotal(it.qty + 1, it.price, Number(it.discount) || 0) }
              : it,
          );
        const price = priceFor(p);
        return [
          ...cur,
          {
            product_id: p.id,
            product_name: p.name,
            unit: p.unit,
            qty: 1,
            price,
            total: price,
            unit_factor: 1,
          },
        ];
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [partyPrices, priceField, supplierPurchase, isReturnType, isPurchase],
  );

  /**
   * A line on the invoice, cleared and back in the item field.
   *
   * The screen used to need four moves for one item: pick, quantity, price, «اضف». A tap on the
   * item he typed is now the whole line — quantity 1 at the price the item opens on — and the
   * quantity and price are corrected in the row itself if they need to be.
   */
  const pushLine = (line: InvoiceItem, cap?: number) => {
    setItems((cur) => mergeAddedLine(cur, line, cap));
    setProductSearch("");
    setPick(null);
    setPickQty("");
    setPickPrice("");
    // الـref بيتفضّى مع الخانات: قيمة سطر قديم ما تتسربش للي بعده.
    pickQtyRef.current = "";
    pickPriceRef.current = "";
    // Back in the item field, keyboard up, so the next item starts typing straight away.
    searchRef.current?.focus();
  };

  /** Adds the typed line (qty/price boxes) for the picked product, or a brand-new product. */
  const addLine = () => {
    let chosen = pick;
    /**
     * **الاسم من الخانة نفسها، زي الكمية** (٢٥ ديسمبر ٢٥ ديسمبر ٢٠٢٦): مسار الكتابة الحرة كان بيفشل
     * بنمط متناوب (٥/٩) ومسار الاختيار من القايمة بينجح (٩/٩). السبب إن `productSearch` حالة بتتأخر
     * عن اللي مكتوب قدام المستخدم، و`onChange` بتعمل `setPick(null)` مع كل حرف — فأول دوسة بتحوّل
     * النص لصنف والتانية بتقرا حالة لسه ما اتزامنتش. القيمة في عنصر الإدخال هي الحقيقة.
     */
    const nameDom = ((searchRef.current as HTMLInputElement | null)?.value ?? "").trim();
    const name = nameDom || productSearch.trim();
    /**
     * **اللي مكتوب في الخانات دلوقتي، من الـref قبل الحالة** (٢٥ ديسمبر ٢٠٢٦، P0 «ضيف»):
     * القياس على باندلين: كمية ٦٠ وسعر ١٠٠ ودوسة «ضيف» ⇒ **مفيش سطر** والخانة ترجع ١. السبب إن
     * فرع «صنف واحد بالاسم» بيقرا `pickQty` من الحالة (اللي لسه ما اتعمّلتش) فبيحسبها صفر ويكتب ١
     * فوق اللي المستخدم كاتبه. الـref هو اللي بيتحدّث مع كل حرف، فالحكم عليه.
     */
    /**
     * **الرقم من الخانة نفسها لحظة الدوس** (٢٥ ديسمبر ٢٠٢٦، «ضيف» بتضيع بنمط متناوب): الحالة
     * والـref الاتنين ممكن يتأخروا عن اللي مكتوب قدام المستخدم — أي إعادة رسم بتكتب «1» في الخانة
     * (زرار المنتج بيعمل focus+select للكمية) بتغلب القيمة المكتوبة، فدوسة بتضيع واللي بعدها بتنجح.
     * القيمة المقروءة من عنصر الإدخال هي الحقيقة الوحيدة اللي مفيش بينها وبين المستخدم وسيط.
     */
    const qtyDom = Number((qtyRef.current as HTMLInputElement | null)?.value ?? "");
    const qtyTyped = Number.isFinite(qtyDom) && qtyDom > 0 ? String(qtyDom) : pickQtyRef.current !== "" ? pickQtyRef.current : pickQty;
    const priceTyped = pickPriceRef.current !== "" ? pickPriceRef.current : pickPrice;
    /**
     * **الدوسة ما تضيعش في السكوت** (٢٥ ديسمبر ٢٠٢٦): كان `return` من غير أي رسالة، فالمستخدم يدوس
     * «ضيف» وما يحصلش حاجة ويعدّها عيب. لو مفيش اسم ومفيش صنف مختار، بنقول له.
     */
    if (!name && !chosen) {
      toast.info(t("اكتب اسم الصنف أو اختاره من الليستة"));
      return;
    }
    // A name typed a letter short of an item he already has is that item. «شا» next to «شاي
    // العروسة» used to become a second item with no stock and no cost, and the sale then touched
    // nothing real. One match is offered and filled; several are left to him to pick from the list.
    const typedKey = nameKey(name);
    const near =
      !pick && typedKey.length >= 2
        ? products.filter((p) => !isStopped(p) && nameKey(p.name).startsWith(typedKey))
        : [];
    if (!pick && near.length === 1) {
      /**
       * **دوسة واحدة تضيف السطر** (٢٣ ديسمبر ٢٠٢٦، ٣٠٧): كان بيرجّع بعد ما يختار الصنف القريب
       * (ويطلع توست «اختار من القايمة»)، فالمستخدم يدوس «ضيف» تاني — والدوسة الأولى بتبان كأنها
       * ما عملتش حاجة. الاسم اللي مكتوب بيطابق صنف واحد ⇒ هو ده، ونكمّل على طول.
       */
      const only = near[0]!;
      setPick(only);
      setProductSearch(only.name);
      // ما نكتبش فوق اللي المستخدم كاتبه: القيمة الافتراضية للحالة الفاضية بس.
      if (!(parseNumber(qtyTyped) > 0)) {
        setPickQty("1");
        pickQtyRef.current = "1";
      }
      if (!(parseNumber(priceTyped) > 0)) {
        setPickPrice(String(priceFor(only)));
        pickPriceRef.current = String(priceFor(only));
      }
      chosen = only;
    }
    if (!pick && near.length > 1) {
      /**
       * **السطر تحت الخانة، مش فقاعة فوق الإجمالي** (٢٦ ديسمبر ٢٠٢٦، صور مينا): التوست كان بيقعد
       * فوق شريط «القطع · الإجمالي» ويخبّي الأرقام. التنبيه بقى سطر جوّه الشاشة تحت خانة الصنف.
       */
      setNearHint(near.length);
      return;
    }
    const qtyLive = qtyTyped;
    const priceLive = priceTyped;
    /**
     * **الكمية السالبة مش بتتحول لـ١ في صمت** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع على الباندل اللايف:
     * كتب -3 × 15 فدخل السطر ١ × 15، وكتب -10 فبقى ١ كمان، بلا أي رسالة). القاعدة هنا: الكمية
     * لازم تكون رقم موجب؛ غير كده السطر **ما يدخلش** ورسالة تقول السبب. التحويل الصامت ممنوع.
     */
    const typedQty = parseNumber(qtyLive);
    if (qtyLive.trim() !== "" && !(typedQty > 0)) {
      toast.error(t("الكمية لازم تكون أكبر من صفر — السطر ما اتضافش"));
      return;
    }
    const qty = typedQty > 0 ? typedQty : 1;
    const known = chosen && chosen.id ? chosen : (exactProduct ?? exactCode ?? null);
    if (isPurchase && known) setLastPick({ id: known.id, name: known.name });
    /**
     * **السطر ما يدخلش بسعر صفر وصنفه ليه سعر** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: سطر «ضيف» دخل
     * بسعر ٠ وصنفه ليه سعر بيع، والتطبيق سأل «فيه صنف سعره صفر. تحفظ؟»).
     *
     * السبب: خانة السعر بترجع «0» في الحالة (مش فاضية)، فالكود كان بيعتبرها «سعر كتبه المستخدم»
     * ويكتب ٠. القاعدة: **صفر مش سعر** — لو الصنف معروف وله سعر، السطر بياخده. الصفر يبقى مقصود
     * بس لما الصنف مش في القايمة ومالوش سعر أصلًا.
     */
    const typedPrice = priceLive.trim() !== "" ? Math.max(parseNumber(priceLive), 0) : 0;
    const price = typedPrice > 0 ? typedPrice : known ? priceFor(known) : 0;
    if (priceLive.trim() !== "")
      chosenLines.current.add(known ? known.id : name.trim().toLowerCase());
    // On a return, «اضف» lands on the line that is already there and stops at what is still
    // returnable of the original sale — otherwise tapping it again hands back more than was sold.
    let cap: number | undefined;
    if (source && known) {
      const left = returnable.get(known.id);
      if (left !== undefined) {
        const same = items.find((it) => it.product_id === known.id);
        cap = round2(left / (Number(same?.unit_factor) || 1));
        if ((Number(same?.qty) || 0) + qty > cap + 0.004)
          toast.warning(t("لا يمكن إرجاع أكثر من {n} من هذا الصنف", { n: formatQty(cap) }));
      }
    }
    pushLine(
      known
        ? {
            product_id: known.id,
            product_name: known.name,
            unit: known.unit,
            qty,
            price,
            total: lineTotal(qty, price),
            unit_factor: 1,
          }
        : {
            product_id: null,
            product_name: name,
            unit: "قطعة",
            qty,
            price,
            total: lineTotal(qty, price),
          },
      cap,
    );
  };

  /**
   * A tap on a suggestion fills the line, then puts him in the quantity box.
   *
   * The item and its price are known the moment he picks it, so typing them again is wasted work:
   * the name lands, the quantity arrives as 1 and selected, and the price arrives at the price this
   * item opens on. He types the real quantity over it and taps «اضف». The line is not added on the
   * tap — he asked to keep «اضف» as the moment it lands.
   */
  const onPickProduct = (p: Product) => {
    setPick(p);
    setProductSearch(p.name);
    /**
     * **الكمية اللي كتبها المستخدم بتفضل** (٢٥ ديسمبر ٢٠٢٦، المراجع: اختيار الصنف من الاقتراحات
     * كان بيرجّع الكمية ١). الاختيار بيغيّر الصنف والسعر، مش الرقم اللي اتكتب بإيده — كان بيضيع
     * عليه كل مرة يكتب الكمية الأول وبعدها يختار الصنف. الافتراضي ١ بيتحط بس لما الخانة فاضية.
     */
    const typedQty = (pickQtyRef.current ?? "").trim();
    const keepQty = parseNumber(typedQty) > 0;
    setPickQty(keepQty ? typedQty : "1");
    setPickPrice(String(priceFor(p)));
    // نفس القيمة في الـref: الحساب بيقرا منه، ولازم يبقى متزامن مع الخانة.
    pickQtyRef.current = keepQty ? typedQty : "1";
    pickPriceRef.current = String(priceFor(p));
    // The quantity, with the number pad up. A 1 he never typed is selected so one digit replaces it;
    // a number he typed stays as it is, so he does not retype it.
    requestAnimationFrame(() => {
      qtyRef.current?.focus();
      if (!keepQty) qtyRef.current?.select();
    });
  };
  const onEnterAdd = (e: { key: string; preventDefault: () => void }) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addLine();
    }
  };
  /** Android keyboards fire a form submit from the IME action button, not an Enter keydown. */
  const onPickerSubmit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    addLine();
  };
  /** Imports the lines of an older invoice into this draft (the customer may differ). */
  const importFrom = async (inv: { id: string }) => {
    // The sheet closes **after** the lines arrive. It used to close first and the catch returned in
    // silence, so a failed fetch looked like a dead button: the sheet vanished and nothing was added.
    // Now a failure keeps the sheet open and says what happened.
    // The list is headers-only, so the picked invoice's lines are fetched here.
    let full: Invoice;
    try {
      full = (await qc.fetchQuery(invoiceQuery(inv.id))) as Invoice;
    } catch (e) {
      toast.error(
        isNetworkFailure(e)
          ? t("ما قدرتش أجيب بنود الفاتورة دي — مشكلة في الاتصال. جرّب تاني، الفاتورة زي ما هي.")
          : t("ما قدرتش أجيب بنود الفاتورة دي. جرّب تاني، الفاتورة زي ما هي."),
        { duration: 8000 },
      );
      return;
    }
    if (!full) {
      toast.error(t("الفاتورة دي مش موجودة على الجهاز — افتحها الأول وبعدين استورد منها."), { duration: 8000 });
      return;
    }
    setImportOpen(false);
    setItems((cur) => {
      const next = [...cur];
      for (const li of full.invoice_items ?? []) {
        // **الدمج بوحدة واحدة بس** (١٩ ديسمبر ٢٠٢٦): كان بيدمج بمجرد تطابق الصنف ويجمع العدد الخام،
        // فسطر ١ قطعة + سطر ١ كرتونة (١٢) كانوا يبقوا «٢ قطعة / ٢٠ ج.م» بدل ١٣ قطعة مكافئة و١٣٠ ج.م،
        // والـ١٢٠ المدفوعة تضيع. الأصح إن السطرين يفضلوا منفصلين لما الوحدة مختلفة.
        const sameUnit = (it: { unit_factor?: unknown }) =>
          (Number(it.unit_factor) || 1) === (Number(li.unit_factor) || 1);
        const ex = li.product_id
          ? next.find((it) => it.product_id === li.product_id && sameUnit(it))
          : next.find(
              (it) =>
                !it.product_id &&
                it.product_name.trim().toLowerCase() === li.product_name.trim().toLowerCase() &&
                sameUnit(it),
            );
        if (ex) {
          const i = next.indexOf(ex);
          // **رقم واحد للكمية** (١٩ ديسمبر ٢٠٢٦): كان الكمية بتتحفظ `round2(...)` (٠٫٣٧٥ → ٠٫٣٨)
          // والإجمالي بيتحسب من المجموع قبل التقريب (٣٧٫٥٠) — رقمين لنفس الكمية على نفس السطر.
          // دلوقتي الكمية بتتخزن بـ٣ خانات والإجمالي بيتحسب من نفس القيمة دي بالحرف.
          const qty = Math.round((Number(ex.qty) + Number(li.qty)) * 1000) / 1000;
          next[i] = {
            ...ex,
            qty,
            total: lineTotal(qty, ex.price, Number(ex.discount) || 0),
          };
        } else {
          next.push({
            product_id: li.product_id,
            product_name: li.product_name,
            unit: li.unit,
            qty: Number(li.qty),
            price: Number(li.price),
            discount: Number(li.discount) || 0,
            unit_factor: Number(li.unit_factor) || 1,
            total: lineTotal(Number(li.qty), Number(li.price), Number(li.discount) || 0),
          });
        }
      }
      return next;
    });
    if (!partyName.trim() && full.party_name) {
      setPartyName(full.party_name);
      setPartyId(full.party_id ?? null);
    }
    toast.success(t("استُوردت أصناف الفاتورة {n}", { n: invoiceNo(full.number) }));
  };

  const handleScan = useCallback(
    (code: string) => {
      setScanning(false);
      const match = products.find(
        (p) => (p.code ?? "").trim().toLowerCase() === code.trim().toLowerCase(),
      );
      if (match) {
        addProduct(match);
        toast.success(t("أُضيف: {name}", { name: match.name }));
      } else toast.error(t("مفيش صنف بالباركود ده: {code}", { code: code }));
    },
    [products, addProduct],
  );

  const setQty = (idx: number, qty: number) => {
    /**
     * **الكمية السالبة بتترفض بصوت** (٢٦ ديسمبر ٢٠٢٦، قائمة العيوب: «كمية سالبة في فاتورة بيع
     * بتتحول لـ١ بصمت»). `applyQtyWrite` بترجع السطر زي ما هو لأي كمية ≤ ٠، فالسطر الجديد اللي
     * بدايته ١ كان بيفضل **١** — يعني الرقم اللي المستخدم كتبه اتغيّر من غير ما حد يقول له.
     * مفيش تحويل ومفيش تجاهل صامت: رسالة، والسطر ما بيتغيّرش.
     */
    if (!(qty > 0)) {
      toast.warning(t("الكمية لازم تكون أكبر من صفر"));
      return;
    }
    const cur = items[idx];
    const max = source && cur?.product_id ? returnable.get(cur.product_id) : undefined;
    let maxLine: number | undefined;
    if (max !== undefined) {
      // returnable is in base units; compare in the line's own unit.
      const factor = Number(cur?.unit_factor) || 1;
      maxLine = max / factor;
      if (qty > maxLine) {
        toast.warning(t("لا يمكن إرجاع أكثر من {n} من هذا الصنف", { n: formatQty(maxLine) }));
        qty = maxLine;
      }
    }
    // نفس الحساب اللي الحفظ بيستخدمه: `applyQtyWrite` — دالة واحدة، فالسطر على الشاشة واللي بيتحفظ
    // مستحيل يختلفوا (٢٤ ديسمبر ٢٠٢٦).
    setItems((list) => list.map((it, i) => (i === idx ? applyQtyWrite(it, qty, maxLine) : it)));
  };
  const setDisc = (idx: number, d: number) =>
    setItems((cur) =>
      cur.map((it, i) =>
        i === idx
          ? {
              ...it,
              discount: Math.min(Math.max(d, 0), 100),
              total: lineTotal(it.qty, it.price, d),
              promo_id: null,
              promo_name: null,
              promo_kind: null,
              promo_discount: 0,
            }
          : it,
      ),
    );
  /** Switches a line between the base unit and the second unit (carton), adjusting the price. */
  /**
   * السعر اللي الوحدة دي بتفرضه على السطر (سعر الكارت/سلسلة الشراء)، من غير أي تعديل يدوي.
   * بيتقارن بسعر السطر عشان نعرف: المستخدم كتب السعر بنفسه ولا لأ.
   */
  /**
   * **سعر الكرتونة لما العميل ليه قايمة** (٢٩ ديسمبر ٢٠٢٦، قرار مينا): سعر القايمة × معامل الوحدة،
   * مش سعر الكرتونة المعلن. قايمة ١٥ × ١٢ = ١٨٠ قصاد كرتونة معلنة ٢٤٠ — والـ٦٠ دي فلوس العميل.
   * بترجّع `null` لما مفيش قايمة، وساعتها السعر المعلن هو اللي يمشي.
   */
  const listCartonPrice = (prod: { id: string; unit2_factor?: number | null }): number | null => {
    const listed = Number(listPriceMap.get(prod.id)) || 0;
    if (!(listed > 0)) return null;
    return round2(listed * (Number(prod.unit2_factor) || 1));
  };
  const autoUnitPrice = (
    prod: { id: string; unit2_factor?: number | null; unit2_price?: number | null } & Record<string, unknown>,
    second: boolean,
  ): number => {
    if (!second) return round2(priceFor(prod as never));
    const factor = Number(prod.unit2_factor) || 1;
    if (isPurchase) return round2(priceFor(prod as never) * factor);
    const listed = listCartonPrice(prod);
    if (listed !== null) return listed;
    return Number(prod.unit2_price) > 0 ? Number(prod.unit2_price) : round2(priceFor(prod as never) * factor);
  };
  /**
   * تبديل وحدة السطر. **مفيش تعديل صامت على رقم كتبه المستخدم** (١٩ ديسمبر ٢٠٢٦):
   * - الضغط على الوحدة المفعّلة أصلًا ما بيعملش حاجة (كان بينادي نفس المعالج، فبيرجّع سعر الكارت
   *   ويكتب فوق السعر اللي المستخدم كتبه بإيده: سطر ٢ قطعة عدّله لـ٨٠ = ١٦٠ ← ضغطة «قطعة» = ١٩٠).
   * - لو السعر اتعدّل يدويًا، تبديل الوحدة بيسأل الأول.
   * - الكمية بتتحوّل بوحدة الأساس من غير round-trip، ولو مش بتتقسم بدقة بنرفض بدل ما نقرّب.
   */
  const setUnit = (idx: number, second: boolean) => {
    const it = items[idx];
    if (!it?.product_id) return;
    const prod = productById.get(it.product_id);
    if (!prod || !hasUnit2(prod)) return;
    const fromFactor = Number(it.unit_factor) || 1;
    const toFactor = second ? Number(prod.unit2_factor) || 1 : 1;
    // **الوحدة المفعّلة أصلًا: مفيش أي تغيير.**
    if (fromFactor === toFactor) return;
    // الكمية: الحقيقة بوحدة الأساس، والقرار هنا — رفض بدل تقريب في السكوت.
    const moved = unitSwitchQty({ qty: Number(it.qty) || 0, fromFactor, toFactor });
    if (!moved.exact) {
      toast.error(t("الكمية مش بتتقسم على الوحدة دي بالظبط — السطر فاضل بوحدته"));
      return;
    }
    const apply = () => applyUnit(idx, second);
    // السعر المكتوب بإيد المستخدم ما يتغيّرش من غير إذنه. **سطر المرتجع مالوش «سعر وحدة»**:
    // سعره متولّد من الفاتورة الأصلية، فتبديل وحدته ما بيسألش — بيعيد حساب نفس القيمة.
    const auto = isReturnType
      ? unitSwitchPrice({
          price: Number(it.price) || 0,
          fromFactor,
          toFactor,
          isReturn: true,
          isPurchase,
          basePrice: priceFor(prod),
          cartonPrice: Number(prod.unit2_price) || 0,
          listPrice: Number(listPriceMap.get(prod.id)) || 0,
        })
      : autoUnitPrice(prod as never, fromFactor > 1);
    if (Math.abs((Number(it.price) || 0) - auto) >= 0.005) {
      toast(t("السعر اتعدّل بإيدك — أغيّره لسعر الوحدة الجديدة؟"), {
        action: { label: t("غيّر السعر"), onClick: apply },
      });
      return;
    }
    apply();
  };
  const applyUnit = (idx: number, second: boolean) => {
    const it = items[idx];
    if (!it?.product_id) return;
    const prod = productById.get(it.product_id);
    if (!prod || !hasUnit2(prod)) return;
    // **الكمية بتتحوّل مع الوحدة**: كانت بتفضل زي ما هي، فسطر ٢ قطعة × ٩٥ = ١٩٠ بعد دوسة
    // «كرتونة (١٢)» كان ٢ كرتونة × ١٬١٤٠ = ٢٬٢٨٠ والمخزون يتخصم ٢٤ بدل ٢ — ضغطة واحدة تضاعف
    // الفاتورة (١٨ ديسمبر ٢٠٢٦). الكمية بتتحوّل بالمعامل، والكسر بيتقرّب ٣ خانات.
    const from = Number(it.unit_factor) || 1;
    if (second) {
      const factor = Number(prod.unit2_factor) || 1;
      // **التكلفة المجمّدة بتتحوّل مع الوحدة**: كانت بتفضل تكلفة الوحدة القديمة، والسيرفر بياخد
      // `unit_cost` من الموبايل زي ما هو — فبيع ٢ كرتونة (تكلفة ٥٤٠) والتحويل لعلبة كان يجمّد
      // ٥٤٠ على علبة، ومرتجع كامل يطلع «ربح» ١٢٬٧٢٠ بدل ٨٤٠ (١٨ ديسمبر ٢٠٢٦).
      const unitCostNow = Number((it as { unit_cost?: number | null }).unit_cost) || 0;
      /**
       * **سطر المرتجع بيتسعّر من الفاتورة الأصلية، مش من كارت الصنف** (١٩ ديسمبر ٢٠٢٦).
       *
       * الكمية كانت بتتحوّل والسعر يفضل سعر الكرتونة: مرتجع ١٢ قطعة × ٥٠ = ٦٠٠، دوسة «كرتونة (١٢)»
       * بقى ١ × ٧٢٠ = **٧٢٠** — نفس الكمية ونفس الأصل، و١٢٠ ج على العميل. القاعدة موجودة ومتستة في
       * `unitSwitchPrice` من زمان، بس الشاشة كانت بتنادي `unitSwitchQty` بس.
       *
       * وفي الشراء السعر من سلسلة الشراء بس: `unit2_price` سعر **بيع** الكرتونة.
       */
      const switched = unitSwitchLine({
        qty: Number(it.qty) || 0,
        price: Number(it.price) || 0,
        unitCost: unitCostNow,
        fromFactor: from,
        toFactor: factor,
        isReturn: isReturnType,
        isPurchase,
        basePrice: priceFor(prod),
        cartonPrice: Number(prod.unit2_price) || 0,
        listPrice: Number(listPriceMap.get(prod.id)) || 0,
      });
      const price = switched.price;
      const cost = switched.unitCost;
      const qty = switched.qty;
      setItems((cur) =>
        cur.map((x, i) =>
          i === idx
            ? {
                ...x,
                unit: prod.unit2_name as string,
                unit_factor: factor,
                qty,
                unit_cost: cost,
                price,
                total: lineTotal(qty, price, Number(x.discount) || 0),
              }
            : x,
        ),
      );
    } else {
      // نفس الدالة في الاتجاه التاني: مرتجع كرتونة ← قطع بيرجّع سعر القطعة الأصلي (٦٠٠ ÷ ١٢ = ٥٠).
      const back = unitSwitchLine({
        qty: Number(it.qty) || 0,
        price: Number(it.price) || 0,
        unitCost: Number((it as { unit_cost?: number | null }).unit_cost) || 0,
        fromFactor: from,
        toFactor: 1,
        isReturn: isReturnType,
        isPurchase,
        basePrice: priceFor(prod),
        cartonPrice: Number(prod.unit2_price) || 0,
        listPrice: Number(listPriceMap.get(prod.id)) || 0,
      });
      const price = back.price;
      const qty = back.qty;
      // نفس التحويل في الاتجاه التاني: كرتونة ← علبة بتقسم التكلفة على المعامل.
      const cost2 = back.unitCost;
      setItems((cur) =>
        cur.map((x, i) =>
          i === idx
            ? {
                ...x,
                unit: prod.unit,
                unit_factor: 1,
                qty,
                unit_cost: cost2,
                price,
                total: lineTotal(qty, price, Number(x.discount) || 0),
              }
            : x,
        ),
      );
    }
  };
  // السعر بيتقرّب خانتين **لحظة الإدخال**: عمود السعر في القاعدة numeric بخانتين، فلو خزّنّا 10.005
  // الشاشة تقول 20.01 والسيرفر يحفظ 20.02 — رقم ظاهر ورقم محفوظ مختلفين على نفس السطر.
  const setPrice = (idx: number, price: number) => {
    /**
     * **السعر اللي بيتكتب بالإيد بيتسجّل إنه اختاره هو** (٢٨ ديسمبر ٢٠٢٦، مينا: «عدلت السعر وطلع
     * بالسعر الموجود في كارت الصنف»). `chosenLines` كانت بتتضاف عند تحميل فاتورة قديمة وعند إضافة صنف
     * بالاسم بس، فسطر عدّلت سعره كان بيتحمي بالصدفة (سعره بقى مختلف عن سعر الكارت). أي إعادة تسعير
     * بعد كده — `repriceUntouchedLines` في الإفكت اللي بيعتمد على `products` — تلاقيه «متسعّر تلقائي»
     * وترجّعه لسعر الكارت. التسجيل هنا، عند الإدخال اليدوي بس؛ التسعير التلقائي ما بيعدّيش من هنا.
     */
    const line = items[idx];
    if (line) chosenLines.current.add(lineKey(line));
    setItems((cur) => cur.map((it, i) => (i === idx ? applyPriceWrite(it, price) : it)));
  };
  /**
   * **الكتابة في خانة رقم ما بتبنيش الشاشة كلها مع كل حرف** (٢١ ديسمبر ٢٠٢٦، مينا: «تجميل أثناء كتابة
   * فاتورة» وهو بيكتب في خانة السعر). الخانة بتحتفظ بالنص اللي بيكتبه فورًا (ده جوه `NumberField`)،
   * والرقم بيوصل لبنود الفاتورة **بعد ٢٥٠ مللي من آخر حرف** أو عند الخروج من الخانة — فالإجماليات
   * بتتحدّث بعد ما يخلص، مش ١١ مرة في الثانية.
   */
  const itemWriteTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const itemWriteValues = useRef(new Map<string, number>());
  /** الحفظ اللي مستني الرندر الجاي بعد تطبيق الكتابات المعلّقة (vc270). */
  const pendingSave = useRef(false);
  const saveGate = useRef(createSaveGate());
  const scheduleItemWrite = (key: string, value: number, apply: (n: number) => void) => {
    itemWriteValues.current.set(key, value);
    const timers = itemWriteTimers.current;
    const prev = timers.get(key);
    if (prev) clearTimeout(prev);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        const latest = itemWriteValues.current.get(key);
        if (latest !== undefined) apply(latest);
      }, 250),
    );
  };
  const flushItemWrite = (key: string, apply: (n: number) => void) => {
    const timers = itemWriteTimers.current;
    const prev = timers.get(key);
    if (prev) {
      clearTimeout(prev);
      timers.delete(key);
    }
    const latest = itemWriteValues.current.get(key);
    if (latest !== undefined) {
      itemWriteValues.current.delete(key);
      apply(latest);
    }
  };
  /**
   * قبل أي حفظ: اللي اتكتب وما وصلش للبنود بيتطبق فورًا.
   *
   * **بترجّع القائمة بعد الكتابات** (٢٤ ديسمبر ٢٠٢٦، vc270): `setQty`/`setPrice` تحديث حالة
   * غير متزامن، فالحفظ كان بيكمّل بـ`items` من رندر قديم — مرتجع ١ قطعة كان بيتحفظ ٥. القائمة
   * الراجعة بتتحسب بنفس `applyQtyWrite`/`applyPriceWrite` ونفس سقف المرتجع.
   */
  const flushAllItemWrites = () => {
    const pending = new Map(itemWriteValues.current);
    for (const key of pending.keys()) {
      const timer = itemWriteTimers.current.get(key);
      if (timer) clearTimeout(timer);
      itemWriteTimers.current.delete(key);
      itemWriteValues.current.delete(key);
    }
    if (pending.size === 0) return items;
    // الشاشة تتحدّث برضه (وبنفس التحذير)، والحفظ بياخد القائمة المحسوبة تحت.
    for (const [key, value] of pending) {
      const [kind, rawIdx] = key.split(":");
      const idx = Number(rawIdx);
      if (kind === "qty") setQty(idx, value);
      else if (kind === "price") setPrice(idx, value);
    }
    return applyPendingItemWrites(items, pending, (line) => {
      const max = source && line?.product_id ? returnable.get(line.product_id) : undefined;
      if (max === undefined) return undefined;
      return max / (Number(line?.unit_factor) || 1);
    });
  };

  /** تطبيق السعر + تحذير «أقل من سعر الشراء» — مرة واحدة بعد ما يخلص كتابة، مش مع كل حرف. */
  const applyPrice = (idx: number, v: number) => {
    setPrice(idx, v);
    const it = items[idx];
    if (!it) return;
    const warn = priceVsCost(v, liveLineCost(it, costByProduct), Number(it.discount) || 0);
    if (warn) {
      toast.warning(
        t("سعر بيع الصنف أقل من أو يساوي آخر سعر للشراء ({v0})", { v0: moneyWithCurrency(warn.cost, settings) }),
        { id: "price-below-cost", duration: 2000 },
      );
    }
  };

  // What each item costs per base unit, so a line sold by the carton is measured against the carton.
  // After a network failure (not a refusal by the server), keep the invoice on the device under the
  // same key. Returns true when it was parked.
  const keepFailedSave = async (e: unknown): Promise<boolean> => {
    const a = lastAttempt.current;
    if (!a || editing) return false;
    // نفس السؤال اللي الشاشة بتسأله في كل مكان تاني، من مكان واحد: `isNetworkFailure` بتعرف
    // `AbortError("connection lost")` (كود ٢٠ القديم) والجهاز الأوفلاين. النسخة اللي كانت مكتوبة
    // هنا بالإيد كانت بتقرا كود ٢٠ كأنه رد سيرفر، ورسالتها مفيهاش «connection» ولا «lost» — ففاتورة
    // الرابط قطعها كانت بتترمي كأنها مرفوضة بدل ما تتحفظ على الجهاز وتتبعت لوحدها (٢٠ ديسمبر ٢٠٢٦).
    if (!isNetworkFailure(e)) return false;
    const uid = await currentUserId();
    if (!uid) return false;
    enqueueInvoice(uid, a.payload, a.items, Date.now(), saveKey.current);
    beforeLeaveSaved();
    /**
     * **ما نطيرش على القايمة** (٢٩ ديسمبر ٢٠٢٦، ٤٤٦): الفاتورة اتركنت على الجهاز بنفس `saveKey`،
     * فالشاشة تفضل مكانها والزرار يقول «تم الحفظ». دوسة تانية بنفس المفتاح ما بتعملش مستند تاني.
     */
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2_000);
    return true;
  };

  // ---- The tool row under the totals ------------------------------------------------
  // Seven small tools, in his order, each doing its own job. Nothing here blocks a sale: a tool that
  // cannot do its thing says so and leaves the invoice exactly as it was.
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  /**
   * **«دفع» على فاتورة فاضية ما يفتحش نافذة دفع** (٢٣ ديسمبر ٢٠٢٦): الزرار كان بيفتح نافذة بإجمالي
   * صفر وبيطلب بيانات دفع على لا حاجة. الدفع ليه معنى بعد ما يبقى فيه بند واحد على الأقل.
   */
  /**
   * **سبب منع الحفظ، مكتوب تحت زرار الحفظ** (٢٥ ديسمبر ٢٥ ٢٠٢٦، المراجع: صنف + «دفع» + «حفظ» من
   * غير عميل ⇒ مفيش أي رسالة، والفاتورة ما اتسجلتش، وبعدها ظهر برومبت المسودة). التوست كان بيطلع
   * والنافذة مفتوحة فوقه، فالمستخدم ما شافوش وحسب إنه سجّل. السبب بقى سطر ثابت جوه النافذة جنب
   * زرار الحفظ، وبيختفي أول ما الشرط يتحقق.
   */
  const saveBlockerHere = (() => {
    if (items.length === 0) return t("ضيف صنف واحد على الأقل");
    if (!noParty && !partyId && !partyName.trim())
      return isPurchase
        ? t("اختار «شراء بدون مورد»، أو اكتب اسم المورد")
        : t("اختار «بيع سريع بدون عميل»، أو اكتب اسم العميل");
    return null;
  })();
  const openPay = () => {
    if (items.length === 0) {
      toast.error(t("ضيف صنف واحد على الأقل قبل الدفع"));
      return;
    }
    setPayOpen(true);
  };
  /**
   * **تأكيد النسخ جوّه الشاشة، مش توست** (٢٣ ديسمبر ٢٠٢٦): التوست كان بيقع فوق «بيع سريع بدون
   * عميل» ويغطيه. السطر ده بيظهر تحت خانة العميل — مكان الحاجة اللي هو محتاج يعملها بعد النسخ —
   * وبيختفي لوحده.
   */
  const [copiedLines, setCopiedLines] = useState(false);
  // بيختفي لوحده بعد ٦ ثواني، أو أول ما يكتب اسم العميل (الحاجة اللي السطر بيطلبها اتعملت).
  useEffect(() => {
    if (!copiedLines) return;
    const timer = setTimeout(() => setCopiedLines(false), 6000);
    return () => clearTimeout(timer);
  }, [copiedLines]);
  const [calcOpen, setCalcOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  /**
   * **الأدوات في نافذة، والشريط رجع صفّين** (٢٣ ديسمبر ٢٠٢٦).
   *
   * الشريط السفلي في الفاتورة كان تلات صفوف (الإجمالي + الحفظ والأيقونات + صف الأدوات السبعة)
   * وارتفاعه **٢٠٦px من ٧٢٠** (٢٨٫٦٪ من الشاشة) — على أهم شاشة في البرنامج. الأدوات السبعة
   * (حاسبة · طباعة · PDF · ملحوظة · استعلام سعر · نسخ لفاتورة) بقت جوه نافذة بزرار «أدوات» في
   * نفس صف الأيقونات، والشريط نزل صف كامل. كل أداة لسه ضغطة واحدة، ومفيش وظيفة اتشالت.
   */
  const [toolsOpen, setToolsOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupProductId, setLookupProductId] = useState<string | null>(null);
  /** The line he tapped: تعديل / حذف / إلغاء, the way he does it on his old app. */
  const [rowMenu, setRowMenu] = useState<number | null>(null);
  const [rowEdit, setRowEdit] = useState(false);
  const [rowQty, setRowQty] = useState("");
  const [rowPrice, setRowPrice] = useState("");
  const [lookupSearched, setLookupSearched] = useState(false);
  /**
   * The purchase history lives on the invoice lines, and the invoice list in memory is headers only:
   * the lines of the last 90 days are fetched on demand. The lookup used to read the headers, so it
   * answered «مفيش مشتريات» for every item. It now asks for the lines as soon as the box opens.
   */
  const lookupWords = useMemo(() => nameKey(lookupQuery).split(" ").filter(Boolean), [lookupQuery]);
  /**
   * One item at a time. The box used to pull every purchase invoice with its lines, and on his
   * restored history (ten thousand invoices, sixty thousand lines) that never came back: the modal
   * sat on «يتم تحميل فواتير الشراء». Nothing is fetched until an item is chosen, then only that
   * item's supplier lines, capped at two hundred.
   */
  const {
    data: lookupLines,
    isLoading: lookupLoading,
    isError: lookupFailed,
  } = useQuery({
    queryKey: ["purchase_lines", lookupProductId, lookupWords.join(" ")],
    enabled: lookupSearched && (!!lookupProductId || lookupWords.join(" ").length >= 2),
    staleTime: 60_000,
    queryFn: () => fetchPurchaseLines(lookupProductId, lookupQuery),
  });

  /**
   * The number the paper carries, taken before the invoice is saved.
   *
   * A sheet that goes to a customer with «مسودة» where the number should be is a sheet he cannot
   * hand over. The number comes from the block the server reserved for this device, it is kept, and
   * the save that follows uses the same one - a paper with one number and a record with another is
   * worse than no paper at all.
   */
  const paperNumber = (): string | null => {
    if (editing) return editing.number ?? null;
    const uid = storedUserId();
    const me = (qc.getQueryData(teamQuery().queryKey) as { me?: { rep_code?: string | null } } | undefined)?.me;
    /**
     * **مفيش فاتورة بلا رقم لأن صف الفريق مش محمّل** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: ٢٢ فاتورة في
     * أسبوع بلا رقم).
     *
     * الشرط كان `if (!uid || !me) return null;` — و`me` بييجي من قراءة الفريق، والوضع المحلي مالوش
     * سيرفر يجيب منه الفريق، فالصف ما بيوصلش أبدًا ⇒ الورقة تطلع «مسودة» والمستند يتسجل بلا رقم.
     * `takeInvoiceNumber` أصلًا بتدّي رقم محلي (`L-CS-00001`) لما مفيش بلوك، فمش محتاجة `me` —
     * محتاجة `rep_code` بس لو موجود.
     */
    if (!uid) return null;
    const repCode = me?.rep_code ?? null;
    const wanted = (noParty ? "cash_sale" : type) as InvoiceType;
    if (!numberRef.current || numberRef.current.key !== saveKey.current || numberRef.current.type !== wanted) {
      const taken = takeInvoiceNumber(uid, wanted, repCode);
      numberRef.current = taken ? { key: saveKey.current, number: taken, type: wanted } : null;
    }
    return numberRef.current?.number ?? null;
  };

  /** What is on the form right now, shaped like a saved invoice, so print and PDF can read it. */
  const draftInvoice = (): Invoice =>
    ({
      id: editing?.id ?? "draft",
      number: editing?.number ?? paperNumber(),
      // A draft has to print with the name it will be saved under: «فاتورة بيع» not an empty label.
      // **النوع المحوّل هو اللي بيتحفظ** (٢٥ ديسمبر ٢٠٢٦): `kind` الخام فضل `purchase`، فالشاشة
      // كانت تترسم كأنها بيع والحفظ يبعت شراء ⇒ رفض من السيرفر. اللي على الشاشة هو اللي بيتحفظ.
      invoice_type: effectiveKind === "sale" ? (cashSale ? "cash_sale" : "credit_sale") : effectiveKind,
      // الفورم ممكن يكون لسه ما اتملاش بالطرف (الفاتورة وصلت بعد الرندر): بنحتفظ بطرف الفاتورة
      // نفسها بدل ما الحفظ يمسحه. (٢٠ ديسمبر ٢٠٢٦)
      party_id: partyId ?? editing?.party_id ?? null,
      party_name: noParty ? null : partyName.trim() || editing?.party_name || null,
      party_phone: null,
      subtotal,
      discount: discountValue,
      extra_charges: extraLines.length ? extraLines : null,
      extra_total: extraTotal,
      total,
      // The figure the save writes, not the form's: an edit whose paid amount he changed prints
      // the amount he typed, so the sheet and the invoice cannot disagree.
      paid_amount: paidToSave,
      notes: notes.trim() || null,
      stock_applied: false,
      created_at: editing?.created_at ?? new Date().toISOString(),
    }) as Invoice;

  /**
   * Paper and PDF read the screen, not the books. On an edited invoice that is only honest if he
   * knows it: the sheet would carry figures that are not saved yet.
   */
  const unsavedPrintOk = async () => {
    if (!editing || !dirty) return true;
    return askConfirm({
      message: t("فيه تعديلات مش محفوظة — الورق هيطلع باللي على الشاشة، مش باللي محفوظ. تكمل؟"),
      confirmLabel: t("اطبع"),
      cancelLabel: t("رجوع"),
    });
  };

  /**
   * The account lines for the sheet of the form on screen: the party's balance read from the server
   * now, plus this invoice. Offline, or when the read comes from the copy on the device, there is no
   * number (a wrong «حساب سابق» is money) and the sheet says «الرصيد غير متاح» instead of dropping the line.
   */
  const draftBalance = async (inv: Invoice): Promise<InvoiceBalance | undefined | null> => {
    const side: "customer" | "supplier" = isPurchase ? "supplier" : "customer";
    // A customer typed on this invoice: he is created when the invoice is saved, so he has no history
    // yet and his account starts at zero. This used to print «الرصيد غير متاح» (Mena, 14 Dec 2026).
    if (!inv.party_id) {
      /**
       * **اسم مكتوب بالإيد مش معناه «الحساب السابق صفر»** (٢٢ ديسمبر ٢٠٢٦): الورق كان بيطبع «الحساب
       * السابق ٠٫٠٠» كرقم مؤكد لفاتورة باسم مكتوب من غير اختيار من القايمة — ولو الاسم ده لعميل
       * موجود وعليه فلوس، الورقة اللي بتتسلّم للعميل بتقول معليهوش حاجة.
       *
       * بنحاول نلاقيه بالاسم الأول (نفس توحيد الحروف العربي)، ولو لقيته بنستخدم رصيده الحقيقي.
       */
      const typed = normalizeArabicName(String(inv.party_name ?? "").trim());
      const match = typed ? parties.find((p) => normalizeArabicName(String(p.name ?? "").trim()) === typed) ?? null : null;
      if (match) {
        const [hisInvoices, hisPayments] = await Promise.all([
          qc.ensureQueryData(partyInvoicesQuery(match.id)).catch(() => null),
          qc.ensureQueryData(partyPaymentsQuery(match.id)).catch(() => null),
        ]);
        const known = paperAccountFor({
          invoice: inv,
          partyType: side,
          openingBalance: openingForPaper(match.opening_balance, readPendingOpenings(storedUserId() ?? "").get(match.id)),
          invoices: hisInvoices ?? [],
          payments: hisPayments ?? [],
        });
        if (known) return known;
      }
      // اسم جديد فعلًا: مفيش تاريخ، ومفيش رقم يتطبع. «—» مش صفر.
      return null;
    }
    // The party's own rows on the device — his invoices and his receipts — whatever the company-wide
    // balance list is doing. «حساب سابق» needs his history, not every customer's balance.
    const party = parties.find((p) => p.id === inv.party_id) ?? null;
    const [savedInvs, savedPays] = await Promise.all([
      qc.ensureQueryData(partyInvoicesQuery(inv.party_id)).catch(() => null),
      qc.ensureQueryData(partyPaymentsQuery(inv.party_id)).catch(() => null),
    ]);
    // **الطابور فوق القوايم**: فاتورة أو سند لسه ما اترفعش بيتحسبوا في «الحساب السابق» زي ما
    // هيبقوا بعد المزامنة بالحرف. من غيرهم الورق بيطلع ناقص، والعميل بيشوف رقمين لنفس الحساب.
    // **قراءة من الكاش بس** (مش اشتراك): الشاشة ما بتفتحش تنزيل ولا بتستنى قايمة.
    const cachedAll = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? [];
    const queuedInvoices = pendingAsInvoices(pendingQueueForDraft);
    /**
     * **التكرار بالمعرّف بـ`Set`، مش `findIndex`** (٢٤ ديسمبر ٢٠٢٦): القايمة كلها (١٠٧٣٤ فاتورة)
     * كانت بتتقارن كل صف بكل صف — O(n²) جوّه الحفظ نفسه، وده جزء من التجميد. نفس النتيجة، O(n).
     */
    const seenIds = new Set<string>();
    const invs = savedInvs
      ? [...savedInvs, ...[...cachedAll, ...queuedInvoices].filter((i) => i.party_id === inv.party_id)].filter((x) => {
          const id = String((x as { id?: string })?.id ?? "");
          if (!id) return true;
          if (seenIds.has(id)) return false;
          seenIds.add(id);
          return true;
        })
      : savedInvs;
    /**
     * **الورق بياخد اتحاد سندات الطرف وقايمة الشركة** (٢٧ ديسمبر ٢٠٢٦، فاتورة 16720 لمحمود فؤاد).
     *
     * كان: `[...payments, ...devicePayments]` بس — قايمة الشركة، و`savedPays` (سندات الطرف نفسه اللي
     * الشاشة بتقراها فوق) **متجاهلة** (`void savedPays`). قايمة الشركة على جهاز مينا بتوصل مبتورة
     * أحيانًا، فسند ٥٫٠٠ واحد منها كان بيسقط والحساب السابق المطبوع يطلع ٧٨٠٫٠٢ بدل ٧٧٥٫٠٢.
     * القاعدة: اتحاد بالـid — `paperPaymentsFor`، نفس اللي الكشف وصفحة الفاتورة بيستخدموه.
     * `null` (مفيش أي مصدر) معناها «مش عارف»، مش صفر.
     */
    const companyPays = [...payments, ...devicePayments].filter((p) => p.party_id === inv.party_id);
    const pays = paperPaymentsFor(savedPays, companyPays, true);
    const paysKnown = pays;
    const nothingAboutHim =
      !party ||
      !invs ||
      !paysKnown ||
      (invs.length === 0 && isNotLoaded("invoices"));
    if (!nothingAboutHim) {
      const bal = paperAccountFor({
        invoice: inv,
        partyType: side,
        openingBalance: openingForPaper(party.opening_balance, readPendingOpenings(storedUserId() ?? "").get(party.id)),
        invoices: invs,
        payments: paysKnown,
      });
      if (bal) {
        const asOf = copyAsOf(["party_balances", "invoices", "payments", "customers", "suppliers"]);
        return asOf ? { ...bal, asOf } : bal;
      }
    }
    // The device has nothing about this party: the sheet would print «الرصيد غير متاح» where the
    // customer's account belongs, and a sheet with a hole in it is worse than a sheet he chose to print.
    return (await askConfirm({
      message: isPurchase
      ? t("الرصيد السابق مش محفوظ على الجهاز — الورقة هتطلع بـ «الرصيد غير متاح» بدل حساب المورد. تطبع كده؟")
      : t("الرصيد السابق مش محفوظ على الجهاز — الورقة هتطلع بـ «الرصيد غير متاح» بدل حساب العميل. تطبع كده؟"),
      confirmLabel: t("اطبع"),
      cancelLabel: t("رجوع"),
    }))
      ? undefined
      : null;
  };

  /**
   * **بلوك الحساب اللي الفاتورة بتخزنه وقت الحفظ** (٢٨ ديسمبر ٢٠٢٦).
   *
   * نفس حساب الورق (`paperAccountFor`) من نفس مصادر الجهاز، مرة واحدة قبل الكتابة — وبعد كده كل
   * مخرج بيقرا المخزّن (الشاشة · حراري · A4/PDF · واتساب) — رقم واحد على كل ورقة.
   *
   * `null` معناه «حساب الطرف مش معروف على الجهاز» — وما بنخزّنش صفر مكان اللي مش معروف، لأن الصفر
   * المطبوع رقم كدب. وفاتورة باسم مكتوب من غير صف عميل مالهاش بلوك: السيرفر بيعمل العميل ويحسب
   * رصيده الحقيقي. ومفيش أي كتابة على فاتورة قديمة — الفواتير القديمة تفضل تتحسب زي ما هي.
   */
  const saveTimeBlock = async (inv: Invoice): Promise<ReturnType<typeof blockForSave>> => {
    if (!inv.party_id) return null;
    const side: "customer" | "supplier" = isPurchase ? "supplier" : "customer";
    const party = parties.find((p) => p.id === inv.party_id) ?? null;
    // صف الطرف مش على الجهاز: افتتاحيته فلوس، وما بيتفترضش صفر.
    if (!party) return null;
    const [savedInvs, savedPays] = await Promise.all([
      qc.ensureQueryData(partyInvoicesQuery(inv.party_id)).catch(() => null),
      qc.ensureQueryData(partyPaymentsQuery(inv.party_id)).catch(() => null),
    ]);
    const cachedAll = qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? [];
    const queuedInvoices = pendingAsInvoices(pendingQueueForDraft);
    const seenIds = new Set<string>();
    const invs = savedInvs
      ? [...savedInvs, ...[...cachedAll, ...queuedInvoices].filter((i) => i.party_id === inv.party_id)].filter((x) => {
          const id = String((x as { id?: string })?.id ?? "");
          if (!id) return true;
          if (seenIds.has(id)) return false;
          seenIds.add(id);
          return true;
        })
      : savedInvs;
    const companyPays = [...payments, ...devicePayments].filter((p) => p.party_id === inv.party_id);
    const pays = paperPaymentsFor(savedPays, companyPays, true);
    if (!invs || !pays) return null;
    return blockForSave({
      invoice: inv,
      partyType: side,
      openingBalance: openingForPaper(party.opening_balance, readPendingOpenings(storedUserId() ?? "").get(party.id)),
      invoices: invs,
      payments: pays,
    });
  };

  const doPrint = async () => {
    if (items.length === 0) {
      toast.error(t("ضيف صنف واحد على الأقل"));
      return;
    }
    /**
     * **المدفوع أكبر من الإجمالي مسموح** (٢٥ ديسمبر ٢٠٢٦): قرار مينا ١٠ ديسمبر ٢:٢١ م — «ايوة» لما
     * اتأكد منه إن خانة المدفوع تقبل أكبر من إجمالي الفاتورة والزيادة تتخصم من الحساب السابق، و«وزيها
     * في المبيعات». والرفض اللي كان هنا (٢٣ ديسمبر) كان عنده رجع تاني بعد ما اتصلح، ومينا شاف فلوس
     * بتضيع منه بسببه. الحفظ بيمشي، و`invoiceBalance` بتحسب الزيادة كـ`overpaid` على رصيد الطرف.
     */
    if (!(await unsavedPrintOk())) return;
    try {
      const inv = draftInvoice();
      // A sheet with no number is one he cannot hand to a customer: worth one question, never a
      // silent «مسودة» on paper that leaves the shop.
      if (!inv.number) { toast.error(t("الفاتورة من غير رقم — مش هتطبع. جرّب تحفظها تاني.")); return; }
      const bal = await draftBalance(inv);
      if (bal === null) return;
      // الورق من إعداد الجهاز، مش "a4" ثابت: الفاتورة الجديدة كانت بتتطبع بتصميم A4 على رول حراري
      // (أعمدة ٣١٦px على ورقة ٢٧٢px، والفلوس `nowrap` فبتخرج من الكادر).
      const printed = await printDocPages(invoicePagesHtml(inv, items, settings, bal), { text: invoiceText(inv, settings, bal) });
      // The sheet carries this number: if the server later refuses it, the change must be visible.
      const paperUid = storedUserId();
      if (printed && paperUid) markPrinted(paperUid, inv.number);
    } catch {
      toast.error(t("تعذر فتح الطباعة — اقفل الشاشة وافتحها تاني"));
    }
  };

  const doPdf = async () => {
    if (items.length === 0) {
      toast.error(t("ضيف صنف واحد على الأقل"));
      return;
    }
    if (!(await unsavedPrintOk())) return;
    try {
      const inv = draftInvoice();
      if (!inv.number) { toast.error(t("الفاتورة من غير رقم — مش هتطبع. جرّب تحفظها تاني.")); return; }
      const bal = await draftBalance(inv);
      if (bal === null) return;
      const { file } = await sharePdf(
        invoiceHtml(inv, items, settings, bal, "a4"),
        t("فاتورة-{v0}.pdf", { v0: invoiceNo(inv.number) || t("جديدة") }),
        "a4",
      );
      if ((await shareOrDownloadFile(file)) === "downloaded")
        toast.success(t("تم تنزيل ملف الفاتورة"));
      const paperUid = storedUserId();
      if (paperUid) markPrinted(paperUid, inv.number);
    } catch {
      toast.error(t("تعذر إنشاء ملف الفاتورة — جرّب تاني"));
    }
  };

  /**
   * The same goods on a fresh invoice: the lines stay, the customer, the paid amount and the note are
   * the old invoice's business. A saved invoice is copied through its own id, so nothing is invented.
   */
  const copyLines = () => {
    if (items.length === 0) {
      // Nothing typed yet: pick the invoice to copy from a list of headers instead of guessing.
      setCopySearch("");
      setCopyOpen(true);
      return;
    }
    if (editing) {
      navigate({ to: "/new-invoice", search: { type: kind, copy: editing.id } });
      return;
    }
    setItems((list) => list.map((it) => ({ ...it })));
    setPartyId(null);
    setPartyName("");
    setPaid(0);
    setDiscountAmount(0);
    setDiscountPercent(0);
    setDiscountMode("amount");
    setExtras([]);
    setNotes("");
    saveKey.current =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setCopiedLines(true);
  };

  /**
   * Every time he bought what he typed, from supplier invoices only: the sale invoice in front of him
   * is where the question is asked, and the answer is what the item cost him, from whom, and when.
   * Newest first, and the date reads the way it does on the paper: dd-mm-yyyy.
   */
  const purchaseRows = useMemo(() => {
    const rows: Array<{ party: string; when: string; date: string; price: number }> = [];
    if (!lookupLines) return rows;
    for (const it of lookupLines) {
      const stored = nameKey(it.product_name ?? "");
      const sameItem = !!lookupProductId && it.product_id === lookupProductId;
      // Every word he typed appears in the stored name, in any order: a restored line says
      // «كبد وقوانص البسمة» where his item says «البسمة كبد وقوانص».
      const sameName = lookupWords.length > 0 && lookupWords.every((w) => stored.includes(w));
      if (!sameItem && !sameName) continue;
      // التاريخ بتوقيت القاهرة زي كل شاشة وورقة في البرنامج (`cairoDay`)، مش بتوقيت الموبايل:
      // فاتورة شراء الساعة ٢٣:٣٠ كانت بتظهر هنا بيوم وباقي البرنامج بيوم تاني.
      const date = cairoDay(it.created_at).split("-").reverse().join("-");
      rows.push({ party: it.party_name ?? "", when: it.created_at, date, price: it.price });
    }
    return rows.sort((a, b) => (a.when < b.when ? 1 : -1));
  }, [lookupLines, lookupProductId, lookupWords]);

  /**
   * The item the lookup is about, so an item with no supplier invoice still answers with the price
   * recorded on the item itself. Matched the way his restored names are written: spacing, hamza
   * forms, ة/ه and ى/ي do not make two names different.
   */
  const lookupItem = useMemo(() => {
    if (lookupProductId) return products.find((p) => p.id === lookupProductId) ?? null;
    const q = nameKey(lookupQuery);
    if (!q) return null;
    return (
      products.find((p) => nameKey(p.name) === q) ??
      products.find((p) => nameKey(p.name).includes(q)) ??
      null
    );
  }, [lookupProductId, lookupQuery, products]);

  /** His own items, two letters in: the picker he asked for instead of typing a name blind. */
  const lookupMatches = useMemo(() => {
    const words = nameKey(lookupQuery).split(" ").filter(Boolean);
    if (words.join(" ").length < 2) return [] as Product[];
    return products
      .filter((p) => {
        if (isStopped(p)) return false;
        const key = nameKey(p.name);
        return key.includes(words.join(" ")) || words.every((w) => key.includes(w));
      })
      .slice(0, 8);
  }, [lookupQuery, products]);

  /**
   * **الحفظ اللي بياخد وقت بيقول إنه شغال** (٢٠ ديسمبر ٢٠٢٦): زرار «جارٍ الحفظ...» لوحده ما بيفرقش
   * بين ثانية ووقفة. بعد ٣ ثواني بيظهر سطر بيقول إنه لسه بيتحفظ — والزرار مقفول بلون باهت.
   */
  const [slowSave, setSlowSave] = useState(false);
  useEffect(() => {
    if (!saving) {
      setSlowSave(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlowSave(true), 3_000);
    return () => clearTimeout(timer);
  }, [saving]);

  /** الحفظ أعاد نفسه مرة واحدة بعد بوابة الكتابات المعلّقة (منع التكرار اللانهائي). */
  const saveResumed = useRef(false);
  const saveInner = async () => {
    stockTrace("save:enter", { editing: !!editing });
    // **`save:enter` قبل أي شرط** (٢٥ ديسمبر ٢٠٢٦): التتبع كان بيتسجل بعد الحفظ بس، فمش عارفين
    // إذا كان مسار الحفظ وصل هنا أصلًا وبأي `order`. المدخل ده بيجاوب السؤال ده من أول سطر.
    orderTrace("save:enter", { order: order ?? null, editing: !!editing, hasOrderRow: !!orderRows });
      /**
       * **تقسيم وقت الحفظ** (٢٦ ديسمبر ٢٠٢٦، شكوى مينا: «الحفظ بياخد حوالي خمس ثواني»).
       *
       * `timed("save", ...)` بيسجّل الإجمالي بس، فمفيش طريقة نعرف الخمس ثواني فين. هنا كل مرحلة
       * بتسجّل الفرق بينها وبين اللي قبلها في نفس سجل التتبع (`?trace=order`) — قياس بس، مفيش
       * أي تغيير في السلوك ولا في الأرقام.
       */
      let markAt = performance.now();
      const mark = (name: string) => {
        const at = performance.now();
        orderTrace("save:ms", { step: name, ms: Math.round(at - markAt) });
        markAt = at;
      };
    /**
     * **الحفظ بيقرا البنود بعد الكتابات المعلّقة، من رندر جديد** (٢٤ ديسمبر ٢٠٢٦، vc270): رقم
     * اتكتب في الخانة وداس «حفظ» قبل الـ٢٥٠ مللي كان بيتحفظ بالرقم القديم. بنطبّق الكتابات، وبنستنى
     * الرندر اللي بعدها ونكمّل منه — عشان **كل** الأرقام (البنود، الإجمالي، الخصم، المدفوع) تتحسب
     * من نفس القائمة. اللي نادى الحفظ بيفضل مستني: الحفظ ما بيرجعش قبل ما يخلص فعلاً.
     */
    if (saveGate.current.pending) {
      await saveGate.current.open();
      /**
       * **ما نرجعش في السكوت** (٢٩ ديسمبر ٢٠٢٦، المراجع: فاتورة نقدي بصنف واحد وخصم، دوس حفظ،
       * مفيش فاتورة ومفيش أي رسالة). السطر ده كان `return` بعد ما يستنى الكتابة المعلّقة: الحفظ
       * ما بيكملش، والمستخدم ما يشوفش حاجة — يفتكر إنه اتحفظ.
       *
       * دلوقتي: بعد ما الكتابة تخلص، الحفظ بيعيد نفسه مرة واحدة من رندر جديد (وده كان المقصود
       * من البوابة أصلًا). لو لسه معلّق بعد المحاولة، بتطلع رسالة واضحة بدل السكوت.
       */
      if (!saveResumed.current) {
        saveResumed.current = true;
        try {
          return await saveInner();
        } finally {
          saveResumed.current = false;
        }
      }
      toast.error(t("فيه كتابة لسه بتخلص — دوس حفظ تاني"));
      stockTrace("save:return", { line: 2970 });
      return;
    }
    const itemsAtSave = flushAllItemWrites();
    if (itemsAtSave !== items) {
      const gate = saveGate.current.open();
      pendingSave.current = true;
      setItems(itemsAtSave);
      /**
       * **سقف انتظار على البوابة** (٢٨ ديسمبر ٢٠٢٦): لو الإفكت ما جاش لأي سبب (رندر اتلغى، حوار
       * اتقفل، مكوّن اترسم من جديد)، الحفظ ما يقفش للأبد. بعد ٢ ثانية بنفرّج اللي مستني — والحفظ
       * بيكمّل في نفس النداء بالبنود اللي على الشاشة. المستند أهم من أحدث ميكرو-تعديل في خانة.
       */
      let forced = false;
      const watchdog = setTimeout(() => {
        forced = true;
        const releaseWaiting = saveGate.current.resume();
        releaseWaiting?.();
      }, 2000);
      await gate;
      clearTimeout(watchdog);
      // الإفكت لسه ما خدش الحفظ (المؤقّت هو اللي فرّج): نكمّل هنا بدل ما نسيب الحفظ للفاضي.
      if (!forced) return;
      pendingSave.current = false;
    }
    /**
     * **الحفظ بياخد القائمة اللي الكتابات المعلّقة اتطبّقت عليها** (٢٨ ديسمبر ٢٠٢٦، مينا: «عدلت السعر
     * في الفاتورة طلعت بنفس السعر الموجود في كارت الصنف»).
     *
     * `flushAllItemWrites()` بترجّع القائمة اللي فيها السعر اللي اتكتب في آخر ٢٥٠ مللي. ولو الرندر ما
     * جاش في ثانيتين، الـwatchdog بيفرّج الحفظ — والكود كان بيكمّل بـ`items` بتاعة الرندر **القديم**،
     * يعني السعر اللي المستخدم كتبه بيتشال في السكوت. مصدر واحد للبنود من هنا لآخر الحفظ.
     */
    const saveItems = itemsAtSave;
    /**
     * **المدفوع اللي بيتحفظ هو اللي مكتوب في الخانة دلوقتي** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦): الحفظ كان
     * بيقرا `paid` من الرندر اللي قبله (لأن الكتابة بتتسلّم مع الخروج من الحقل ودوسة الحفظ بتيجي
     * معاها)، ففاتورة ٢٤ دفع منها ١٠ كانت بتتحفظ ٢٤. الرقم بيتقرا من الـref لحظة الحفظ.
     */
    const paidLive = Math.max(Number(paidRef.current) || 0, 0);
    /**
     * **`editingTotal` هنا كمان** (٢٥ ديسمبر ٢٠٢٦): الرقم اللي بيتحفظ فعلًا هو اللي بيطلع من النداء ده،
     * والنداء التاني (سطر ~١٤٤٩) بيروح للورقة والمسودة. أول ما الإصلاح اتحط في التاني بس، القياس
     * على vc294 طلّع فاتورة نقدي ٥٠ مدفوعة ٥٠ اتعدّلت لـ٧٠ ⇒ المدفوع فضل ٥٠. **مصدر واحد للرقم،
     * والاتنين لازم يشوفوا الإجمالي القديم.**
     */
    // نفس الدالة بالحرف اللي بتحسب `paidToSave` — مصدر واحد للرقم.
    const paidSaveNow = computePaid();
    /**
     * **الحارس الأخير**: أي مسار حفظ (زرار، حوار دفع، Enter) بيتوقف لو الفاتورة ناقصة. الزرار
     * مقفول، وده بيقفل المسار حتى لو حاجة نادت `save` من مكان تاني.
     */
    if (editIncomplete) {
      toast.error(
        editGate.why === "items"
          ? t("بنود الفاتورة مش على الجهاز — اضغط «أدخل بنود الفاتورة دي» وأكد، وبعدها احفظ.")
          : t("الفاتورة لسه بتتقرا — الحفظ مقفول لحد ما تكتمل"),
      );
      stockTrace("save:return", { line: 3014 });
      return;
    }
    /**
     * **نقدي من غير عميل: تدفعها كاملة أو تختار عميل** (٢٥ ديسمبر ٢٠٢٦): الباقي على فاتورة بلا
     * طرف ماكانش بيتحسب في أي رصيد — رقم على شاشة الفاتورة وبس.
     */
    const cashGate = cashWithoutPartyRefusal({
      invoiceType: type,
      hasParty: !!partyId,
      total,
      paid: paidSaveNow,
    });
    if (cashGate) {
      toast.error(t(cashGate));
      stockTrace("save:return", { line: 3028 });
      return;
    }
    savedOk.current = false;
    // The split of methods after this edit, worked out once: undefined means the paid amount did not
    // move, so the stored split stays as it is.
    let editedParts: ReturnType<typeof partsAfterPaidChange>;
    /**
     * **التعديل ممنوع على فاتورة عليها مرتجع** (٣٠ ديسمبر ٢٠٢٦): السيرفر بيرفضها، والزر بيتخفي —
     * بس الشاشة كانت بتعتمد على قايمة المرتجعات اللي على الجهاز. أوفلاين (أو فتح الشاشة من رابط)
     * التعديل كان بيتحفظ محليًا ويتبعت، والسيرفر يرفضه، فيضيع بعد ما صاحبه افتكره اتحفظ.
     */
    if (editing && returnsOfInvoice([...invoices, ...queuedForEdit], editing.id) > 0) {
      toast.error(t("الفاتورة دي عليها مرتجع — ما تتعدلش. امسح المرتجع الأول أو اعمل مرتجع تصحيحي"));
      stockTrace("save:return", { line: 3030 });
      return;
    }
    if (saveItems.length === 0) {
      toast.error(t("ضيف صنف واحد على الأقل"));
      stockTrace("save:return", { line: 3036 });
      return;
    }
    // A standalone purchase return has no original invoice to take a price from, so a line whose
    // price fell through to zero would be saved as a real, wrong number. The question is Mena's
    // (stop the save, or accept zero), so this sits behind a flag that is off.
    if (REQUIRE_RETURN_PRICE && isReturnType && !source && !editing) {
      const missing = firstLineMissingPrice(saveItems);
      if (missing) {
        toast.error(t("الصنف {name} مالوش سعر — اكتب السعر", { name: missing }));
        stockTrace("save:return", { line: 3045 });
        return;
      }
    }
    const name = partyName.trim();
    /**
     * **مستند آجل بلا حساب ممنوع** (٢٠ ديسمبر ٢٠٢٦): خانة الاسم بتحط `party_id` بس لو النص مطابق
     * حرفيًا لاسم طرف موجود، فأي كتابة بإيد كانت بتتحفظ باسم بلا حساب — والفلوس تختفي من كشفه.
     * دلوقتي: مطابق ⇒ ناخده، مش مطابق ⇒ نسأل ونضيفه، وما نكملش من غيره.
     */
    let savePartyId: string | null = exact?.id ?? partyId ?? null;
    {
      const who = resolveSaveParty({ noParty, partyId: savePartyId, name, parties });
      if (who.kind === "empty") {
        // **الرسالة تقول الحل، مش الأمر** (٢٤ ديسمبر ٢٠٢٦): «اكتب اسم العميل الأول» كانت بتسأل
        // حاجة، والشاشة نفسها فيها خيار تاني (بيع سريع بدون عميل). الرسالة بقت بتقول الاتنين.
        toast.error(
          isPurchase
            ? t("اختار «شراء بدون مورد»، أو اكتب اسم المورد")
            : t("اختار «بيع سريع بدون عميل»، أو اكتب اسم العميل"),
        );
        stockTrace("save:return", { line: 3065 });
        return;
      }
      if (who.kind === "missing") {
        /**
         * **النص بالمصري الصح** (٢٣ ديسمبر ٢٠٢٦، ٣٢٠): «قايمة عميل» و«قايمة موردي المورد» كانتا
         * بتطلع من تركيب `{word}` في جملة واحدة. الجملة بقت كاملة لكل نوع، والزرار «ضيفه وكمّل».
         */
        const add = await askConfirm({
          message: isPurchase
            ? t("«{name}» مش في قايمة الموردين اللي على الجهاز. أضيفه كمورد جديد وأكمّل الحفظ؟", { name })
            : t("«{name}» مش في قايمة العملاء اللي على الجهاز. أضيفه كعميل جديد وأكمّل الحفظ؟", { name }),
          confirmLabel: t("ضيفه وكمّل"),
          cancelLabel: t("رجوع"),
        });
        if (!add) {
          // ما ترجعش من غير رسالة: صفحة ساكنة من غير توست معناها «اتحفظت» في دماغ المستخدم.
          toast.warning(t("الفاتورة ما اتحفظتش — الاسم مش في القايمة ومحدش اتضاف"));
          stockTrace("save:return", { line: 3082 });
          return;
        }
        /**
         * **الطابور بيعمل الصف بمعرّف بيديه هو** (`upsertParty(kind, null, payload, clientId)` بيعمل
         * `insert({ id: clientId })`)، والمعرّف ده هو اللي بنكتبه في الفاتورة. ما بنولّدش معرّف
         * بإيدينا: `id` غير فاضي في نفس المسار معناه **تعديل** صف مش موجود.
         */
        const partyKind = isPurchase ? "suppliers" : "customers";
        await writeOrQueue({
          op: "party",
          args: { kind: partyKind, id: null, payload: { name } as never },
        });
        const uid = storedUserId();
        const parked = uid ? readWrites(uid) : [];
        const landedId =
          [...parked]
            .reverse()
            .find((w) => w.op === "party" && (w.args.payload as { name?: string } | undefined)?.name === name)?.clientId ?? null;
        // الطابور ممكن يكون بعت الصف ومسحه في نفس اللحظة: بنسأل القايمة نفسها قبل ما نقول «مش عارف».
        const foundId = landedId
          ?? (await qc
              .fetchQuery(partiesQuery(partyKind))
              .then((rows) => rows.find((p) => p.name.trim().toLowerCase() === name.toLowerCase())?.id ?? null)
              .catch(() => null));
        if (!foundId) {
          // ما نكملش بمعرّف مخترع: الفاتورة تتكتب بحساب غلط أسوأ من إنها ما تتكتبش.
          toast.error(isPurchase ? t("المورد اتضاف على الجهاز بس لسه ما اتسجلش — جرّب تحفظ تاني بعد لحظة") : t("العميل اتضاف على الجهاز بس لسه ما اتسجلش — جرّب تحفظ تاني بعد لحظة"));
          stockTrace("save:return", { line: 3109 });
          return;
        }
        savePartyId = foundId;
        setPartyId(foundId);
        void qc.invalidateQueries({ queryKey: [partyKind] });
      } else if (who.id) {
        savePartyId = who.id;
      }
    }
    if (!discountPct && discount > subtotal) {
      toast.error(t("الخصم أكبر من إجمالي الفاتورة"));
      stockTrace("save:return", { line: 3120 });
      return;
    }
    // Changing نقدي/آجل rewrites the paid amount, so a paid figure already above the total would be
    // thrown away with the switch. One line tells him what to do first instead of losing the money.
    if (
      kindSwitchBlocked({
        stored: storedKindOf(editing ?? null, Number(editing?.total) || 0),
        kind: screenKind,
        paid: Number(paidToSave) || 0,
        total,
      })
    ) {
      toast.error(
        t("المدفوع أكبر من إجمالي الفاتورة — اقفل المدفوع الأول وبعدين غيّر النوع"),
      );
      stockTrace("save:return", { line: 3135 });
      return;
    }
    if (saveItems.some((it) => !(it.qty > 0))) {
      toast.error(t("الكمية لازم تكون أكبر من صفر"));
      stockTrace("save:return", { line: 3139 });
      return;
    }
    // A free line the promotion added by itself is not a price he forgot to type: asking about it
    // on every invoice with a bonus made him confirm something he never chose.
    if (saveItems.some((it) => !(it.price > 0) && it.promo_kind !== "bonus")) {
      if (!(await askConfirm({ message: t("فيه صنف سعره صفر. تحفظ الفاتورة كده؟"), confirmLabel: t("احفظ"), cancelLabel: t("رجوع") }))) {
        // **ما اتحفظش — وقولها** (١٩ ديسمبر ٢٠٢٦): الرجوع الصامت بيخلّي المستخدم فاكر إنه حفظ.
        toast.error(t("ما اتحفظش — فيه صنف سعره صفر"));
        stockTrace("save:return", { line: 3147 });
        return;
      }
    }
    /**
     * **عرض السعر مش بيحرّك مخزون** (١٩ ديسمبر ٢٠٢٦): `isSale` بتشمل `isQuote` (عشان التسعير)، فالفحص
     * ده كان بيشتغل على عرض السعر كمان: عرض ٢٠ كرتونة والمخزون ٥ كان بيطلع حوار «الكمية أكبر من
     * المتوفر — تكمل؟». ولو الحوار اتقفل، `save` بترجع **من غير أي رسالة** — الصفحة تفضل مكانها،
     * مفيش توست، ومفيش عرض سعر على السيرفر ولا على الجهاز. ده فقد شغل مستخدم من غير تفسير.
     *
     * عرض السعر وعد بسعر، مش صرف من الرف — الفحص للبيع والمرتجع بس.
     */
    if ((isSale && !isQuote) || type === "purchase_return") {
      // Stock of the warehouse this invoice draws from, not the company total: a carton in the
      // main store is no help to a rep selling from a vehicle that has none.
      const wid = warehouseId || mainWarehouse?.id || "";
      const have = (pid: string) => {
        const row = wid
          ? stockRows.find((r) => r.product_id === pid && r.warehouse_id === wid)
          : undefined;
        const base = wid
          ? Number(row?.qty ?? 0)
          : Number(products.find((p) => p.id === pid)?.qty ?? 0);
        // Editing: this invoice's own earlier deduction in the same warehouse is already out of stock.
        const own =
          editing && (editing.warehouse_id ?? mainWarehouse?.id ?? "") === wid
            ? (editing.invoice_items ?? [])
                .filter((x) => x.product_id === pid)
                .reduce((sum, x) => sum + Number(x.qty) * (Number(x.unit_factor) || 1), 0)
            : 0;
        return base + own;
      };
      const need = new Map<string, number>();
      for (const it of saveItems)
        if (it.product_id)
          need.set(
            it.product_id,
            (need.get(it.product_id) ?? 0) + it.qty * (Number(it.unit_factor) || 1),
          );
      // Only an item that actually had stock can run short of it. A merchant who does not record his
      // purchases sells from zero every day, and a question on every invoice is a warning he has to
      // click through each time - not a check that helps him. A zero here means "never received", so
      // the sale goes through quietly.
      const short = [...need.entries()].filter(([pid, n]) => {
        if (!products.some((p) => p.id === pid)) return false;
        const available = have(pid);
        return available > 0.0001 && n > available + 0.0001;
      });
      if (
        short.length &&
        !(await askConfirm({
          message: t("الكمية أكبر من المتوفر في المخزون لـ {n} صنف. تكمل؟", { n: String(short.length) }),
          confirmLabel: t("احفظ"),
          cancelLabel: t("رجوع"),
        }))
      ) {
        toast.error(t("ما اتحفظش — الكمية أكبر من المتوفر في المخزون"));
        stockTrace("save:return", { line: 3203 });
        return;
      }
    }
    // A return without its original invoice is a manager-only action (the server enforces it too).
    if (isReturnType && !source && !editing && !isAdmin) {
      toast.error(
        t(
          "مرتجع بدون الفاتورة الأصلية يحتاج المالك أو المدير — ابدأ المرتجع من شاشة الفاتورة الأصلية",
        ),
      );
      stockTrace("save:return", { line: 3213 });
      return;
    }
    let queuedUid: string | null = null;
    let creditOverride: { name: string; projected: number; limit: number } | null = null;
    if (!isQuote && type === "credit_sale" && selected) {
      // Nothing about this sale is asked of the server before it is saved. The limit and the balance
      // are the ones the device already holds for this customer: a rep's screen hides them, and a
      // customer whose limit is not on the device is not questioned at all — the invoice is saved
      // and the server's own figure is picked up in the background afterwards.
      const limit = Number(selected.credit_limit);
      const current = balance;
      if (limit > 0 && balancesMissing) {
        // **الرصيد مش على الجهاز: ما نقارنش بصفر.** صفر معناها «ما عليهوش حاجة» وهو ممكن يكون عليه
        // ١٠٠٠، فالتنبيه بيسكت تمامًا والبضاعة بتخرج فوق الحد (١٨ ديسمبر ٢٠٢٦). بنقول إن الرصيد مش
        // معروف ونسأله، بدل ما نسكت أو نخترع رقم.
        if (
          !(await askConfirm({
            message: t("رصيد {name} مش معروف على الجهاز — مش قادرين نتأكد إن الفاتورة دي هتعدّي حد الائتمان ({limit}). تكمل؟", {
              name: selected.name,
              limit: moneyWithCurrency(limit, settings),
            }),
            confirmLabel: t("احفظ"),
            cancelLabel: t("رجوع"),
          }))
        ) {
          toast.error(isPurchase ? t("ما اتحفظش — رصيد المورد مش معروف على الجهاز") : t("ما اتحفظش — رصيد العميل مش معروف على الجهاز"));
          stockTrace("save:return", { line: 3239 });
          return;
        }
      } else if (limit > 0) {
        const projected = current + (total - paidNow);
        if (projected > limit + 0.004) {
          if (
            !(await askConfirm({
              message: t("تنبيه: {name} سيتجاوز حد الائتمان ({limit}). رصيده بعد الفاتورة: {proj}. تكمل؟", {
                name: selected.name,
                limit: moneyWithCurrency(limit, settings),
                proj: moneyWithCurrency(projected, settings),
              }),
              confirmLabel: t("احفظ"),
              cancelLabel: t("رجوع"),
            }))
          ) {
            toast.error(t("ما اتحفظش — الفاتورة هتعدّي حد الائتمان"));
            stockTrace("save:return", { line: 3256 });
            return;
          }
          creditOverride = { name: selected.name, projected, limit };
        }
      }
    }
    setSaving(true);
    // **الحفظ شغال** (٣٠ ديسمبر ٢٠٢٦): تعمير البنود في الخلفية بيستنى لحد ما يخلص بدل ما يزاحمه.
    markSaveInFlight(true);
    try {
      if (isQuote) {
        const quoteOutcome = await writeOrQueue({
          op: "quotation",
          args: {
            // Opening a saved quotation in the quote form edits it in place instead of making a copy.
            ...(quote ? { id: quote } : {}),
            party_id: savePartyId,
            party_name: name,
            party_phone: selected?.phone ?? null,
            items: saveItems.map((it) => ({
              ...it,
              total: lineTotal(it.qty, it.price, Number(it.discount) || 0),
            })),
            discount: discountValue,
            extra_charges: extraLines.map((e) => ({ ...e, name: e.name || "مصاريف إضافية" })),
            total,
            notes: notes.trim() || null,
          },
        });
        await qc.invalidateQueries({ queryKey: ["quotations"] });
        /**
         * **«تم الحفظ» ما تتقالش قبل ما السجل يبقى مقروء** (٢٣ ديسمبر ٢٠٢٦، ٣٢١): التوست كان بيطلع
         * والقايمة تقول «مفيش عروض أسعار» — والحالة تتساب «متسخة» فتنط نافذة «تحفظ التغييرات؟» بعد
         * الحفظ بكسر من الثانية. هنا: الحالة بتتقفل الأول (زي مسار الفاتورة)، والتوست بعده.
         */
        beforeLeaveSaved();
        toast.success(
          quoteOutcome === "queued"
            ? t("اتحفظ على الجهاز — هتلاقيه في قايمة عروض الأسعار")
            : quote
              ? t("تم تعديل عرض السعر")
              : t("تم حفظ عرض السعر"),
        );
        navigate({ to: "/quotations" });
        stockTrace("save:return", { line: 3298 });
        return;
      }
      // The cost every line goes out with, frozen now. The server snapshots the item's card cost when
      // the line lands, but a queued invoice can land hours later, after a purchase moved the price,
      // and the copy on the device needs the cost to show the profit straight away — a free bonus
      // line costs exactly what a sold one does. A line that already carries its cost (an edit, a
      // return) keeps it. A purchase is not frozen: its cost is the price he is paying.
      /**
       * **البند الحر بيتحوّل لصنف قبل الحفظ** (٢٦ ديسمبر ٢٠٢٦): الشاشة كانت بتوعد «سيُضاف للأصناف
       * عند حفظ الفاتورة» ومفيش كود بيعمل كده — فالبند بيتحفظ بلا `product_id`، والمخزون ما بيتحركش،
       * والتكلفة ما بتتسجلش. دلوقتي الحفظ بيربطه بصنف موجود بنفس الاسم أو بيعمل له كارت.
       */
      mark("before-lines");
      // **سقف**: ربط البنود الحرة بيقرا الأصناف من الجهاز؛ لو عدّى الوقت البنود بتتحفظ زي ما هي.
      const linkedItems = await withDeadlineValue(linkFreeLinesToProducts(saveItems).catch(() => saveItems), LOCAL_WRITE_MS, saveItems);
      mark("link-lines");
      /**
       * **إجمالي السطر بيتحسب تاني عند الحفظ — كل سطر** (٢٨ ديسمبر ٢٠٢٦، مقاس البوابة: بند
       * «مايونيز سكويز 400 جم» في PU-10728 — الكمية ٦ × ٤٧٫٥٨ − ٩ = ٢٧٦٫٤٨ والمخزّن ٢٥٩٫٧٩، وهو
       * بالحرف ٦ × ٤٤٫٨٠ − ٩: السعر اتغيّر والإجمالي فضل على القديم بـ١٦٫٦٩).
       *
       * الخمس مسارات اللي بتحسب `lineTotal` بتغطي البند اللي المستخدم بيلمسه. الحارس هنا بيغطي
       * **كل** بند: أي سطر داخل الحفظ إجماليه من qty × price − discount، فمفيش «إجمالي متنقول» من
       * نسخة قديمة، وأي فاتورة قديمة بتتصلّح لوحدها أول ما تتحفظ.
       */
      const normalizedItems = linkedItems.map((it) => ({
        ...it,
        total: lineTotal(Number(it.qty) || 0, Number(it.price) || 0, Number(it.discount) || 0),
      }));
      /**
       * **المرتجع بيتحسب بتكلفته زي البيع** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: ٣ مرتجعات كلهم
       * `ref_invoice_id = null`، فربح المرتجع مش بيتحسب على تكلفة الأصل).
       *
       * `documentProfit` بياخد تكلفة **السطر نفسه** (`lineCost`)، و`orig` بتأثر في نصيب الخصم بس.
       * فلو سطر المرتجع اتسجل بلا `unit_cost`، الربح بيتحسب كأن تكلفته صفر. دلوقتي سطور المرتجع
       * بتتسجل بتكلفتها: من سطر الفاتورة الأصلية لو مربوطة، وإلا من كارت الصنف — نفس قاعدة البيع.
       */
      const sourceLineCost = (productId: string | null) => {
        const line = (source?.invoice_items ?? []).find((it) => it.product_id === productId);
        return Number(line?.unit_cost) || 0;
      };
      let savedItems = isSale || isReturnType
        ? normalizedItems.map((it) => ({
            ...it,
            unit_cost:
              Number(it.unit_cost) > 0
                ? Number(it.unit_cost)
                : (isReturnType ? sourceLineCost(it.product_id) : 0) || freezeCost(it.product_id, it.unit_factor),
          }))
        : normalizedItems;
      /**
       * **مستحيل يتحفظ رأس فاتورة بيع/شراء بلا بنود** (٢٩ ديسمبر ٢٠٢٦).
       *
       * من تصدير ٧:٢٨ م: ٦٦ فاتورة بيع من ٨٠ (من ٢٠ ديسمبر) **بلا بنود**، بقيمة ٧٩٬٥٦٨٫٥٦ — يعني
       * الحفظ نفسه بيسيب البنود، مش الاستيراد. فاتورة بلا بنود مش مستند: ما فيش إجمالي حقيقي،
       * ولا مخزون اتحرك، ولا ورق يطلع. الحفظ بيترفض هنا **قبل** أي كتابة (مفيش رأس بيتكتب لوحده)،
       * والشاشة بتقول السبب. مسار «تعديل الرأس بس» لفاتورة بنودها مش على الجهاز مساره تاني
       * (`linesUnknown`) وما بيعدّيش من هنا.
       */
      if (!isReturnType && (isSale || isPurchase) && savedItems.length === 0) {
        /**
         * **ما نوقفش فاتورة حقيقية** (٢٩ ديسمبر ٢٠٢٦): `saveItems` بتاخد لقطة (`itemsAtSave`) وقت
         * طلب الحفظ. لو اللقطة فاضية والشاشة فيها بنود، البنود بتتبني من حالة الشاشة الحالية
         * والحفظ بيكمّل — مفيش فاتورة سليمة بتترفض. الرفض بس لما الاتنين فاضيين (ساعتها فعلًا
         * مفيش فاتورة). وكل مرة يحصل السيناريو ده بتتسجل الأعداد عشان نعرف حجمه من جهازه.
         */
        const fromScreen = (items ?? []).map((it) => ({
          ...it,
          total: lineTotal(Number(it.qty) || 0, Number(it.price) || 0, Number(it.discount) || 0),
        }));
        orderTrace("save:empty-snapshot", {
          editing: editing?.id ?? null,
          screen: fromScreen.length,
          saved: savedItems.length,
        });
        if (fromScreen.length > 0) {
          savedItems = isSale
            ? fromScreen.map((it) => ({
                ...it,
                unit_cost: Number(it.unit_cost) > 0 ? Number(it.unit_cost) : freezeCost(it.product_id, it.unit_factor),
              }))
            : fromScreen;
          orderTrace("save:lines-from-screen", { count: savedItems.length });
        } else {
          toast.error(t("الفاتورة من غير بنود — ما اتحفظتش. ضيف البنود الأول."));
          orderTrace("save:refused-no-lines", { editing: editing?.id ?? null });
          setSaving(false);
          return;
        }
      }
      /**
       * **حارس تطابق الإجمالي مع البنود وقت الحفظ** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: CR-10625
       * `subtotal = total = ٥٬٣٣٤٫٠٠` ومجموع الـ١١ سطر ٤٬٩٠٥٫٠٠ — فرق ٤٢٩ = ٣ × ١٤٣، يعني سطر اتشال
       * أو اتعدّل والإجمالي ما اتعادش حسابه).
       *
       * الحارس هنا **قبل أي كتابة**: مجموع إجماليات السطور لازم يساوي الإجمالي الفرعي اللي الحفظ
       * شايله. أي فرق أكبر من ٥ قروش = رفض برسالة فيها الرقمين، مش حفظ صامت برقم مش متطابق.
       */
      let savedLinesSum = round2(savedItems.reduce((sum, it) => sum + round2(Number(it.total) || 0), 0));
      /**
       * **الفرق القديم ما يوقفش البيع** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد): فاتورة زي L-CR-16709 إجماليها
       * ٦٬٢٤٠ وبنودها ٥٬٧٦٩ — لو مينا عدّل ملاحظة وحفظ، ما ينفعش الحارس يقفله على عيب مش هو اللي
       * عمله. الشاشة أصلًا بتحسب الإجمالي الفرعي **من البنود**، فاللقطة القديمة (`itemsAtSave`) لو
       * اختلفت عن بنود الشاشة، بنبني من الشاشة ونكمّل — يعني الفرق القديم بيتصلّح بمجموع البنود،
       * وده مش اختراع رقم: البنود هي المصدر.
       */
      const liveSum = round2((items ?? []).reduce((sum, it) => sum + round2(Number(it.total) || 0), 0));
      if (Math.abs(savedLinesSum - round2(subtotal)) > 0.05 && Math.abs(liveSum - round2(subtotal)) <= 0.05 && (items ?? []).length > 0) {
        orderTrace("save:lines-from-live", { saved: savedLinesSum, live: liveSum, subtotal: round2(subtotal) });
        savedItems = (items ?? []).map((it) => ({
          ...it,
          total: lineTotal(Number(it.qty) || 0, Number(it.price) || 0, Number(it.discount) || 0),
        })) as typeof savedItems;
        savedLinesSum = round2(savedItems.reduce((sum, it) => sum + round2(Number(it.total) || 0), 0));
      }
      if (Math.abs(savedLinesSum - round2(subtotal)) > 0.05) {
        orderTrace("save:total-mismatch", { lines: savedLinesSum, subtotal: round2(subtotal), total });
        /**
         * لو الفاتورة القديمة أصلًا فيها فرق، الرسالة بتقول ده بصراحة — عشان مينا ما يفتكرش إنه هو
         * اللي عمل الغلط.
         */
        const oldGap =
          editing && Math.abs(round2(Number(editing.total) || 0) - round2((editing.invoice_items ?? []).reduce((sum, it) => sum + (Number(it.total) || 0), 0))) > 0.05;
        toast.error(
          oldGap
            ? t("الفاتورة دي أصلًا فيها فرق قديم — البنود {a} والإجمالي {b}. راجع البنود قبل الحفظ", {
                a: String(savedLinesSum),
                b: String(round2(subtotal)),
              })
            : t("مجموع البنود {a} مش مطابق لإجمالي الفاتورة {b} — راجع البنود قبل الحفظ", {
                a: String(savedLinesSum),
                b: String(round2(subtotal)),
              }),
        );
        setSaving(false);
        return;
      }

      /**
       * **دالة واحدة لتطبيق حركة المخزون بعد الحفظ المحلي** (٢٨ ديسمبر ٢٠٢٦، بوابة: فيه **فرعين**
       * للطابور، والنداء كان في الفرع اللي ما بيشتغلش في الوضع المحلي — فالتتبع وقف عند
       * `save:return` والكمية فضلت صفر).
       *
       * الاتنين بينادوا الدالة دي بنفس المعاملات، وهي بتفوّض لنفس `applyInvoiceStockToDevice` بتاع
       * مسار السيرفر — مصدر واحد للحركة، ومفيش فرع تالت يفلت منها.
       */
      const applyStockForQueuedSave = (localId: string, queuedInvoice: unknown): void => {
        void (async () => {
          try {
            const row = queuedInvoice as Invoice | null;
            if (!row) return;
            /**
             * **مرة واحدة بالظبط لكل فاتورة** (٢٨ ديسمبر ٢٠٢٦): النداء موجود في فرعين للطابور،
             * والاتنين بيتنادوا في نفس الحفظ — من غير الحماية دي الحركة بتتطبق مرتين (٤ بدل ٢) أو
             * ولا مرة. المفتاح هو معرّف الفاتورة، والتسجيل بعد نجاح الكتابة.
             */
            if (!stockApplyBegin(localId)) {
              stockTrace("apply:skipped", { localId, already: true });
              return;
            }
            const landed = await applyInvoiceStockToDeviceAsync(
              qc,
              { ...row, id: localId, invoice_items: savedItems } as unknown as Invoice,
              savedItems,
            );
            stockApplyDone(localId, landed);
            /**
             * **الفاتورة تتعلّم إن حركتها اتطبقت على الرقم المخزّن** (٢٨ ديسمبر ٢٠٢٦): من غير
             * التعليم ده العرض بيحسب الحركة مرتين — مرة في `products.qty` ومرة من المستند.
             * التعليم بعد نجاح الكتابة بس، والصف يفضل في الطابور زي ما هو.
             */
            const markUid = storedUserId();
            if (landed && markUid) markQueuedStockApplied(markUid, localId);
            stockTrace("save:stock-applied", { localId, lines: savedItems.length });
          } catch (stockError) {
            stockApplyDone(localId, false);
            stockTrace("save:stock-failed", { localId, message: String((stockError as { message?: string })?.message ?? stockError) });
          }
        })();
      };
      /**
       * **الرأس ما بيتحفظش بلا بنود** (٢٧ ديسمبر ٢٠٢٦، مينا: «مش عاوز الكلام ده يحصل تاني»).
       * الحارس هنا في الشاشة عشان الرسالة تكون واضحة والبيانات تفضل على الشاشة، ونفس الحارس
       * موجود عند نقطة الكتابة (`enqueueInvoice` / `rememberLocalInvoice`) لأي مسار تاني.
       */
      if (savedItems.length === 0 && Number(total) > 0) {
        toast.error(t("الفاتورة ما اتحفظتش — الأصناف مش جاهزة"));
        setSaving(false);
        stockTrace("save:return", { line: 3340 });
        return;
      }
      const methodLabel =
        isSale && method !== "cash" && method !== "credit"
          ? t("طريقة التحصيل: {label}", {
              label: t(METHODS.find((m) => m.key === method)?.label ?? ""),
            })
          : "";
      // One place records the methods from now on: the parts on the invoice, not the notes.
      // A credit invoice's paid amount has no method: he never chose one, the screen just sat on
      // «آجل». Storing that word as a method is what made the paper contradict itself.
      const methodPart = {
        method: method === "credit" ? "" : t(METHODS.find((m) => m.key === method)?.label ?? ""),
        amount: paidNow,
      };
      const partsToSave = normalizePaidParts(paidSplit, paidSaveNow, methodPart);
      // تقسيم الشاشة بالمبلغ اللي هيتحفظ فعلاً — مش paidNow: نقدي/آجل ممكن يغيّر المدفوع في
      // التعديل، والتقسيم لازم يساوي المدفوع اللي في نفس الحفظ.
      const screenParts = normalizePaidParts(paidSplit, paidSaveNow, {
        method: methodPart.method,
        amount: paidSaveNow,
      });
      /**
       * تقسيم الطرق اللي التعديل بيكتبه. لمس الطرق على الشاشة (أو مسودة رجعت) معناه إن الشاشة هي
       * المصدر: تتكتب زي ما هي. من غير لمس، تقسيم الفاتورة المحفوظ يفضل زي ما هو وبيتحرك بس لو
       * المدفوع نفسه اتغيّر — نفس السلوك القديم بالحرف.
       */
      const editParts = editing
        ? methodTouched || partsTouched
          ? screenParts
          : partsAfterPaidChange(editing.paid_parts, paidToSave)
        : undefined;
      /**
       * **النقدي مدفوع بالكامل — قاعدة مش خيار** (قرار مينا ٢٣/١٢، وتأكيده ٢٨/١٢: «ليه فاتورتين
       * مكتوبين آجل وهما نقدي»). أي فاتورة نوعها نقدي، المدفوع بيتقفل على الإجمالي وقت الحفظ: مفيش
       * «نقدي بباقي» — الباقي معناه آجل، واللي عايز آجل يختار آجل.
       */
      const finalType: InvoiceType = noParty && isSale ? "cash_sale" : type;
      /**
       * **النقدي ما بيغطّيش على المدفوع المجمّد** (٢٨ ديسمبر ٢٠٢٦): السطر ده كان بيحط المدفوع = الإجمالي
       * لكل فاتورة نقدي، فقاعدة «النقدي مدفوعة بالكامل» كانت بتكسب على تجميد إعادة إدخال البنود
       * (٤٥ ← ٧٢٠، و٦٬٨٨٧ ← ٤٨٠) رغم إن اللوحة بتعرض المدفوع المجمّد. القاعدة القديمة زي ما هي
       * خارج مسار إعادة الإدخال.
       */
      /**
       * **النقدي مدفوع بالكامل دايمًا عند الحفظ** (٢٩ ديسمبر ٢٠٢٦، قرار مينا + الوالد): مفيش استثناء
       * لـ`rebuildFreeze`. الاستثناء كان بيخلّي فاتورة نقدي مستوردة (مدفوعة ٠ في العمود) تتعدّل وتتحفظ
       * بمدفوع ٠ ⇒ الإجمالي كله على رصيد العميل. الزيادة المسجّلة فوق الإجمالي بتفضل زيادة (فلوس
       * اتحصّلت فعلًا) — مش بنمسحها.
       */
      /**
       * **التعديل ما يمسّش المدفوع** (٢٩ ديسمبر ٢٠٢٦): إلا لو المستخدم غيّر النوع أو كتب في خانة
       * المدفوع بنفسه. غير كده المدفوع = رقم القارئ على الصف المحفوظ (`paidOnInvoice`) — يعني
       * القديم يفضل زي ما هو، والنقدي القديم يفضل مدفوع.
       */
      const paidForSave =
        editing && !kindTouched.current && !paidTouchedRef.current
          ? round2(Math.max(paidOnInvoice(editing), 0))
          : finalType === "cash_sale"
            ? round2(Math.max(round2(total), round2(Number(editing?.paid_amount) || 0)))
            : paidSaveNow;
      /**
       * **السطر اللي ما اتغيّرش يحتفظ بإجماليه المخزّن** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦): إعادة حساب
       * كل سطر من الكمية × السعر كانت بتغيّر ٨٩٥ سطر في ٥٨٠ فاتورة بمجرد الحفظ (سعر متخزّن بأكتر من
       * خانتين: ٦ × ٧٥٫٨٣٣٣٣ = ٤٥٥٫٠٠ محفوظ وإعادة الحساب ٤٥٤٫٩٨). فتح فاتورة قديمة وحفظها ما يغيّرش رقم.
       */
      const savedLines = linesForSave(savedItems, editing?.invoice_items ?? null, (it) =>
        lineTotal(Number(it.qty), Number(it.price), Number(it.discount) || 0),
      );
      /**
       * **والإجمالي الفرعي كمان**: ٦٤٦٧ فاتورة مستوردة إجماليها أكبر من مجموع سطورها (بنودها مش
       * كاملة على الجهاز). الحفظ كان بيرمي إجماليها لمجموع البنود الناقصة. لو السطور كلها زي ما هي،
       * الإجمالي المخزّن هو اللي بيتحفظ؛ وأي تعديل في سطر بيرجّع الحساب من السطور زي الأول.
       */
      const savedSubtotal = subtotalForSave(savedLines, editing?.invoice_items ?? null, editing?.subtotal);
      const savedTotal = round2(Math.max(savedSubtotal - discountValue, 0) + extraTotal);

      const payload = {
        /**
         * **`noParty` ما يغيّرش نوع المستند** (٢٥ ديسمبر ٢٠٢٦، P0): كان `noParty ? "cash_sale" : type`،
         * فأي **مرتجع** من غير طرف (وده الطبيعي — المرتجع بيتم على العميل اللي في الفاتورة الأصلية،
         * والاختيار ممكن يفضل فاضي) بيتحفظ **فاتورة نقدية**. القياس: مرتجع بيع من `?type=sale_return`
         * اتحفظ «فاتورة نقدية 00043» والمخزون **نقص** بدل ما يزيد، والـ`return_of` ضاع.
         * الحكم على النوع: البيع بلا طرف = نقدي (زي ما كان)؛ وغير البيع بيفضل نوعه.
         */
        /**
         * **التعديل ما يغيّرش النوع** (٢٩ ديسمبر ٢٠٢٦): إلا لو المستخدم دوس على النوع بنفسه.
         * قبل كده كان الحفظ بياخد نوع الشاشة، وأي مسار بيصفّر الحالة (مسودة راجعة، تهيئة متأخرة)
         * بيقلب النوع — L-CR-16729 نقدي ⇒ آجل، وده اللي صفّر مدفوعها وحرّك رصيد العميل.
         */
        invoice_type: editing && !kindTouched.current ? ((editing.invoice_type ?? finalType) as InvoiceType) : finalType,
        // التعديل بيسيب تقسيم الفاتورة المحفوظ زي ما هو — إلا لو الشاشة لمست الطرق (`editParts`)،
        // أو المدفوع نفسه اتغيّر فالتقسيم بيتحرك معاه (`partsAfterPaidChange`): طريقة واحدة بتفضل
        // باسمها بالمبلغ الجديد، وأكتر من طريقة ما بتتقسمش بالاختراع. قبل كده الطابور كان بيكتب
        // «نقدي» على أي تعديل للمدفوع، فالشاشة توري طريقة دفع ما حصلتش لحد ما الصف يتقرا من
        // السيرفر (مني، ١٨ ديسمبر ٢٠٢٦).
        ...(editing
          ? editParts === undefined
            ? {}
            : { paid_parts: editParts }
          : { paid_parts: normalizePaidParts(partsToSave, paidForSave, methodPart) }),
        party_id: noParty ? null : savePartyId,
        party_name: noParty ? "" : name,
        subtotal: savedSubtotal,
        discount: discountValue,
        // كيف كتب الخصم: نسبة ولا مبلغ. `discount` بيفضل المبلغ في الحالتين.
        discount_kind: discountKindOf(discountMode),
        discount_pct: discountPct ? Math.min(Math.max(Number(discountPercent) || 0, 0), 100) : 0,
        extra_charges: extraLines.map((e) => ({ ...e, name: e.name || "مصاريف إضافية" })),
        total: savedTotal,
        // An edit keeps the money that was already recorded; «دفع» is the only place it moves —
        // unless the screen changed نقدي/آجل, which is a change of what is owed, not a receipt.
        paid_amount: paidForSave,
        /**
         * **«المدفوع اتسجّل»** (٢٥ ديسمبر ٢٠٢٦): من هنا ورايح، `paid_amount` بيتكتب صريح (حتى لو صفر)،
         * فالصفر معناه «مادفعش» مش «مش مسجّل». الفواتير القديمة مالهاش الحقل ده، فبتفضل على القاعدة
         * القديمة (النقدي مدفوع بالكامل) — أرصدة قديمة ما تتغيّرش.
         */
        /**
         * **التعديل ما يكتبش `payment_recorded: true`** (٢٩ ديسمبر ٢٠٢٦): الكتابة كانت بتحوّل الفاتورة
         * القديمة اللي مالهاش الحقل (اللي القارئ بيعاملها بقاعدة «النقدي مدفوع بالكامل») إلى فاتورة
         * «مسجّلة» بمدفوع العمود — يعني صفر. التعديل بيحافظ على اللي كان.
         */
        payment_recorded: editing ? (editing.payment_recorded ?? false) : true,
        // The method used to be written into the notes as free text; it lives in paid_parts now.
        notes: notes.trim() || null,
        ref_invoice_id: source?.id ?? null,
        // المرتجع بيقول فلوسه رجعت إزاي. السيرفر بيحسب الكاش بنفسه (ما يعدّيش اللي اتدفع)،
        // ولو الدالة القديمة لسه على القاعدة المفتاح ده بيتجاهل — يعني نفس السلوك القديم بالحرف.
        // **المرتجع من غير فاتورة أصلية كان بيسيب العلامة على الأرض** (٢٠ ديسمبر ٢٠٢٦): الشرط كان
        // `isReturnType && source`، فمرتجع اتكتب من غير ربط بيتحفظ إشعار دائن عادي حتى لو المستخدم
        // علّم «ردّ الكاش للعميل» — الرصيد ينقص والكاش اللي خرج مش مسجل. بقى الشرط `isReturnType`،
        // ومن غير فاتورة أصلية السقف هو إجمالي المرتجع نفسه (مفيش مدفوع أصلي نحسب عليه).
        ...(isReturnType
          ? (() => {
              const plan = refundPlan({
                returnTotal: total,
                paidOnSource: source ? sourcePaidOnSource ?? 0 : total,
                // كل كاش اترد قبل كده على نفس الفاتورة الأصلية بيتخصم من المتاح — نفس القاعدة اللي
                // في السيرفر (`20261212120000_return_refund_kind.sql:177-182`). من غيرها الجهاز بيحسب
                // كاش أكبر من اللي اترد فعلاً، ورصيد العميل على الجهاز يبقى غلط لحد ما المزامنة توصل.
                alreadyRefundedCash: source
                  ? returnsOfSource
                      .filter((r) => r.id !== editing?.id)
                      .reduce((sum, r) => sum + (Number(r.refund_cash) || 0), 0)
                  : 0,
                wantsCash: !refundBlockReason && (refundCash || refundCashLocked),
              });
              // الكاش بيروح للرصيد من سند بيكتبه السيرفر في نفس الحفظ. الفاتورة في الطابور بتحمل
              // المبلغ ده عشان رصيد الجهاز يبقى صح قبل المزامنة، ولما توصل السند بياخد دوره.
              return { refund_kind: plan.kind, refund_cash: plan.cashAmount };
            })()
          : {}),
        warehouse_id: warehouseId || null,
        // الفاتورة بتتسجل **بوقتها الحقيقي** زي السند، واليوم اللي على الشاشة هو التاريخ بس.
        //
        // كانت بتتسجل ١٢:٠٠ الضهر بالظبط. فسند تحصيل الساعة ٣ كان بيقع بعد فاتورة الساعة ٤ في
        // كشف الحساب، و«الحساب السابق» على الورق بيطلع ناقص بمقدار تحصيل اليوم: عميل حصّلت منه
        // ١٠٠٠ الساعة ٣ واشترى آجل ١٥٠٠ الساعة ٤ → الورق «سابق ٠ / حالي ١٥٠٠» والقايمة ٥٠٠
        // (مني، ١٨ ديسمبر 2026). وبعد ما بقى ليها وقتها، فاتورتين في نفس اليوم بقى ليهم ترتيب
        // ثابت كمان (`invoice-order.ts` بيفصلهم بالرقم) — كانوا بيترتبوا بالـuuid، فـ«الحساب
        // السابق» بيتغيّر بين طبعة وطبعة.
        // التعديل بيبعت التاريخ بس لو اليوم اتغيّر، فحفظة مش لمست التاريخ بتسيب وقتها الأصلي.
        ...(editing && invDate === originalDay.current
          ? {}
          : { created_at: cairoSameTimeOn(invDate) }),
      };
      /**
       * **بلوك الحساب بيتحسب ويتخزن على الفاتورة** (٢٨ ديسمبر ٢٠٢٦): بيتحسب هنا، قبل أي كتابة،
       * فيروح مع الطابور والصف اللي بيتكتب على الجهاز والسيرفر بنفس اللحظة.
       */
      /**
       * **سقف على بلوك الحساب** (٣٠ ديسمبر ٢٠٢٦): `saveTimeBlock` بيقرا فواتير وسندات الطرف من
       * الجهاز على مسار الحفظ. البلوك اختياري (`if (balanceBlock)` بعديه)، فلو ما خلصش في الوقت
       * الفاتورة بتتحفظ زي ٤١٨ بالحرف — بدون بلوك، مش برقم غلط، والزرار ما يعلّقش.
       */
      const balanceBlock = await withDeadlineValue(
        saveTimeBlock({
          ...(payload as unknown as Invoice),
          id: editing?.id ?? saveKey.current,
          created_at:
            (payload as { created_at?: string }).created_at ?? editing?.created_at ?? new Date().toISOString(),
        } as Invoice),
        1_500,
        null,
      );
      mark("balance-block");
      if (balanceBlock) Object.assign(payload, { balance_block: balanceBlock });
      /**
       * **اللي بيتحفظ فعلًا، في الترايس** (٢٥ ديسمبر ٢٠٢٦، مينا: «دي فلوس ناس»): الشاشة والورقة
       * والقاعدة كانوا بيقروا أرقام من نداءين مختلفين. السطر ده بيثبت الرقم اللي رايح للقاعدة، مش
       * اللي على الشاشة — فالتقرير الجاي يبان فيه الفرق من أول مرة.
       */
      mark("payload");
      orderTrace("save:payload", {
        invoice_type: (payload as { invoice_type?: string }).invoice_type ?? null,
        total: Number((payload as { total?: number }).total) || 0,
        paid: Number((payload as { paid_amount?: number }).paid_amount) || 0,
        ref_invoice_id: (payload as { ref_invoice_id?: string | null }).ref_invoice_id ?? null,
        noParty,
        kind,
        type,
        isSale,
      });
      // A new invoice gets its final number here, on the device, from the block the server reserved
      // for this user: the paper that prints carries the number the server will keep, and nothing
      // waits on the network for it. The same attempt keeps the same number (a retry never burns a
      // second one). No block yet (never online, or the server lacks the function): the number comes
      // from the server after sending, as it always did.
      // **التعديل بيحافظ على رقمه** (٢٣ ديسمبر ٢٠٢٦، ٢٩٥): الحفظ كان بيبعت تعديل من غير رقم، والصف
      // اللي على الجهاز بياخد الرقم من الحمولة — فالفاتورة كانت تتحوّل «مسودة» وتفقد رقمها.
      /**
       * **مخرج واحد لتعليم الطلبية** (٢٥ ديسمبر ٢٠٢٦): الترايس على vc301 ورّانا `save:enter` و
       * `save:payload` وبعدهم **مفيش `save:written`**، و`order-done-v1` عمرها ما اتكتبت. السبب إن
       * الفاتورة في الوضع المحلي بتتحفظ في الطابور و**بترجع** قبل البلوك اللي بيكتب خريطة «الطلبية
       * تمت» — فالطلبية تفضل «مفتوحة» للأبد والزرار يفضل يظهر، ودوسة تانية = فاتورة مكررة.
       * الدالة دي هي المكان الوحيد اللي بيكتب الحالة، وبتتنادى من **كل** مخرج بيحفظ فاتورة،
       * وبعدها بس بيحصل الرجوع. وكل مخرج بيسجّل اسمه في الترايس عشان نعرف خرج منين.
       */
      const finalizeOrderSave = (invoiceId: string, exit: string) => {
        orderTrace(`save:exit:${exit}`, { order: order ?? null, editing, invoiceId });
        if (!order || editing) return;
        /**
         * **مفتاح الجهاز صريح** (٢٧ ديسمبر ٢٠٢٦): من غير مستخدم كان `""` و`order-done.ts` بتحوّله
         * لمفتاح `local`. التحويل بقى هنا بالنص، فمفيش مفتاح فاضي بيدخل أي خريطة على الجهاز.
         */
        const orderUid = storedUserId() ?? LOCAL_ORDER_UID;
        orderTrace("mark:queued", { order, invoiceId, uid: orderUid || "local" });
        try {
          markOrderDoneOnDevice(orderUid, order, invoiceId);
        } catch (e) {
          orderTrace("save:error", { where: "markOrderDoneOnDevice", message: String((e as Error)?.message ?? e) });
        }
        try {
          if (orderUid) markQueuedOrderInvoiced(orderUid, order, invoiceId);
        } catch (e) {
          orderTrace("save:error", { where: "markQueuedOrderInvoiced", message: String((e as Error)?.message ?? e) });
        }
      };
      if (editing && editing.number) Object.assign(payload, { number: editing.number });
      if (!editing) {
        const numberUid = await currentUserId();
        const me = (qc.getQueryData(teamQuery().queryKey) as { me?: { rep_code?: string | null } } | undefined)?.me;
        // No team row yet: the rep code is unknown, so the number is left to the server as before
        // rather than writing a number the server would refuse.
        if (numberUid && me) {
          const wanted = payload.invoice_type as InvoiceType;
          if (!numberRef.current || numberRef.current.key !== saveKey.current || numberRef.current.type !== wanted) {
            const taken = takeInvoiceNumber(numberUid, wanted, me?.rep_code);
            numberRef.current = taken ? { key: saveKey.current, number: taken, type: wanted } : null;
          }
          if (numberRef.current) Object.assign(payload, { number: numberRef.current.number });
          void ensureNumbers(numberUid, reserveInvoiceNumbers, me?.rep_code);
        }
      }
      // An edit that moved the paid amount keeps the split of methods in step with it. Computed
      // here so the device copy, the direct save and the queued edit all write the same thing.
      editedParts = editing ? editParts : undefined;
      if (editing) {
        // The edit is on the device before the request leaves, the same way a new invoice is: the
        // screen shows the edited figures at once and the queue sends it in the background. Waiting
        // on the network first cost eleven seconds on a phone that was online but had no connection.
        const uid = await currentUserId();
        if (uid) {
          const attempt = { payload, items: savedItems };
          editAttempt.current = attempt;
          // **فرق المخزون**: الفاتورة الأصلية `stock_applied` يعني كميتها متضمّنة في كارت الصنف،
          // فتعديل الكمية ما كانش بيعدّل المخزون المعروض (الفاتورة ٥ والمخزون ١٠٠ — ٢٠ ديسمبر ٢٠٢٦).
          // بنحسب الفرق وقت الحفظ ونحفظه مع التعديل، والطابور بيطبّقه على العرض لحد ما يتزامن.
          // **التعديل التاني على نفس الفاتورة**: الطابور بيسيب سطر واحد لكل فاتورة (آخر حالة)،
          // فالسطر الجديد بياخد مكان القديم بفرقه. لو حسبنا الفرق من الصف اللي على الشاشة بس،
          // فرق التعديل الأول يضيع والمخزون يطلع ١٠١ بدل ٩٩. بنقرا سطر الطابور القديم (بنوده هي
          // اللي على الشاشة دلوقتي، حتى لو صف القايمة جه من غير بنود) ونجمع الفرقتين.
          const queued = queuedUpdateFor(readQueue(uid), editing.id);
          const linesOnScreen = queued?.items ?? editing.invoice_items ?? [];
          const stockDelta =
            editing.stock_applied === false
              ? undefined
              : addStockDeltas(
                  queued?.stockDelta,
                  stockDeltaBetween(payload.invoice_type, linesOnScreen, savedItems),
                );
          enqueueInvoiceUpdate(
            uid,
            editing.id,
            payload,
            savedItems,
            Date.now(),
            editedParts,
            // الحالة الأصلية على السيرفر — لا الحالة اللي على الشاشة (اللي هي نفسها التعديل الأول
            // لما يكون فيه سطر في الطابور). من غير كده فرق التعديل الأول يضيع من رصيد العميل.
            (queued?.before as never) ?? {
              invoice_type: editing.invoice_type,
              party_id: editing.party_id,
              total: editing.total,
              paid_amount: editing.paid_amount,
            },
            stockDelta,
            (editing as { updated_at?: string | null }).updated_at ?? null,
            editing.number ?? null,
            editing.created_at ?? null,
          );
          const merged = {
            ...editing,
            ...payload,
            invoice_items: savedItems.map((it) => ({
              ...it,
              total: lineTotal(Number(it.qty), Number(it.price), Number(it.discount) || 0),
            })),
          } as unknown as Invoice;
          qc.setQueryData(["invoice", editing.id], merged);
          rememberInvoice(qc, merged);
          /**
           * **التعديل بيتكتب على صف المستند، مش على الشاشة بس** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc375:
           * تعديل ٢→٤ بان على الشاشة ورجع ٢ بعد الريلود، والمخزون فضل ٨ بدل ٦).
           *
           * المسار ده (تعديل والتعديل لسه معلّق) كان بيكتب التعديل في الطابور والكاش بس — وصف
           * المستند (`invoice:<id>`) بيفضل نسخة قديمة. وكل حاجة بتقرا من صف المستند: القايمة،
           * حساب المخزون، والكشف. فالكتابة دي بتخلي «اللي على الشاشة» هو «اللي على الجهاز».
           */
          const editUid = storedUserId() ?? (await lastUserId().catch(() => null));
          /**
           * **التعديل ما يقولش «اتحفظ» وهو ما اتكتبش** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد): الكتابة كانت
           * بلا تحقق، والشاشة تنتقل وتقول «اتحفظ التعديل». لو ما ثبتتش، نفضل في الشاشة.
           */
          const editLanded = editUid
            ? await writeOfflineEntryVerified(editUid, `invoice:${editing.id}`, { data: merged, savedAt: Date.now() }).catch(() => false)
            : false;
          if (!editLanded) {
            toast.error(t("التعديل ما اتحفظش على الجهاز — جرّب تحفظ تاني."));
            setSaving(false);
            return;
          }
          clearMissingDeviceCopy(editUid as string, editing.id);
          toast.success(t("اتحفظ التعديل على الجهاز وبيتبعت لوحده"));
          beforeLeaveSaved();
          navigate({ to: "/invoice/$id", params: { id: editing.id } });
          window.dispatchEvent(new Event("oqueue-flush"));
          stockTrace("save:return", { line: 3599 });
          return;
        }
      }
      if (!editing && typeof navigator !== "undefined" && !navigator.onLine) {
        const uid = await currentUserId();
        if (uid) {
          const parked = enqueueInvoice(uid, payload, savedItems, Date.now(), saveKey.current, order ?? undefined, quote && !isQuote ? quote : undefined);
          // ذاكرة الجهاز اتملأت: الفاتورة **مش** على الجهاز. ما ننتقلش ولا نقول «اتحفظت» — ده
          // ضياع صامت لفاتورة (مراجعة ٦).
          if (!parked.stored) {
            toast.error(t("ذاكرة الجهاز اتملأت — ارفع الحركات المعلّقة الأول، وبعدها احفظ الفاتورة."));
            setSaving(false);
            stockTrace("save:return", { line: 3611 });
            return;
          }
          // **الصف بيتطبّق على قاعدة الجهاز هنا، مش في ترحيل مؤجّل** (٢٥ ديسمبر ٢٠٢٦): العدادات
          // وملخص الرئيسية وصفحة الفاتورة بيقروا من قاعدة الجهاز، فمن غير الخطوة دي المستند يبقى
          // في الطابور بس والشاشات تقول صفر.
          /**
           * **المستند الناقص بيتعلّم، مش بيتساب في السكات** (٢٨ ديسمبر ٢٨ ديسمبر ٢٠٢٦): لو
           * `applyQueuedLocally` رجّعت `false`، الفاتورة في الطابور ومفيش لها مستند على الجهاز —
           * والشاشة كانت بتقول «اتحفظت». الشارة على الفاتورة بتخلّي ده يبان في القايمة.
           */
          const appliedOffline = !isLocalOnly() || (await applyQueuedLocally(uid, parked.localId));
          // الصف في القايمة معرّفه `localId` (`pending.ts:102`)، مش معرّف السيرفر اللي لسه مش موجود.
          /**
           * **ما ننتقلش والشاشة بتقول «ما اتحفظتش»** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة): الرسالة كانت
           * بتروح والمستخدم ماشي على `/invoices`، والفاتورة تروح من إيده. وأسوأ: `applyStockForQueuedSave`
           * كانت بتتنادى في الحالتين ⇒ لو رجع حفظ تاني بمفتاح جديد، **المخزون يتحرك مرتين**.
           * دلوقتي: نقف هنا، من غير حركة مخزون ومن غير انتقال، والمفتاح زي ما هو فإعادة المحاولة
           * بنفس `saveKey` ما تعملش فاتورة تانية.
           */
          if (!appliedOffline) {
            noteMissingDeviceCopy(uid, parked.localId);
            toast.error(t("الفاتورة ما اتحفظتش على الجهاز — جرّب تحفظ تاني."));
            setSaving(false);
            stockTrace("save:return", { line: 3820 });
            return;
          }
          /**
           * **الكمية بتتحرك هنا كمان — ده المسار اللي بيحصل فعلًا في الوضع المحلي**
           * (٢٨ ديسمبر ٢٠٢٦، بوابة: السجل مش موجود خالص، والسبب إن الفاتورة الجديدة بتاخد مسار
           * الطابور وبترجع من فوق قبل بلوك `applyInvoiceStockToDevice`).
           *
           * الفاتورة في الوضع المحلي بتتحفظ في الطابور (`enqueueInvoice`) وبتتنقل للقوايم
           * (`applyQueuedLocally`) وبعدها `return` — والحركة كانت في البلوك اللي بعد الـ`return`،
           * فما كانتش بتشتغل أبدًا: الصنف يفضل صفر بعد فاتورة شراء. الحركة بتتطبق هنا، في نفس اللحظة
           * اللي الفاتورة بتتحفظ فيها، بنفس دالة المسار التاني (مصدر واحد للحركة).
           */
          applyStockForQueuedSave(parked.localId, parked.invoice);
          /**
           * **الفشل بيوصل للشاشة، مش للسجل بس** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «الفاتورة ما تتحفظش
           * وهو فاكر إنها اتحفظت = أسوأ حاجة»). لما `applyQueuedLocally` ترجّع `false`، المستند مش
           * مكتوب على الجهاز — الصف في الطابور بس. قبل كده الشاشة كانت بتقول «اتحفظت» وتمشي.
           */
          toast.success(
            isLocalOnly() ? t("الفاتورة محفوظة على الجهاز") : t("مفيش نت — الفاتورة محفوظة على الجهاز وهتتبعت لوحدها أول ما النت يرجع"),
          );
          finalizeOrderSave(parked.localId, "offline");
          beforeLeaveSaved();
          /**
           * **ما نطيرش على القايمة** (٢٩ ديسمبر ٢٠٢٦، ٤٤٦ — بوابة النسخ على المنشور: الصفحة راحت
           * `/invoices` والتوست ظهر فوق القايمة). المستند بيفضل مفتوح، والزرار يقول «تم الحفظ»،
           * والشاشة بتتحوّل لوضع «تعديل» على نفس المستند (بمعرّفه في الطابور) فدوسة تانية بتعدّل.
           */
          setJustSaved(true);
          setTimeout(() => setJustSaved(false), 2_000);
          void navigate({ to: "/new-invoice", search: { type: kind, edit: String(parked.localId) }, replace: true });
          stockTrace("save:return", { line: 3623 });
          return;
        }
      }
      // One save, keyed: the same key never makes a second invoice.
      // The alert a manager gets when a credit limit is overridden. It names the invoice by its
      // number: the alert used to arrive with no invoice at all, so nobody could tell which sale
      // went over the limit.
      const creditAlertText = (number?: string | null) =>
        `${t("تجاوز حد الائتمان")}: ${creditOverride?.name ?? ""} — ${t("رصيده")} ${moneyWithCurrency(creditOverride?.projected ?? 0, settings)} (${t("الحد")} ${moneyWithCurrency(creditOverride?.limit ?? 0, settings)})` +
        (number ? ` — ${t("فاتورة")} ${invoiceNo(number)}` : "");
      lastAttempt.current = editing ? null : { payload, items: savedItems };
      // A new invoice is on the device BEFORE the request leaves: if the app is killed while the
      // request is in the air, or the answer never comes back, the sale is still here and goes out
      // again under the same key (the server returns the same invoice, never a second one).
      if (!editing) {
        queuedUid = await currentUserId();
        if (queuedUid) {
          const parked = enqueueInvoice(queuedUid, payload, savedItems, Date.now(), saveKey.current, order ?? undefined, quote && !isQuote ? quote : undefined);
          if (!parked.stored) {
            toast.error(t("ذاكرة الجهاز اتملأت — ارفع الحركات المعلّقة الأول، وبعدها احفظ الفاتورة."));
            setSaving(false);
            stockTrace("save:return", { line: 3644 });
            return;
          }
          // The sale is on the device: that IS the save. The screen closes now and the send goes out
          // in the background (the queue sends it, retries it, and tells him when it has landed), so
          // nothing here waits on the network. The same key makes a repeat harmless.
          if (creditOverride) {
            // The invoice is still on the device, so it has no server id yet: the alert names the
            // number he has, which is the number on the paper and the one the server will keep.
            pushNotification("credit_limit", creditAlertText(numberRef.current?.number), null).catch(() => undefined);
          }
          // نفس السبب: القاعدة المحلية بتتكتب دلوقتي، والطابور بيتفضّى بعدها.
          mark("enqueue");
          orderTrace("save:queue", { chars: queueSizeChars(queuedUid) });
          let appliedQueued = true;
          if (isLocalOnly()) {
            /**
             * **الكتابة المحلية بسقف** (٣٠ ديسمبر ٢٠٢٦): الصف **ما بيتمسحش من الطابور غير بعد
             * تأكيد الكتابة**، فالكتابة اللي عدّت السقف بتكمّل في الخلفية ومفيش مستند بيضيع.
             */
            const localOutcome = await settleLocalWrite(applyQueuedLocally(queuedUid, parked.localId));
            appliedQueued = localOutcome !== "failed";
            mark(`local-write:${localOutcome}`);
            if (localOutcome === "timeout") stockTrace("save:local-timeout", { localId: parked.localId });
            if (!appliedQueued) noteMissingDeviceCopy(queuedUid, parked.localId);
            mark("local-apply");
          }
          /**
           * **الحركة هنا — ده الفرع اللي بيشتغل في الوضع المحلي** (٢٨ ديسمبر ٢٠٢٦، تتبع البوابة:
           * `save:enter` ثم `save:return` سطر ٣٦٧٢، ومفيش `apply:call`). نفس الدالة اللي الفرع
           * التاني بيناديها.
           */
          if (!appliedQueued) {
            // نفس القاعدة: لا حركة مخزون ولا انتقال. الصف في الطابور، وإعادة المحاولة بنفس المفتاح.
            toast.error(t("الفاتورة ما اتحفظتش على الجهاز — جرّب تحفظ تاني."));
            setSaving(false);
            stockTrace("save:return", { line: 3896 });
            return;
          }
          applyStockForQueuedSave(parked.localId, parked.invoice);
          toast.success(isLocalOnly() ? t("اتحفظت على الجهاز") : t("اتحفظت على الجهاز وبتتبعت لوحدها"));
          /**
           * **معرّف الفاتورة اللي في الطابور** (٢٥ ديسمبر ٢٠٢٦): `payload.id` مش موجود في الوضع
           * المحلي، و`String(undefined)` كانت تتكتب «undefined» وترجع `invoiceId: null` في ماركر
           * الطلبية — فالطلبية تختفي من التبويبات. اللي اتحفظ فعلًا هو `parked.localId`.
           */
          finalizeOrderSave(parked.localId, "queue");
          mark("finalize");
          beforeLeaveSaved();
          /** نفس القاعدة: المستند يفضل مفتوح (٤٤٦). */
          setJustSaved(true);
          setTimeout(() => setJustSaved(false), 2_000);
          void navigate({ to: "/new-invoice", search: { type: kind, edit: String(parked.localId) }, replace: true });
          window.dispatchEvent(new Event("oqueue-flush"));
          stockTrace("save:return", { line: 3672 });
          return;
        }
      }
      // An edit goes out under the same deadline as a new invoice. If no answer comes in time it is
      // kept on the device (below) and sent by itself; it never hangs on «جارٍ الحفظ».
      if (editing) editAttempt.current = { payload, items: savedItems };
      /**
       * **تعديل الرأس بس** لما البنود مش على الجهاز: بيتكتب على نسخة الجهاز للفاتورة، ومفيش أي لمس
       * للبنود ولا للطابور. مفيش حالة «التعديل ممنوع» — بس بيقول الحقيقة.
       */
      if (editing && linesUnknown) {
        const headerUid = storedUserId();
        if (headerUid) {
          await writeOfflineEntry(headerUid, `invoice:${editing.id}`, {
            data: { ...editing, ...payload, invoice_items: editing.invoice_items ?? [] },
            savedAt: Date.now(),
          });
        }
        toast.success(t("اتحفظ تعديل الرأس على الجهاز — البنود زي ما هي"));
        navigate({ to: "/invoice/$id", params: { id: editing.id } });
        stockTrace("save:return", { line: 3692 });
        return;
      }
      /**
       * **الحفظ اللي بيرمي بعد ما الفاتورة اتكتبت على الجهاز** (٢٥ ديسمبر ٢٠٢٦): الترايس على vc295
       * وقف عند `save:payload` — لا `save:written` ولا `mark:enter` — والفاتورة موجودة (00046).
       * يعني `withSaveDeadline` قطع النداء بعد ما الصف دخل الطابور، والاستثناء طار قبل تعليم الطلبية
       * فبقيت «مفتوحة» للأبد. دلوقتي: لو النداء رمى **والصف في الطابور فعلًا**، بنكمّل بالصف
       * الموجود بدل ما نبلع تعليم الطلبية. لو مش في الطابور، الاستثناء بيطلع زي ما كان.
       */
      let inv: Invoice;
      // الفاتورة اللي رجعت من الطابور مش رقم القاعدة، فما تتقارنش بيها.
      let fromQueueFallback = false;
      try {
        inv = editing
          ? await withSaveDeadline(
              updateInvoice(
                editing.id,
                payload,
                savedItems,
                (editing as { updated_at?: string | null }).updated_at ?? null,
              ),
            )
          : await withSaveDeadline(withServerBranch(activeBranchId(), () => saveInvoiceOnce(payload, savedItems, saveKey.current, null)));
      } catch (writeError) {
        const err = writeError as { message?: string };
        orderTrace("save:error", { where: "write", message: String(err?.message ?? writeError) });
        const uidForQueue = storedUserId();
        const queuedRow = uidForQueue ? readQueue(uidForQueue).find((q) => q.localId === saveKey.current) : undefined;
        if (!queuedRow) throw writeError;
        orderTrace("save:fromQueue", { localId: queuedRow.localId });
        fromQueueFallback = true;
        /**
         * **التعديل ما بيغيّرش معرّف الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مينا: «بحفظ ويقولي اتحفظت، وأفتحها
         * يقولي الفاتورة غير موجودة»).
         *
         * في الوضع المحلي (مفيش سيرفر) الحفظ بيرجع من الطابور، والسطر ده كان بيحط
         * `id = queuedRow.localId` — معرّف **جديد** للصف المستني — بدل معرّف الفاتورة اللي بتتعدّل.
         * النتيجة: نسخة الجهاز بتتكتب تحت معرّف جديد، والشاشة بتتنقّل للمعرّف الجديد، والصف القديم
         * بيفضل مكانه. فلما الطابور يتفضّى (أو الشاشة تفتح المعرّف القديم) الفاتورة «مش موجودة»،
         * والرصيد بيتحسب مرتين أو من صف قديم. التعديل بيفضل على نفس المعرّف — التعديل مش مستند جديد.
         */
        inv = { ...(queuedRow.invoice as Invoice), id: editing?.id ?? queuedRow.localId };
      }
      // **البلوك المحسوب بيروح مع الصف اللي بيتكتب على الجهاز** (٢٨ ديسمبر ٢٠٢٦): رد السيرفر
      // مابيرجّعش الحقل ده (`save_invoice` بتتجاهل اللي ما تعرفهوش)، فمن غيره الفاتورة تفضل على
      // الجهاز بلا بلوك والشاشة ترجع تحسب من القوايم — وده اللي إحنا بنقفله.
      if (balanceBlock) inv = { ...inv, balance_block: balanceBlock } as Invoice;
      /**
       * **علامة المرتجع الزيادة** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): السيرفر بيحسب الزيادة بعد الحفظ
       * ويعلّم المستند — **ما بيمنعش الحفظ**. أوفلاين مفيش نداء، والعلامة تتحسب لما الطابور يوصل
       * (نفس الدالة بتتنادى من مسار المزامنة). فشل النداء ما بيفشّلش الحفظ: العلامة تنظيم، مش المال.
       */
      if (isReturnType && source && !fromQueueFallback && inv?.id) {
        const flagId = inv.id;
        void (async () => {
          try {
            await supabase.rpc("flag_return_excess", { p_id: flagId });
          } catch {
            /* العلامة مش شرط للحفظ */
          }
        })();
      }
      /**
       * **سلسلة الحساب السابق + رصيد الطرف المخزّن** (٢٨ ديسمبر ٢٠٢٦).
       *
       * الفاتورة بتغيّر حساب طرفها، فكل فاتورة **بعده** في ترتيب الكشف بتتغيّر «الحساب السابق»
       * بتاعها بالفرق (جديدة · تعديل · حذف)، ورصيد الطرف المخزّن بيتحدّث في نفس الحفظة — كل ده
       * بعد ما الفاتورة اتكتبت، والكتابة بتترجع لو فشلت (`writeChainAtomically`).
       * الفواتير القديمة اللي مالهاش بلوك ما بتتلمسش: بتفضل تتحسب لحظيًا زي ما هي.
       */
      const chainUid = storedUserId();
      if (chainUid && balanceBlock) {
        const anchor = {
          id: String(inv.id),
          created_at: String(inv.created_at ?? new Date().toISOString()),
          number: inv.number ?? null,
        };
        const before = editing ? { effect: effectOf(editing as Invoice), partyId: editing.party_id ?? null } : null;
        const changes = chainChangesFor({
          effect: balanceBlock.effect,
          partyId: inv.party_id ?? null,
          anchor,
          before,
        });
        /**
         * **سلسلة الحساب بسقف** (٣٠ ديسمبر ٢٠٢٦): كل فاتورة بعد الفاتورة دي بتتقري من الجهاز وتتكتب
         * من جديد. طرف عنده مئات الفواتير = مئات الرحلات على القاعدة على مسار الحفظ، ومالهاش سقف.
         * لو عدّت ١٫٥ ثانية بنكمّل: الفاتورة اتحفظت، واللي فاضل بيتقال للمستخدم بصراحة.
         */
        const runChain = async () => {
          for (const change of changes) {
            try {
              const rows = (await qc.ensureQueryData(partyInvoicesQuery(change.partyId)).catch(() => null)) ?? [];
              const updated = chainAdjusted(rows, change);
              await writeChainAtomically(
                updated.map((row) => ({ before: rows.find((r) => r.id === row.id) as Invoice, after: row })),
                (row) => rememberLocalInvoice(chainUid, row),
              );
            } catch {
              toast.error(t("الفاتورة اتحفظت — الحساب السابق لفاتورة بعدها مش اتظبط"));
              return;
            }
          }
        };
        if (!(await settleSave(runChain(), 1_500))) {
          toast.error(t("الفاتورة اتحفظت — الحساب السابق لفاتورة بعدها مش اتظبط"));
        }
        // الرصيد المخزّن على الطرف: القيمة الحقيقية بعد الفاتورة لصاحبها، والفرق للطرف التاني لو
        // التعديل نقله من عميل لعميل تاني.
        for (const change of changes) {
          if (change.partyId === (inv.party_id ?? null)) rememberStoredBalance(chainUid, change.partyId, balanceBlock.current);
          else adjustStoredBalance(chainUid, change.partyId, change.delta);
        }
      }
      orderTrace("save:written", { order, editing, invoiceId: inv.id });
      stockTrace("save:written", { invoiceId: inv.id, fromQueueFallback, editing: !!editing });
      /**
       * **السيرفر بيعيد حساب الإجمالي** (`save_invoice`): بنقرا اللي كتبه ونقارنه باللي بعتناه.
       * الفرق ما بيتصلحش — بيتقال: توست هنا، وسطر في سجل النشاط، والفحص بيقرا السطر ده.
       */
      if (!editing && !fromQueueFallback) {
        const mismatch = recordTotalMismatch(payload, inv);
        if (mismatch) toast.error(t("رقم الفاتورة على السيرفر مختلف — اتسجل في سجل النشاط"));
      }
      mark("write");
      finalizeOrderSave(inv.id, "written");
      // The server has it: it no longer waits on the device.
      /**
       * **الصف ما يتشالش من الطابور إلا لو السيرفر استلمه فعلًا** (٢٨ ديسمبر ٢٠٢٦، بوابة على
       * بروفايل نضيف: فاتورة شراء ٨ أصناف اتحفظت، مفتاح `invoice:<id>` اتكتب، **والطابور رجع `[]`**
       * وصف `invoices` ما اتكتبش — فالفاتورة مش في القايمة، كأنها راحت).
       *
       * في الوضع المحلي الحفظ بيفشل على السيرفر ويرجع للطابور (`fromQueueFallback`)، وبعدها الكود
       * ده كان بيشيل الصف بحجة «السيرفر عنده» — والسيرفر ما شافش حاجة. النتيجة: الفاتورة موجودة
       * كمستند بس، ومش في الطابور، ومش في القايمة.
       */
      if (queuedUid && !fromQueueFallback) {
        // **مش `removeQueued`** (٢٥ ديسمبر ٢٠٢٦): ده بيكتب المعرّف في `oqueue-deleted-v1`، والقارئ
        // بيعتبر أي معرّف هناك مستند متمسوح — فالفاتورة اللي لسه محفوظة كانت تختفي بعد أي حفظ.
        // الصف بيتشال لأنه اتحفظ على السيرفر، وده مش حذف.
        dropLocalQueued(queuedUid, [saveKey.current]);
        queuedUid = null;
      }
      // save_invoice ignores the key it does not know, so the breakdown is written here, on the row
      // it just returned. A set, so a retry writes the same value; a failure costs the breakdown,
      // never the invoice or the money.
      // Only a new invoice writes its method breakdown here. An edit leaves the stored split alone,
      // so correcting a price cannot restate how the customer paid.
      // An edit that moved the paid amount keeps the split in step with it, so the invoice never
      // shows methods that add up to a different figure than the one paid.
      /**
       * **طرق الدفع ما بتحبسش الشاشة** (٢٢ ديسمبر ٢٠٢٦، مينا: «أول ما أدوس حفظ بياخد وقت في
       * القراية»). كانت `await` لنداء سيرفر تاني بعد الفاتورة، فالرجوع كان بيستنى شبكتين ورا
       * بعض. الفاتورة محفوظة خلاص، والطرق صف تاني بيتكتب في الخلفية — وفشلها بيتقال زي ما كان.
       */
      const partsWrite = editing && editedParts !== undefined
        ? savePaidParts(inv.id, editedParts).catch(() => toast.error(t("الفاتورة اتعدلت — تعذر تحديث طرق الدفع")))
        : !editing
          ? savePaidParts(inv.id, partsToSave).catch(() => toast.error(t("الفاتورة اتحفظت — تعذر تسجيل طرق الدفع")))
          : Promise.resolve();
      void partsWrite;
      // The invoice is on the device the moment it is saved. The screen that opens next reads this
      // key, and without it a just-created invoice asks the server for its own lines and dies on a
      // connection that is not there — the invoice he made a second ago, refusing to open.
      // The lines go with it: a header with a total and no items prints as a real, empty invoice.

      /**
       * **الرأس بيتسجّل مع بنوده لحظة نجاح الكتابة** (٢٨ ديسمبر ٢٠٢٦): الحارس اللي بيتأكد من نسخة
       * الجهاز عند الخروج بياخد البنود من هنا — نفس البنود اللي اتحفظت، مش اللي على الشاشة.
       */
      lastSavedDoc.current = { invoice: { ...inv, invoice_items: savedLines } as unknown as Invoice, lines: savedLines };
      /**
       * **الشريط يقول «اتحفظت» بعد الحفظ** (٣٠ ديسمبر ٢٠٢٦، عيب ٥٠: شريط «فيه تعديلات مش محفوظة»
       * بيفضل ظاهر بعد الحفظ). `dirty` بيتحسب بـ`formIsDirty(cleanSnapshot, snapshotRef)`،
       * و`cleanSnapshot` كان بيتحدّث في التهيئة بس (٩٤٦ · ١٠٠١ · ١٠٣٣ · ١٤٨٠) — فبعد الحفظ الشاشة
       * بتفضل تقارن بشكل الشاشة بشكل **قبل** الحفظ، وتقول فيه تعديلات مش محفوظة للأبد.
       * لحظة نجاح الكتابة هي بالظبط «الفاتورة كما اتحفظت»، فدي نقطة الأساس الجديدة.
       */
      cleanSnapshot.current = snapshotRef.current();
      /**
       * **فاتورة الشراء بتحدّث سعر شراء الصنف** (٢٦ ديسمبر ٢٠٢٦): قاعدة مينا المسجّلة (١٦ ديسمبر،
       * مؤكدة ٢٢ ديسمبر) — آخر سعر شراء، صافي بعد خصم السطر، على الوحدة الأساسية، وأوفلاين.
       * بتتنادى **بعد** ما الفاتورة تتحفظ فعلًا، فلو الحفظ فشل مفيش سعر بيتغيّر. البنود هي اللي
       * اتحفظت (`savedLines`) مش اللي على الشاشة.
       */
      if (setsPurchaseCost(inv.invoice_type)) {
        void applyPurchaseCosts({ invoice_type: inv.invoice_type, invoice_items: savedLines }).catch(() => undefined);
      }
      qc.setQueryData(["invoice", inv.id], {
        ...inv,
        invoice_items: savedLines,
      } as unknown as Invoice);
      // Show it on every list straight away instead of waiting for the history to download again.
      // **بالبنود** (٢٠ ديسمبر ٢٠٢٦): الصف اللي راجع من التعديل هو الفاتورة من غير بنودها، فالقايمة
      // كانت بتتكتب ببنود فاضية `[]` — وأي حساب بعدها بياخد الكمية القديمة = ٠.
      rememberInvoice(qc, { ...inv, invoice_items: savedLines } as unknown as Invoice);
      /**
       * **التعديل بيتكتب على نسخة الجهاز في نفس لحظة الحفظ** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc375:
       * فاتورة ٢ قطعة عدّلتها لـ٤ — الشاشة قالت ٤، وصف المستند على الجهاز فضل `qty: [2]` و
       * `total: 200` بـ`savedAt` قديم، وبعد ريلود رجعت ٢ والمخزون فضل ٨ بدل ٦).
       *
       * الكتابة كانت بتتساب لـ`adoptSavedInvoice` جوه بلوك `deviceCopy`، والبلوك ده بيتخطّى لما
       * `currentUserId()` و`lastUserId()` يرجّعوا null (الوضع المحلي)، أو لما أي خطوة بعده ترمي.
       * الفاتورة الجديدة كانت بتتكتب (مسار تاني)، والتعديل لأ — فالتعديل يضيع عند أول ريلود.
       *
       * الكتابة هنا **متزامنة ومنتظرة**، قبل أي خطوة اختيارية، وبمعرّف احتياطي — نفس قاعدة
       * «الحفظ هو الحقيقة»: اللي على الشاشة لازم يكون على الجهاز.
       */
      if (editing) {
        const editUid = storedUserId() ?? (await currentUserId().catch(() => null)) ?? (await lastUserId().catch(() => null));
        if (editUid) {
          const editLanded = await writeOfflineEntryVerified(editUid, `invoice:${editing.id}`, {
            data: { ...editing, ...payload, invoice_items: savedLines } as unknown as Invoice,
            savedAt: Date.now(),
          }).catch(() => false);
          if (!editLanded) {
            toast.error(t("التعديل ما اتحفظش على الجهاز — جرّب تحفظ تاني."));
            setSaving(false);
            return;
          }
          clearMissingDeviceCopy(editUid, editing.id);
        }
      }
      /**
       * **والكمية تتحرك على الجهاز في نفس اللحظة** (٢٢ ديسمبر ٢٠٢٦): الشراء بيزوّد والبيع بيخصم
       * بنفس الدالة اللي بتحسب الفاتورة المعلّقة، بدل ما الكمية تستنى قايمة الأصناف تترجع من
       * السيرفر — فمينا يشوف صنف اشتراه وكميته صفر.
       */
      // سعر الشراء في كارت الصنف: فاتورة شراء جديدة بس (التعديل للسيرفر، عنده شرط «الأحدث»).
      if (!editing && isPurchase) {
        applyPurchaseCostToDevice(qc, { ...inv, invoice_items: savedLines } as unknown as Invoice, savedLines);
      }
      /**
       * **الحفظ خلص — وأي استثناء بعده ممنوع يوقّف تعليم الطلبية** (٢٥ ديسمبر ٢٠٢٦).
       *
       * الترايس على vc290: `save:enter` بـ`order` سليم والفاتورة اتسجلت 00039، وبعد كده **مفيش
       * `save:order` ولا `mark:enter`** والخريطة `order-done-v1` فضلت `null` — يعني الطلبية فضلت
       * مفتوحة للأبد والزرار يظهر تاني (ودوسة تانية = فاتورة مكررة). الحاجة الوحيدة بين الكتابة
       * وبين تعليم الطلبية كانت **تطبيق المخزون على الجهاز** (`applyInvoiceStockToDevice` /
       * `applyInvoiceStockEdit`) ونسخة الجهاز — وكلهم مش جوه `try`. دلوقتي ملفوفين، والفشل بيتكتب
       * في `save:error` بدل ما يبلع الطلبية.
       */
      try {
      // **نقطة قياس**: وصلنا للبلوك اللي فيه تطبيق المخزون ولا لأ (سجل مقروء من التخزين).
      stockTrace("save:stock-block", { invoiceId: inv.id, fromQueueFallback, editing: !!editing, lines: savedLines.length });
      stockTrace("save:lines", { ids: savedLines.slice(0, 8).map((it) => String((it as { product_id?: string | null }).product_id ?? "")), qty: savedLines.slice(0, 8).map((it) => Number(it.qty) || 0) });
      /**
       * **الفاتورة اللي رجعت للطابور بتتكتب على الجهاز كمان** (٢٨ ديسمبر ٢٠٢٦، بوابة على
       * `87fc728c`: بعد فاتورة شراء ٨ أصناف، `invoices` لسه ١٠٬٨٣١ و`invoice:<id>` زاد واحد — يعني
       * المستند اتكتب والقايمة لأ، والفاتورة تبان كأنها راحت).
       *
       * السبب: في الوضع المحلي الحفظ بيرجع من الطابور (`fromQueueFallback`)، والقوايم بتتكتب من رد
       * السيرفر بس (`adoptSavedInvoice`). وشركة بمستخدم واحد مالهاش سيرفر أبدًا، فالصف ما بيتكتبش
       * خالص. القاعدة: **اللي اتحفظ على الجهاز يبقى مستند على الجهاز** — بيتكتب في القوايم فورًا
       * (`rememberLocalInvoice` بتكتب `invoice:<id>` وبتجمّع كتابة القوايم في الخلفية)، والصف يفضل
       * في الطابور برضه لحد ما يتقال إنه اتبعت.
       */
      if (fromQueueFallback) {
        const localUid = storedUserId();
        if (localUid) {
          void rememberLocalInvoice(localUid, { ...inv, invoice_items: savedLines } as unknown as Invoice)
            .catch((e) => orderTrace("save:localcopy", { message: String((e as { message?: string })?.message ?? e) }));
        }
      }
      if (editing) {
        /**
         * **المخزون ما يتحركش مرتين** (٢٨ ديسمبر ٢٠٢٦): لو الفاتورة دي حركتها اتسجلت قبل كده
         * (`stock_applied`)، والبنود بتتكتب دلوقتي لأول مرة، حركة البنود الجديدة **ما بتتطبقش** —
         * وإلا الكمية تتحرك على نفس الفاتورة مرتين. القرار محسوب قبل التأكيد (`rebuildStockEffect`)
         * ومكتوب للمستخدم على الشاشة.
         */
        if (linesRebuilt && !rebuildStock.movesStock) {
          stockTrace("save:rebuild-stock-skip", { invoiceId: editing.id, why: rebuildStock.why });
        } else
        // تعديل: الفرق بين الحالتين بس — الكمية القديمة متضمّنة في `products.qty` خلاص.
        applyInvoiceStockEdit(
          qc,
          editing as Invoice,
          (editing.invoice_items ?? []) as InvoiceItem[],
          { ...inv, invoice_items: savedLines } as unknown as Invoice,
          savedLines,
        );
      } else {
        applyInvoiceStockToDevice(qc, { ...inv, invoice_items: savedLines } as unknown as Invoice, savedLines);
      }
      // And written to the device itself, now: the screen's own cache entry is dropped when the
      // person leaves the screen, and a phone that goes offline a minute later could not open the
      // invoice he just made (it is newer than the saved lines of the reports, so those cannot
      // answer for it either).
      /**
       * **نسخة الجهاز في الخلفية، وفشلها بيبان** (٢٢ ديسمبر ٢٠٢٦). الفاتورة محفوظة على السيرفر
       * أو في الطابور قبل السطر ده، وكتابتها على الجهاز مش سبب يوقف الرجوع — بس مسار بيحفظ فلوس
       * ما يصحّش يفشل في السكوت: محاولة تانية، وبعدها الشارة على الفاتورة **وسطر في سجل الأخطاء**.
       */
      /**
       * **الكتابة على الجهاز ما تتعلّقش على معرّف واحد** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: فاتورة
       * شراء اتعملت والشاشة والمخزون اتحركوا، وفي IDB `invoices` فيها فاتورتين seed بس).
       * `currentUserId()` لو رجّع null كان `return` بيسيب الكتابة كلها — المستند يفضل في الطابور
       * والذاكرة بس. آخر مستخدم على الجهاز هو نفس صاحب البيانات، فبنستخدمه كاحتياطي.
       */
      const adoptUid =
        storedUserId() ??
        (await currentUserId().catch(() => null)) ??
        (await lastUserId().catch(() => null));
      const deviceCopy = (async () => {
        const write = async (uid: string) => {
          await adoptSavedInvoice(qc, uid, { ...inv, invoice_items: savedLines } as unknown as Invoice, savedItems);
          // والكشف كمان: نسخة الطرف المحفوظة كانت بتفضل من غير الفاتورة دي.
          await rememberLocalInvoice(uid, { ...inv, invoice_items: savedLines } as unknown as Invoice);
          /**
           * **تحقق بعد الكتابة من نفس المفتاح اللي الشاشة بتقرا منه** (٢٩ ديسمبر ٢٠٢٦، مينا:
           * «بحفظ ويقولي اتحفظت، وأفتحها يقولي الفاتورة غير موجودة»).
           *
           * الكتابة كانت متحققة، لكن الشاشة بتقرا `invoice:<id>` بمعرّف الشاشة، والكتابة بتحصل
           * بمعرّف الصف الراجع. لو الاتنين اختلفوا، الحفظ «ناجح» والفاتورة مش موجودة. التحقق هنا
           * بيقرا **بمفتاح الشاشة** بعد الكتابة، ويقارن الإجمالي والمدفوع وعدد البنود — ولو مش
           * مطابق بيرمي، والشاشة ما تقولش «اتحفظت».
           */
          const back = (await readOfflineEntry<Invoice>(`invoice:${inv.id}`, uid).catch(() => undefined)) as
            | { total?: unknown; paid_amount?: unknown; invoice_items?: unknown[] }
            | undefined;
          const backItems = Array.isArray(back?.invoice_items) ? (back!.invoice_items as Array<{ total?: unknown }>) : [];
          const backLines = backItems.length;
          const sameTotal = back ? Math.abs(round2(Number(back.total) || 0) - round2(Number(total) || 0)) <= 0.004 : false;
          const samePaid = back ? Math.abs(round2(Number(back.paid_amount) || 0) - round2(Number(paidForSave) || 0)) <= 0.004 : false;
          /**
           * **مجموع البنود المحفوظة = مجموع اللي على الشاشة** (٢٩ ديسمبر ٢٠٢٦): العدد لوحده مش
           * كفاية — سطر بسعر صفر أو بكمية غلط بيعدّي العدد. المقارنة على مجموع إجماليات السطور.
           */
          const wantSum = round2(savedLines.reduce((sum, it) => sum + (Number(it.total) || 0), 0));
          const haveSum = round2(backItems.reduce((sum, it) => sum + (Number(it.total) || 0), 0));
          const sameLinesSum = Math.abs(wantSum - haveSum) <= 0.05;
          if (!back || !sameTotal || !samePaid || backLines !== savedLines.length || !sameLinesSum) {
            throw new Error(
              `invoice-device-copy-verify:${inv.id}: total=${sameTotal} paid=${samePaid} lines=${backLines}/${savedLines.length} sum=${haveSum}/${wantSum}`,
            );
          }
          if (editing && String(inv.id) !== String(editing.id)) {
            // المعرّفين مختلفين: الصف بيتكتب تحت الاتنين لحد ما يبان أي واحد الشاشة بتقرا بيه.
            await writeOfflineEntryVerified(uid, `invoice:${editing.id}`, {
              data: { ...inv, invoice_items: savedLines } as unknown as Invoice,
              savedAt: Date.now(),
            }).catch(() => false);
          }
        };
        // **مفيش معرّف مستخدم = مفيش كتابة**: الحفظ ما يعدّيش في السكوت (كان `return` بيعدّي).
        if (!adoptUid) throw new Error("invoice-device-copy-no-user");
        try {
          await write(adoptUid);
        } catch (copyError) {
          console.warn("invoice device copy failed", inv.id, copyError);
          try {
            await write(adoptUid);
          } catch (retryError) {
            console.warn("invoice device copy retry failed", inv.id, retryError);
            // ما فشلتش في السكوت: الشارة على شاشة الفواتير + سطر في سجل الأخطاء.
            noteMissingDeviceCopy(adoptUid, inv.id);
            logBoundaryError(retryError, `invoice-device-copy:${inv.id}`);
            throw retryError;
          }
        }
      })();
      /**
       * **الشاشة ما تروحش لشاشة الفاتورة قبل ما الكتابة تثبت** (٢٩ ديسمبر ٢٠٢٦). كانت `void`،
       * يعني نافذة بترجع فيها الشاشة والكتابة لسه ما ثبتتش — والحفظ يقول «اتحفظت» على وعد.
       */
      try {
        await deviceCopy;
      } catch (copyFailure) {
        orderTrace("save:device-copy-failed", { invoiceId: inv.id, editing: editing?.id ?? null });
        logBoundaryError(copyFailure, `invoice-device-copy-failed:${inv.id}`);
        toast.error(t("الفاتورة ما اتكتبتش على الجهاز — الحفظ ما تمّش. جرّب تحفظ تاني."));
        setSaving(false);
        return;
      }
      orderTrace("save:ids", { editingId: editing?.id ?? null, savedId: inv.id, queued: fromQueueFallback });
      } catch (postSaveError) {
        const err = postSaveError as { message?: string; stack?: string };
        orderTrace("save:error", {
          where: "after-write",
          message: String(err?.message ?? postSaveError),
          stack: String(err?.stack ?? "").slice(0, 600),
        });
        logBoundaryError(postSaveError, `invoice-after-save:${inv.id}`);
      }
      // The order this invoice came from is done now, and remembers which invoice it became. A failure
      // here never undoes the saved invoice: it only leaves the order marked as still waiting.
      orderTrace("save:order", { order, editing, invoiceId: inv.id, uid: storedUserId() });
      if (order && !editing) {
        /**
         * **أي استثناء بعد الحفظ بيتكتب في الترايس** (٢٥ ديسمبر ٢٠٢٦): القياس على vc290 ورّانا
         * `save:enter` بـ`order` سليم و`mark:enter` مش ظاهر خالص — يعني حاجة قبل البلوك ده رمت أو
         * خرجت. الرسالة والـstack بيتكتبوا في `save:error`، و`mark:done` بيتكتب في `finally`.
         */
        /**
         * **الخريطة بتتكتب الأول** (٢٥ ديسمبر ٢٠٢٦، vc289): كانت بتتكتب بعد `markQueuedOrderInvoiced`
         * و`markOrderInvoicedOnDevice`، وأي واحدة فيهم لو رمت استثناء (الشركة المحلية مالهاش سيرفر)
         * الخريطة ما كانتش تتكتب أبدًا ⇒ الطلبية تفضل «مفتوحة» للأبد والزرار يفضل يظهر — ودوسة تانية
         * = فاتورة مكررة. الحالة اللي الشاشة بتقراها بتتكتب الأول، والباقي بعدها في try/catch.
         */
        const queuedUidForOrder = storedUserId();
        orderTrace("mark:enter", { uid: queuedUidForOrder ?? null, order, invoiceId: inv.id });
        try {
          // **مكانش جوه try** (٢٥ ديسمبر ٢٠٢٦): لو رمت استثناء متزامن، `saveInner` يرفض بعد ما
          // الفاتورة اتحفظت — الشاشة تفضل «بتحفظ» والطلبية تفضل مفتوحة. دلوقتي بتتسجل في الترايس.
          // **حتى من غير مستخدم** (٢٥ ديسمبر ٢٠٢٦): في الوضع المحلي `storedUserId()` بترجع `null`،
          // والشرط ده كان بيمنع الكتابة ⇒ الطلبية تفضل «مفتوحة» بعد ما بقت فاتورة. الدالة بتستخدم
          // مفتاح `local` لما مفيش مستخدم، فالشرط اتشال.
          /**
           * **الرقم اللي الفاتورة اتسجلت بيه فعلًا** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: الطلبية بتتحول
           * فاتورة والماركر `{"done":true,"invoiceId":null}` والطلبية تختفي من التبويبات).
           *
           * في الوضع المحلي الفاتورة بتتحفظ في الطابور، ومعرّفها `localId` مش `id` — فـ`inv.id`
           * كان `undefined`، والماركر يتكتب بلا رقم. الماركر بياخد `localId` لو `id` مش موجود.
           */
          markOrderDoneOnDevice(queuedUidForOrder ?? "", order, inv.id ?? (inv as { localId?: string }).localId ?? "");
        } catch (e) {
          const err = e as { message?: string };
          orderTrace("save:error", { where: "markOrderDoneOnDevice", message: String(err?.message ?? e) });
          logBoundaryError(e, `order-done-map:${order}`);
        }
        try {
          // الطلبية اللي لسه في الطابور مالهاش صف على السيرفر: بتتعلم «تمت» على الجهاز كمان.
          if (queuedUidForOrder) markQueuedOrderInvoiced(queuedUidForOrder, order, inv.id);
        } catch (e) {
          logBoundaryError(e, `order-queued-done:${order}`);
        }
        try {
          // **وعلى الجهاز كمان** (٢٥ ديسمبر ٢٠٢٦، vc283): الطلبية اللي خلصت من الطابور (اتبعتت أو
          // الشركة محلية) مكانت بتفضل «مفتوحة» للأبد، والزرار يفضل يظهر — ودوسة تانية = فاتورة مكررة.
          void markOrderInvoicedOnDevice(order, inv.id).then(() => qc.invalidateQueries({ queryKey: ["orders"] }));
        } catch (e) {
          logBoundaryError(e, `order-device-done:${order}`);
        }
        // The invoice is saved already: the order is told in the background, and a failure says so
        // without holding the screen.
        void markOrderInvoiced(order, inv.id)
          .then(() => qc.invalidateQueries({ queryKey: ["orders"] }))
          .catch(() => toast.error(t("الفاتورة اتحفظت — تعذر تعليم الطلبية")));
        orderTrace("mark:done", { order, key: queuedUidForOrder ? `order-done-v1:${queuedUidForOrder}` : null });
      }
      // The quotation this invoice came from is used up: leaving it open let a second tap invoice
      // the same offer again, and the customer owed the money twice.
      if (quote && !editing && !isQuote) {
        const queuedUidForQuote = storedUserId();
        if (queuedUidForQuote) markQueuedQuotationInvoiced(queuedUidForQuote, quote, inv.id);
        void markQuotationInvoiced(quote, inv.id)
          .then(() => qc.invalidateQueries({ queryKey: ["quotations"] }))
          .catch(() => toast.error(t("الفاتورة اتحفظت — تعذر تعليم عرض السعر")));
      }
      // The manager's alert for a big sale: the phone writes it too, so it no longer depends on the
      // database trigger alone. After the save, so a slow alert can never hold «جارٍ الحفظ».
      void notifyLargeInvoiceOnce({
        id: inv.id,
        number: inv.number ?? null,
        total: Number(inv.total) || 0,
        invoice_type: inv.invoice_type,
      })
        .then(() => qc.invalidateQueries({ queryKey: ["notifications"] }))
        .catch(() => undefined);
      if (!editing) {
        // A visit is a side effect of the sale, not part of saving it. The invoice is done the moment
        // the server has it, so this runs after the screen has moved on: a slow visit write can never
        // hold «جاري الحفظ» or the confirmation. The saved invoice carries the customer the database
        // created for a newly typed name.
        // The visit belongs to the invoice's own day, not to the moment it was typed: an invoice
        // dated back to yesterday would otherwise count as a visit today, and «زيارات اليوم»
        // would credit him for a customer he saw yesterday.
        void recordVisitForInvoice(
          {
            invoice_type: inv.invoice_type,
            party_id: inv.party_id,
            party_name: inv.party_name ?? "",
          },
          new Date(inv.created_at),
        )
          .then((wrote) => {
            if (wrote) void qc.invalidateQueries({ queryKey: ["visits"] });
          })
          .catch(() => undefined);
      }
      if (creditOverride && !editing) {
        // Tell the managers a credit limit was overridden.
        pushNotification("credit_limit", creditAlertText(inv.number ?? numberRef.current?.number), inv.id).catch(() => undefined);
      }
      // The invoice is saved: say so and move at once. Refreshing the lists behind him is not
      // something he should wait for, so it runs after the screen has changed.
      toast.success(editing ? t("تم تعديل الفاتورة") : t("تم حفظ الفاتورة"));
      beforeLeaveSaved();
      /**
       * **المستند يفضل مفتوح** (٢٩ ديسمبر ٢٠٢٦، ٤٤٥): مفيش طيران على صفحة الفاتورة. الشاشة تفضل
       * بالبنود زي ما هي، والزرار يقول «تم الحفظ» ثانيتين، والرابط بيتغيّر لوضع «تعديل» على نفس
       * الفاتورة (`replace`) — فمفيش نسخة تانية لو دوس حفظ تاني، ومفيش قايمة ناقصة.
       */
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2_000);
      if (!editing) {
        void navigate({
          to: "/new-invoice",
          search: { type: kind, edit: String(inv.id) },
          replace: true,
        });
      }
      // The task is finished and the screen has moved on: the one place a full-screen ad belongs.
      interstitialAtBreak();
      /**
       * **التحديث بعد الحفظ على قد اللي اتغيّر، مش «كل حاجة»** (٢٤ ديسمبر ٢٠٢٦): `invalidateQueries()`
       * بلا مفتاح كان بيخلّي كل قايمة (فواتير · بنود · أصناف · مخزون · أطراف · سندات) تتقرا من
       * الميرور من أول وجديد في نفس لحظة فتح شاشة الفاتورة — على ١٠٧٣٤ فاتورة ده تجميد.
       * اللي بيتحدّث هنا هو اللي الفاتورة بتحرّكه فعلًا؛ الباقي (عروض · طلبيات · إشعارات · زيارات)
       * بيتحدّث في مكانه، والأرصدة بعد ثانية ونص زي ما كانت.
       */
      /**
       * **المفاتيح اللي كانت بتفضل قديمة** (٢٩ ديسمبر ٢٠٢٦، قياس على ٤٤٦): الفاتورة بتتحفظ والقايمة
       * والعدّاد ما بيتحركوش — `doc_counts` (عدّاد «cash_sale 6,587») و`invoices_page` (أول ٣٠٠ صف
       * اللي الشاشة بترسم منهم) مفاتيحهم **مش تحت `["invoices"]`**، فالإبطال كان بيسيبهم على حالهم
       * لحد ريلود كامل.
       */
      for (const key of [
        "invoices",
        "invoices_page",
        "invoices_full",
        "invoices_recent",
        "doc_counts",
        "home_summary",
        "party_balances",
        "invoice_items",
        "products",
        "product_stock",
        "parties",
        "payments",
        "settings",
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      /**
       * الأرصدة اللي الفاتورة دي حركتها: تتقرأ تاني، بس بعد ثانية ونص — كانت بتتبعت في نفس لحظة
       * `navigate` مع `invalidateQueries()` لكل حاجة، فأربع قراءات بتزاحم تحميل شاشة الفاتورة
       * الجديدة. التأخير بسيط بالقصد: الرصيد اللي بيشوفه بعد الحفظ لازم يبقى صح.
       */
      setTimeout(() => refreshBalancesNow(qc), 1_500);
    } catch (e) {
      // The type change is the one step that stops the save: nothing else was written, the invoice is
      // still as it was, and saying so is the difference between a save that failed and a save that
      // silently kept the old due.
      if (e instanceof StaleEditError) {
        // مفيش كتابة ومفيش طابور: التعديل ده مبني على نسخة قديمة، وتنفيذه بيمسح شغل الجهاز التاني.
        // مفيش «جرّب تاني» — اللي ينفع هو النسخة الجديدة.
        setStaleId(editing?.id ?? null);
        stockTrace("save:return", { line: 4047 });
        return;
      }
      if (e instanceof KindSwitchError) {
        toast.error(t("مش قادر أغيّر نوع الفاتورة (نقدي/آجل) — الفاتورة زي ما هي. جرّب تاني."));
        stockTrace("save:return", { line: 4051 });
        return;
      }
      // A save that fails while the phone still thinks it is online is not thrown away: it waits on
      // the device under the same key, so sending it later cannot make a second invoice.
      if (queuedUid && !editing && !isDefiniteRejection(e)) {
        // No answer, a lost connection, a gateway error: the invoice is already parked on the device
        // under its key. It is a saved sale, not a failure, and the list shows it at once.
        toast.success(isLocalOnly() ? t("اتحفظت على الجهاز") : t("اتحفظت على الجهاز وهتتبعت لوحدها أول ما الاتصال يثبت"));
        beforeLeaveSaved();
        /** المستند يفضل مفتوح (٤٤٦): نفس المفتاح، فمفيش مستند تاني. */
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2_000);
        stockTrace("save:return", { line: 4061 });
        return;
      }
      // An edit that got no answer (not a refusal) waits on the device and is sent by itself. The
      // edit is idempotent: it sets the same values again, so a late answer cannot double anything.
      if (editing && editAttempt.current && !isDefiniteRejection(e)) {
        const uid = await currentUserId();
        if (uid) {
          const prior = queuedUpdateFor(readQueue(uid), editing.id);
          enqueueInvoiceUpdate(uid, editing.id, editAttempt.current.payload as never, editAttempt.current.items, Date.now(), editedParts, (prior?.before as never) ?? {
            invoice_type: editing.invoice_type,
            party_id: editing.party_id,
            total: editing.total,
            paid_amount: editing.paid_amount,
          }, undefined, (editing as { updated_at?: string | null }).updated_at ?? null, editing.number ?? null, editing.created_at ?? null);
          toast.success(isLocalOnly() ? t("التعديل اتحفظ على الجهاز") : t("التعديل اتحفظ على الجهاز وهيتبعت لوحده أول ما الاتصال يثبت"));
          beforeLeaveSaved();
          navigate({ to: "/invoice/$id", params: { id: editing.id }, replace: true });
          window.dispatchEvent(new Event("oqueue-flush"));
          stockTrace("save:return", { line: 4079 });
          return;
        }
      }
      // نفس القاعدة: الصف بيتشال (هيترجع يتسجل في `keepFailedSave`) من غير ما يتسجل «محذوف» —
      // كان هنا إن فاتورة اتحفظت على الجهاز بعد انقطاع تتحوّل لمحذوفة أول ما الرفض/الانقطاع يحصل.
      if (queuedUid && !editing) dropLocalQueued(queuedUid, [saveKey.current]);
      const queued = queuedUid ? false : await keepFailedSave(e);
      if (queued)
        toast.success(
          isLocalOnly() ? t("اتحفظت على الجهاز") : t("مقدرناش نبعت الفاتورة دلوقتي — اتحفظت على الجهاز وهتتبعت لوحدها أول ما النت يرجع"),
        );
      // Only something the data itself cannot be accepted for ends here, and what he typed stays on screen.
      else if (isDefiniteRejection(e)) toast.error(userFacingError(e) || t("الفاتورة ما اتقبلتش. راجع البيانات وحاول تاني."));
      else toast.error(t("تعذر حفظ الفاتورة. تأكد من الاتصال وحاول مرة أخرى."));
      if (!queued && e instanceof Error && e.message) console.warn(e.message);
    } finally {
      markSaveInFlight(false);
      setSaving(false);
    }
  };

  /**
   * **الحفظ بيتقاس كل مرة** (٢٢ ديسمبر ٢٠٢٦، مينا: «الحفظ بياخد وقت»): من ضغطة «دفع» لحد ما الفاتورة
   * تتكتب وتقفل — سطر واحد في سجل قياسات الشاشات، حتى لو كان سريع.
   */
  /**
   * الحفظ اللي اتأجل رندر واحد (عشان الكتابات المعلّقة توصل للبنود) بيكمّل من هنا — بالـ`saveInner`
   * بتاع الرندر الجديد، يعني ببنود وإجماليات محسوبة من نفس القائمة (٢٤ ديسمبر ٢٠٢٦، vc270).
   */
  useEffect(() => {
    /**
     * **البوابة بتتفتح دايماً، قبل أي شرط** (٢٨ ديسمبر ٢٠٢٦، عيب مينا: «جاري الحفظ وما اتحفظش»).
     *
     * كانت بتتفتح جوه `if (pendingSave.current)`. فلو الإفكت اشتغل بعد ما العلم اتصفّر (نداء حفظ
     * تاني، أو الحوار رندر من جديد)، كان بيرجع من غير ما ينادي `resume()` — والوعد اللي `saveInner`
     * مستنيه ما بيتحلّش أبدًا: الزرار واقف على «جاري الحفظ»، مفيش مستند، ومفيش رسالة. نفس العلّة
     * اللي في تعليق `save-gate.ts` بالحرف. الفرّج الأول، وبعدين قرّر.
     */
    const releaseNow = saveGate.current.resume();
    if (!pendingSave.current) {
      releaseNow?.();
      stockTrace("save:return", { line: 4119 });
      return;
    }
    pendingSave.current = false;
    // **البوابة تتفتح قبل النداء** (٢٥ ديسمبر ٢٠٢٦، vc272): قبل كده النداء الجديد كان بيلاقيها لسه
    // مقفولة فيستنى نفسه للأبد — الزرار يتداس ومفيش مستند ومفيش رسالة.
    void saveInner().finally(() => releaseNow?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  /**
   * **زرار الحفظ ما يفضلش مقفول** (٢٩ ديسمبر ٢٠٢٦، سؤال الوالد: «لما الحارس يرفض، الزرار بيرجع شغال
   * ولا بيفضل مقفول؟»). كل فرع رفض بينضّف `saving` بنفسه، وأي فرع جديد ينسى السطر بيسيب مينا واقف
   * قدام فاتورة مش عارف يحفظها. الغلاف ده شبكة أمان: `saving` بيرجع false في **كل** الحالات — رفض،
   * خطأ، أو خروج مبكر.
   */
  /**
   * **«جاري الحفظ...» ما تفضلش للأبد** (٢٩ ديسمبر ٢٠٢٦، مينا واقف على فاتورة مدفوعة ١٨٠٠ من ٦٢٠).
   *
   * `saving` بيترجع false لما `saveInner()` تخلص — ولو خطوة جواها ما رجعتش أبدًا (كتابة على القرص
   * اتعلّقت، قراءة طرف ما ردّتش، أو حوار مستني رد ما جاش)، الزرار يفضل مقفول ومفيش رسالة. الغلاف
   * ده **سقف** على الزرار مش على الحفظ: بعد ١٥ ثانية الزرار يرجع شغال ورسالة تقول الحقيقة — والحفظ
   * الأصلي بيكمّل في الخلفية زي ما هو، فمفيش حفظ بيتلغى.
   */
  const save = () => {
    const run = timed("save", "حفظ كامل", () => saveInner().finally(() => setSaving(false)), 0);
    const watchdog = setTimeout(() => {
      setSaving(false);
      toast.error(
        t("الحفظ واخد وقت أطول من المعتاد — راجع قايمة الفواتير قبل ما تحفظ تاني، عشان ما تتسجلش مرتين."),
      );
    }, 15_000);
    void run.finally(() => clearTimeout(watchdog));
    return run;
  };

  /** «حفظ» in the question: save, and only then leave. A save that fails keeps him here. */
  const leaveSaving = async () => {
    leavingAfterSave.current = true;
    await save();
    if (mountedRef.current && !savedOk.current) {
      leavingAfterSave.current = false;
      blocker.reset?.();
    }
  };

  /** «تجاهل التعديلات» in the question: throw the edit away and go where he was going. */
  const discardAndLeave = () => {
    if (edit) clearInvoiceDraft(edit);
    else if (newDraftKey) clearInvoiceDraft(newDraftKey);
    setDraftNotice(false);
    leavingAfterSave.current = true;
    blocker.proceed?.();
  };

  /** «تجاهل التعديلات» on the bar: the invoice as saved, without the restored edit. */
  const discardKeptEdit = () => {
    if (!edit) return;
    clearInvoiceDraft(edit);
    setDraftNotice(false);
    beforeLeaveSaved();
    navigate({ to: "/invoice/$id", params: { id: edit } });
  };

  /**
   * «دفع» on an edit is a receipt, not a save: it opens the party's statement with the receipt
   * dialog already up, so the money is written where money is written.
   */
  const goCollect = () => {
    const partyId = editing?.party_id ?? selected?.id;
    if (!partyId) return;
    const side: "customers" | "suppliers" = isPurchase ? "suppliers" : "customers";
    navigate({ to: "/statement/$kind/$id", params: { kind: side, id: partyId }, search: { pay: true } });
  };

  const selectParty = (p: Party) => {
    setPartyId(p.id);
    setPartyName(p.name);
    setShowParties(false);
  };

  const discountAmountShown = discountPct ? discountValue : discountAmount;
  const discountPctShown = shownPercent({ mode: discountMode, amount: discountAmount, percent: discountPercent, subtotal });
  // «القطع» = الكمية × معامل الوحدة: ٢ كرتونة (١٢) = ٢٤ قطعة، زي اللي المخزون بيتحرك بيه.
  const qtyTotal = piecesTotal(items);
  const canPay = !isQuote;
  // هل رجّع كاش للعميل؟ إشعار دائن افتراضيًا: الخزنة ما تتلمسش غير لما يتأكد إنه رد فلوس.
  const [refundCash, setRefundCash] = useState(false);
  /**
   * **البيع النقدي: ردّ الكاش إجباري** (٢٣ ديسمبر ٢٠٢٦، قرار مينا): عميل دفع نقدي، فإشعار دائن على
   * حسابه مالوش معنى — فلوسه لازم ترجع له من الخزنة، والعلامة بتتقفل في الحالة دي.
   */
  /**
   * **قفل «ردّ الكاش» للبيع بس** (٢٥ ديسمبر ٢٠٢٦، مراجعة الفلوس): القرار (٢٣ ديسمبر) كان عن
   * **عميل** دفع نقدي — إشعار دائن على حسابه مالوش معنى. لكن نفس القفل كان شغال على **مرتجع
   * الشراء** كمان، فالمندوب يعمل مرتجع شراء عادي ويلاقي العلامة متعلّمة من الأول ⇒ **كاش بيخرج من
   * الخزنة من غير ما هو اختار**. للمورد الإشعار الدائن اختيار حقيقي، فالافتراضي فاضي.
   */
  const refundCashLocked = isReturnType && !isPurchase && source?.invoice_type === "cash_sale";
  /**
   * **الفاتورة غير المدفوعة: الخانة متعطلة** (٢٤ ديسمبر ٢٠٢٦، قرار مينا). العلامة كانت بتتقبل
   * وتتجاهل: إشعار دائن بيمسح الدين، ومفيش كاش بيخرج، والتقرير بيقول «رد كاش = ٠» — العميل يبقى
   * خد الاتنين. السبب مكتوب جنب الخانة من نفس الدالة اللي المستند والتقرير بيستخدموها.
   */
  /**
   * **«المدفوع على الأصل» = اللي اتدفع فعلًا، مش العمود لوحده** (٢٩ ديسمبر ٢٠٢٦، مراجعة شاشة الفاتورة).
   *
   * السقف كان بيقرا `source.paid_amount` الخام، وده مش «المدفوع» في حالتين معروفتين:
   * - **فاتورة اتقضت بسند قبض مربوط بيها** (`payments.invoice_id`): العمود بيفضل صفر، والورق
   *   والشاشة بيقولوا «مدفوع ١٠٠٠» (`invoiceBalance` ← `linkedPaidToInvoice`). المرتجع كان بيعطّل
   *   «ردّ الكاش» ويكتب «الفاتورة مش مدفوعة — مفيش كاش اتدفع يترد»، والعميل ياخد إشعار دائن بدل فلوسه.
   * - **بيع نقدي قديم مكتوب `paid_amount = 0`**: `paidOnInvoice` بتعامله مدفوع بالكامل، والعمود بيقول صفر.
   * السقف بقى نفس رقم «المدفوع» اللي على الفاتورة، فالشاشتين ما يختلفوش على كلمة واحدة.
   */
  const sourcePaidOnSource = source
    ? round2(
        paidOnInvoice(source) + linkedPaidToInvoice(source.id, payments, isPurchase ? "supplier" : "customer"),
      )
    : null;
  const refundBlockReason = cashRefundBlockReason({
    isReturn: isReturnType,
    hasSource: !!source,
    sourcePaid: sourcePaidOnSource,
  });
  useEffect(() => {
    if (refundCashLocked) setRefundCash(true);
    if (refundBlockReason) setRefundCash(false);
  }, [refundCashLocked, refundBlockReason]);
  /**
   * **حالة إعادة إدخال البنود لازم تكون فوق أي `return`** (٢٨ ديسمبر ٢٠٢٦): الشاشة فيها خروجين مبكرين
   * (مرتجعات مش محمّلة، وتعديل فاتورة مش موجودة). أي `useState` بعدهم بيخلي عدد الـhooks يختلف بين
   * الرندرين — وReact بيرمي «Rendered fewer hooks than expected»، يعني الشاشة تقع. الحالتين دول هما
   * بالظبط اللي مينا شافهم «تعذر تحميل الصفحة».
   */
  const [rebuildAsk, setRebuildAsk] = useState(false);
  const [rebuildConfirmed, setRebuildConfirmed] = useState(false);
  // فاتورة تانية على نفس الشاشة: التجميد والتأكيد بيبدأوا من الأول.
  useEffect(() => {
    rebuildFrozen.current = false;
    setRebuildConfirmed(false);
    setRebuildAsk(false);
  }, [edit]);

  // زرار الحفظ في آخر الشاشة: المرتجع وعرض السعر والتعديل بيعرضوا زرار صريح، والبيع والشراء
  // بيسيبوا الحفظ لحوار «دفع» لأن الفلوس بتتحدد هناك.
  const saveAction = saveActionFor({ editing: !!editing, isReturn: isReturnType, isQuote });
  /** An edited invoice can still take money: a named party and something left to collect. */
  // فاتورة ١٠٠٠ عليها سند مربوط ٤٠٠: الباقي ٦٠٠، مش ١٠٠٠ (عيب ١٢، ١٨ ديسمبر ٢٠٢٦).
  /**
   * **السند المربوط بالفاتورة بيتخصم من «الباقي» في حوار «دفع» كمان** (٢٩ ديسمبر ٢٠٢٦).
   *
   * حوار «دفع» في شاشة التعديل كان بيعرض `remainingOf(total, paid)` لوحده — ففاتورة ١٠٠٠ عليها سند
   * قبض مربوط ٤٠٠: قايمة الفواتير وشاشة الفاتورة بيقولوا **٦٠٠** (`invoiceRemaining` −
   * `linkedPaidToInvoice`، وقاعدة عيب ١٢ في ١٨ ديسمبر)، والحوار بيقول **١٠٠٠** — واللي بيقرا الرقم
   * ده بيحصّل ٤٠٠ زيادة. رقم واحد في مكان واحد: نفس الخصم اللي «دفع» بيتفتح على أساسه.
   */
  const linkedPaidOnEditing = editing?.id
    ? linkedPaidToInvoice(editing.id, payments, isPurchase ? "supplier" : "customer")
    : 0;
  const collectible = collectibleOnEdit(editing ?? null, linkedPaidOnEditing);
  // What is still owed, from the figure this save will write — not from the form's cash-mode total.
  // A نقدي invoice keeps the money it was paid (the edit never rewrites «المدفوع»), so adding an
  // item leaves a remainder: reading it off `paidNow` showed «الباقي ٠» on a screen that was about
  // to save ١٠٥ and print it (Mena, 14 December 2026).
  // نفس دالة المكتبة: صيغة تانية لـ«المتبقي» في الشاشة كانت بتعمل فرق بعدين.
  /**
   * **+ نصيب السندات غير المربوطة** (٢٩ ديسمبر ٢٠٢٦): الشاشة والقايمة بقوا بيسقطوا التوزيع، ولازم
   * الحوار هنا يقول نفس الرقم — وإلا يبقى رقمين لنفس الفاتورة في نفس البرنامج.
   */
  const editFifoShare = useMemo(() => {
    if (!editing?.id || !selected?.id) return 0;
    const partyInvoicesForAlloc = (partyOwnInvoices ?? []) as Invoice[];
    if (!partyInvoicesForAlloc.length) return 0;
    return allocatePaidToInvoices(partyInvoicesForAlloc, payments).get(String(editing.id)) ?? 0;
  }, [editing?.id, selected?.id, partyOwnInvoices, payments]);
  const remainingNow = isReturnType
    ? 0
    : Math.max(round2(remainingOf({ total, paid_amount: paidToSave }) - round2(linkedPaidOnEditing + editFifoShare)), 0);

  // Without the returns already made, the screen cannot say what is left to return - better to say
  // it is not loaded than to let him hand back more than he took.
  if (return_of && returnsFailed) {
    return (
      <div className="p-4">
        <NotLoadedState what={t("مرتجعات الفاتورة")} queryKey={["returns_of", return_of]} />
      </div>
    );
  }

  // **ممنوع إنشاء فاضي في مسار التعديل**: الفاتورة مش موجودة على الجهاز، أو موجودة من غير بنودها.
  if (edit && !editing) {
    return (
      <div className="p-4">
        <PageHeader back backTo={`/invoice/${edit}`} title={t("تعديل الفاتورة")} />
        {editWaited ? (
          <>
            <p className="mt-4 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
              {t("الفاتورة مش موجودة على الجهاز — مش هينفع تتعدّل من غيره. ارجع للفاتورة وحاول تاني لما تكون محمّلة.")}
            </p>
            <Button className="mt-3 w-full" variant="outline" onClick={() => navigate({ to: "/invoice/$id", params: { id: edit } })}>
              {t("رجوع للفاتورة")}
            </Button>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{t("الفاتورة لسه بتتقرا…")}</p>
        )}
      </div>
    );
  }
  /**
   * **البنود مش على الجهاز؟ التعديل بيفضل شغال — على الرأس بس** (٢٠ ديسمبر ٢٠٢٦، قاعدة مينا: كل حاجة
   * أوفلاين). الحالة دي نادرة (البنود بتتنزّل مع الميرور)، ولو حصلت بنقول للمستخدم بصراحة إن البنود
   * مش هتتلمس، والحفظ بيكتب الرأس على الجهاز من غير ما يمسس بنود الفاتورة.
   */
  const linesUnknown = !!edit && !!editing && (editing.invoice_items?.length ?? 0) === 0 && Number(editing.total) > 0;
  /**
   * **ممنوع الحفظ على فاتورة ناقصة** (٢٠ ديسمبر ٢٠٢٦، مينا على vc182: «تعديل 10752» فتح بالعنوان
   * والتاريخ والمبلغ، والعميل والبنود فاضيين — والحفظ كان هيمسحهم من فاتورة ١٠٥٥ جنيه).
   *
   * القاعدة: لو العميل أو البنود اللي على الفاتورة الأصلية مش محمّلين، زرار الحفظ مقفول، والسبب
   * مكتوب على الشاشة. ده أهم من أي إصلاح تاني في المسار.
   */
  /**
   * **القفل على العميل ما يفضلش مقفول للأبد** (٢٠ ديسمبر ٢٠٢٦، مينا على vc183: «العميل مش محمّل على
   * الجهاز — الحفظ مقفول» على فاتورة 10755). الفاتورة بتحمل `party_id` و`party_name`، فلو الاسم
   * موجود على الفاتورة مفيش داعي نقفل: الشاشة بتعرضه، والحفظ بيحتفظ بالطرف اللي على الفاتورة.
   */
  const partyVisible = !!partyId || partyName.trim().length > 0 || !!editing?.party_name;
  const editMissingParty = !!edit && !!editing && !!editing.party_id && !partyVisible;
  const editMissingItems = linesUnknown || (!!edit && !!editing && (editing.invoice_items?.length ?? 0) > 0 && items.length === 0);
  /**
   * **إعادة إدخال بنود فاتورة محفوظة من غير بنود** (٢٨ ديسمبر ٢٠٢٦، البوابة: ٣٧٥ فاتورة في ملف مينا
   * الحفظ عليها مقفول للأبد). الحفظ ما بيفتحش غير لما المستخدم يقول صراحةً إنه قرا الأرقام وأكّد —
   * ومفيش أي رقم على الفاتورة بيتغيّر قبل التأكيد.
   */
  const rebuildSummary = rebuildLinesSummary({
    currentTotal: Number(editing?.total) || 0,
    currentPaid: Number(editing?.paid_amount) || 0,
    proposedTotal: round2(items.reduce((sum, it) => sum + (Number(it.total) || 0), 0)),
  });
  const rebuildStock = rebuildStockEffect({
    stockApplied: (editing as { stock_applied?: boolean | null } | null)?.stock_applied === true,
    units: round2(items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0)),
  });
  const linesRebuilt = linesUnknown && rebuildConfirmed && items.length > 0;
  const editGate = editSaveGate({
    editRequested: !!edit,
    loaded: !!editing,
    missingParty: editMissingParty,
    missingItems: editMissingItems,
    linesRebuilt,
  });
  const editIncomplete = editGate.blocked;
  /**
   * **نص القفل ما يوعدش بحاجة مستحيلة** (٢٨ ديسمبر ٢٠٢٦، بوابة: فاتورة بلا بنود والميرور مش موجود ⇒
   * البانر بيقول «الحفظ مقفول لحد ما تتقرا كاملة» وده ما هيحصلش أبدًا، والزرار مقفول، فمفيش طريق).
   * لما البنود مش موجودة أصلًا، النص بيقول الحقيقة ويوجّه للزرار اللي بيفتح الحفظ.
   */
  const editIncompleteText = editGate.why === "loading"
    ? t("الفاتورة لسه بتتحمّل من الجهاز")
    : editMissingParty
    ? (isPurchase
        ? t("المورد مش محمّل على الجهاز — الحفظ مقفول لحد ما الفاتورة تتقرا كاملة")
        : t("العميل مش محمّل على الجهاز — الحفظ مقفول لحد ما الفاتورة تتقرا كاملة"))
    : t("بنود الفاتورة دي مش على الجهاز أصلًا — اكتبها من زرار «أدخل بنود الفاتورة دي» تحت، وبعد ما تأكد الحفظ بيفتح");

  return (
    <div className="nv pb-44">
      {editIncomplete && (
        <p className="mx-3 mt-2 rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs font-semibold text-destructive-deep">
          {editGate.why === "items"
            ? editIncompleteText
            : t("لسه بنقرا الفاتورة — {why}. الحفظ مقفول لحد ما تكتمل، عشان ما يتمسحش أي بيانات.", { why: editIncompleteText })}
        </p>
      )}
      {linesUnknown && !rebuildConfirmed && (
        <div className="mx-3 mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          <p>
            {isPurchase
              ? t("بنود الفاتورة دي مش على الجهاز — التعديل ده بيحفظ الرأس بس (المورد والتاريخ والخصم)، والبنود هتفضل زي ما هي.")
              : t("بنود الفاتورة دي مش على الجهاز — التعديل ده بيحفظ الرأس بس (العميل والتاريخ والخصم)، والبنود هتفضل زي ما هي.")}
          </p>
          {!rebuildAsk ? (
            <button
              type="button"
              className="mt-2 rounded-lg border border-warning/60 bg-card px-3 py-1.5 text-xs font-bold text-foreground"
              onClick={() => setRebuildAsk(true)}
            >
              {t("أدخل بنود الفاتورة دي")}
            </button>
          ) : (
            <div className="mt-2 rounded-lg bg-card p-2.5 text-foreground">
              <p className="text-xs font-bold">{t("قبل ما تكتب: دي أرقام الفاتورة اللي محفوظة دلوقتي، واللي هتبقى عليه")}</p>
              <div className="mt-1.5 grid grid-cols-2 gap-1 text-xs">
                <span>{t("الإجمالي الحالي:")}</span>
                <span className="font-bold"><Money value={rebuildSummary.currentTotal} settings={settings} /></span>
                <span>{t("المدفوع الحالي:")}</span>
                <span className="font-bold"><Money value={rebuildSummary.currentPaid} settings={settings} /></span>
                <span>{t("الإجمالي من بنودك:")}</span>
                <span className="font-bold"><Money value={rebuildSummary.proposedTotal} settings={settings} /></span>
                <span>{t("الفرق:")}</span>
                <span className="font-bold"><Money value={rebuildSummary.difference} settings={settings} /></span>
                <span>{t("الباقي بعد بنودك:")}</span>
                <span className="font-bold"><Money value={rebuildSummary.remaining} settings={settings} /></span>
              </div>
              <p className="mt-1.5 text-xs">
                {rebuildStock.why === "no-units"
                  ? t("البنود اللي كتبتها مالهاش كميات — المخزون مش هيتحرك.")
                  : t("المخزون مش هيتحرك من التعديل ده — أرقام المخزون زي ما هي.")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("رصيد الطرف بيتحسب من إجمالي الفاتورة ناقص المدفوع، فهيتغيّر بالفرق بس — مش هيتحسب مرتين.")}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
                  disabled={items.length === 0}
                  onClick={() => {
                    rebuildFrozen.current = true;
                    setRebuildConfirmed(true);
                    setRebuildAsk(false);
                  }}
                >
                  {items.length === 0 ? t("اكتب البنود الأول") : t("أكد — البنود دي تتكتب على الفاتورة")}
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-bold"
                  onClick={() => setRebuildAsk(false)}
                >
                  {t("إلغاء")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {linesRebuilt && (
        <p className="mx-3 mt-2 rounded-xl border border-primary/40 bg-primary/10 p-2.5 text-xs font-semibold">
          {t("هتتحفظ ببنودك: الإجمالي {n} بدل {o}. الحفظ مفتوح بعد تأكيدك.", {
            n: String(rebuildSummary.proposedTotal),
            o: String(rebuildSummary.currentTotal),
          })}
        </p>
      )}
      <style>{`
        .nv input:not([type=checkbox]),.nv select,.nv textarea{border:2px solid var(--primary);border-radius:12px;background:var(--card)}
        .nv .gbtn{background:var(--primary);color:var(--primary-foreground);border-radius:12px;font-weight:700}
        .nv table.items{width:100%;border-collapse:collapse;font-size:14px}
        .nv table.items th{background:var(--secondary);border:2px solid var(--primary);padding:6px;font-weight:700}
        .nv table.items td{border:2px solid var(--primary);padding:4px;text-align:center;background:var(--card);vertical-align:middle}
        .nv table.items td.nm{text-align:start}
        .nv table.items td input{height:34px;width:100%;min-width:0;text-align:center;border-width:1px}
        .nv table.items.screen{table-layout:fixed;border:1px solid var(--border)}
        .nv table.items.screen th{padding:5px 2px;font-size:11px;font-weight:700;color:var(--muted-foreground);background:var(--secondary);border:1px solid var(--border)}
        .nv table.items.screen td{padding:4px 2px;font-size:13px;vertical-align:middle;border:1px solid var(--border);background:transparent}
        .nv table.items.screen td.nm{padding:5px 6px;text-align:start}
        .nv table.items.screen td input{height:26px;padding:0;border:0 !important;border-radius:0 !important;background:transparent !important;box-shadow:none !important;font-size:13px;font-weight:600;text-align:center;color:inherit}
        .nv table.items.screen td input.disc{width:2.25rem !important;font-size:12px}
        .nv table.items.screen td input:focus{outline:none;box-shadow:inset 0 -2px 0 var(--primary) !important}
        .nv .tot td{background:var(--secondary);font-weight:700;border:2px solid var(--primary);text-align:center;padding:8px}
        .nv .lbl{font-size:11px;font-weight:600;margin-bottom:2px}
      `}</style>
      <PageHeader
        back
        title={
          editing
            ? t("تعديل فاتورة {n}", { n: invoiceNo(editing.number) })
            : isQuote
              ? quote
                ? t("تعديل عرض السعر {n}", { n: quoting?.number ?? "" })
                : t("عرض سعر جديد")
              : isSale
                ? t("فاتورة بيع")
                : INVOICE_TYPE_LABELS[type]
        }
      />

      {/* **السعر جاي منين** (٢٥ ديسمبر ٢٠٢٦، vc276): الشاشة تقول القايمة المستخدمة للعميل ده. */}
      {listMode && (
        <div className="mb-2 rounded-xl border border-border bg-secondary px-3 py-1.5 text-xs font-semibold text-muted-foreground">
          {chosenListName
            ? t("قايمة الأسعار: {name}", { name: chosenListName })
            : t("مفيش قايمة أسعار للعميل ده — الأسعار من سعر البيع")}
        </div>
      )}
      {offeredDraft && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          <span>{t("فيه فاتورة لسه مكتوبة على الجهاز — تكمّلها؟")}</span>
          <span className="flex shrink-0 flex-wrap gap-1">
            <button
              type="button"
              className="rounded-lg border border-warning/60 px-2 py-1"
              onClick={() => {
                applyDraft(offeredDraft);
                setOfferedDraft(null);
              }}
            >
              {t("كمّلها")}
            </button>
            {/*
              **المسودة القديمة لازم تتشال** (٢٥ ديسمبر ٢٠٢٦، المراجع: «مفيش زرار إلغاء/حذف للمسودة»،
              والرسالة بتطلع كل مرة). «امسح المسودة» بيمسحها من الجهاز خلاص، مش بس بيخفي السؤال.
            */}
            <button
              type="button"
              className="rounded-lg border border-destructive/60 px-2 py-1 text-destructive-deep"
              onClick={async () => {
                if (
                  await askConfirm({
                    message: t("المسودة دي هتتشال من جهازك خلاص — مفيش رجوع فيها."),
                    confirmLabel: t("امسح المسودة"),
                    cancelLabel: t("رجوع"),
                    danger: true,
                  })
                ) {
                  if (newDraftKey) clearInvoiceDraft(newDraftKey);
                  setOfferedDraft(null);
                }
              }}
            >
              {t("امسح المسودة")}
            </button>
            <button
              type="button"
              className="rounded-lg border border-warning/60 px-2 py-1"
              onClick={() => setOfferedDraft(null)}
            >
              {t("بعدين")}
            </button>
          </span>
        </div>
      )}
      {draftNotice && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          <span>{t("رجّعنا التعديلات اللي كانت مفتوحة على الفاتورة دي — لسه ما اتحفظتش")}</span>
          <button
            type="button"
            className="shrink-0 rounded-lg border border-warning/60 px-2 py-1"
            onClick={discardKeptEdit}
          >
            {t("تجاهلها")}
          </button>
        </div>
      )}

      {priceCopyAt !== undefined && (
        <div className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {isPurchase
            ? t("أسعار الشراء جاية من نسخة محفوظة على الجهاز ({when}) — راجع السعر قبل ما تحفظ", {
                when: formatDateTime(new Date(priceCopyAt).toISOString()),
              })
            : t("أسعار الأصناف جاية من نسخة محفوظة على الجهاز ({when}) — راجع السعر قبل ما تحفظ", {
                when: formatDateTime(new Date(priceCopyAt).toISOString()),
              })}
        </div>
      )}

      {isSale && !isQuote && (
        <div className="mb-3 flex gap-1.5">
          <Button
            size="chip"
            variant={noParty ? "chipActive" : "chip"}
            onClick={() => {
              setNoParty(true);
              setSaleKind("cash");
              setMethod("cash");
              setPartyId(null);
              setPartyName("");
            }}
          >
            {isPurchase ? t("شراء بدون مورد") : t("بيع سريع بدون عميل")}
          </Button>
          {noParty && (
            <Button size="chip" variant="chip" onClick={() => setNoParty(false)}>
              {isPurchase ? t("فاتورة باسم مورد") : t("فاتورة باسم عميل")}
            </Button>
          )}
        </div>
      )}

      {copiedLines && (
        <p className="mb-1 rounded-lg bg-success/10 px-2 py-1 text-xs font-semibold text-success" role="status">
          {isPurchase ? t("البنود اتنسخت — اكتب اسم المورد") : t("البنود اتنسخت — اكتب اسم العميل")}
        </p>
      )}

      <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        {!noParty ? (
          <div className="relative">
            <p className="lbl">{isPurchase ? t("المورد") : t("العميل")} *</p>
            <Input
              className="h-11"
              value={partyName}
              onFocus={() => setShowParties(true)}
              onBlur={() => setTimeout(() => setShowParties(false), 150)}
              onChange={(e) => {
                setPartyName(e.target.value);
                setShowParties(true);
                const m = parties.find(
                  (p) => p.name.toLowerCase() === e.target.value.trim().toLowerCase(),
                );
                setPartyId(m ? m.id : null);
              }}
            />
            {showParties && matched.length > 0 && (
              /**
               * **القايمة ملاصقة للخانة، في مسار الصفحة** (٢٩ ديسمبر ٢٠٢٦، ٤٤٤ — لقطة مينا: كتب «وج»
               * فالقايمة طلعت آخر الشاشة). الشيت الثابت من تحت (`fixed bottom-0`) كان بيبعدها عن
               * خانتها. دلوقتي القايمة **تحت الخانة على طول**، ومالهاش `position` خالص: بتدفع باقي
               * الفورم لتحت (فمش بتغطي الكمية ولا السعر)، ومستحيل تتخبى ورا الكيبورد لأنها جزء من
               * الصفحة والكيبورد بيزحزح الصفحة نفسها.
               */
              <div className="relative z-40 mb-2 overflow-hidden rounded-xl border border-border bg-popover shadow-card">
                <p className="border-b border-border px-3 py-1 text-xs font-semibold text-muted-foreground tabular-nums">
                  {matched.length} {isPurchase ? t("مورد مطابق") : t("عميل مطابق")}
                </p>
              <ul className="max-h-[45vh] overflow-auto">
                {matched.slice(0, 20).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectParty(p)}
                      className="w-full border-b border-border px-3 py-2.5 text-start last:border-0 hover:bg-secondary"
                    >
                      <p className="text-sm font-semibold">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.phone || t("بدون هاتف")}
                        {!balancesMissing && (
                          <>
                            {" "}
                            {t("• رصيد:")}{" "}
                            <Money
                              value={displayedBalance(balMap, partyType, p.id, p.opening_balance, pendingOpenings.get(p.id))}
                              settings={settings}
                            />
                          </>
                        )}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
              </div>
            )}
          </div>
        ) : (
          <div />
        )}
        <div>
          <p className="lbl">{t("التاريخ")}</p>
          {/* The same tap-to-open picker on a new invoice and on an edit: a saved invoice can be
              dated back too, and a read-only box only looked like it could be typed into. */}
          <DateField
            id="inv-date"
            className="h-11 w-36 justify-center text-center"
            value={invDate}
            onChange={setInvDate}
            // **مفيش تاريخ بكرة**: السيرفر بيرفضه بعد `20261213180000` (يوم القاهرة)، والمنتقي كان
            // بيسيبه يتختار فالفاتورة ترجع ليوم تاني من غير ما حد يفهم (١٨ ديسمبر ٢٠٢٦).
            max={cairoDay(new Date())}
            aria-label={t("التاريخ")}
          />
        </div>
      </div>
      {editing && !isQuote && !isReturnType && (
        <div className="mb-2">
          <p className="lbl">{t("نوع الفاتورة")}</p>
          {/* The one place a saved invoice's نقدي/آجل changes. Both choices stay visible and one tap
              switches; the money follows on save, in both directions. */}
          <span className="flex gap-1.5">
            <Button
              type="button"
              size="chip"
              variant={screenKind === "cash" ? "chipActive" : "chip"}
              onClick={() => {
                kindTouched.current = true;
                if (isPurchase) setPurchaseKind("cash");
                else setSaleKind("cash");
              }}
            >
              {t("نقدي")}
            </Button>
            <Button
              type="button"
              size="chip"
              variant={screenKind === "credit" ? "chipActive" : "chip"}
              onClick={() => {
                kindTouched.current = true;
                if (isPurchase) setPurchaseKind("credit");
                else setSaleKind("credit");
              }}
            >
              {t("آجل")}
            </Button>
          </span>
          {kindChanged && balanceMove !== 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {screenKind === "cash"
                ? t("هتبقى مدفوعة بالكامل — {amount} هتتشال من رصيد {name}", {
                    amount: moneyWithCurrency(Math.abs(balanceMove), settings),
                    name: partyName.trim(),
                  })
                : t("هتبقى آجل — {amount} هتتحول دين على {name}", {
                    amount: moneyWithCurrency(Math.abs(balanceMove), settings),
                    name: partyName.trim(),
                  })}
            </p>
          )}
        </div>
      )}
      {paidBoxShown && (
        <div className="mb-2">
          <p className="lbl">{isPurchase ? t("المدفوع للمورد") : t("المدفوع")}</p>
          <NumberField
            className="h-10 w-36 text-center"
            value={paid}
            onValue={(v) => {
              paidRef.current = v;
              paidTouchedRef.current = true;
              setPaid(v);
            }}
            placeholder={t("سيبه فاضي لو مفيش")}
          />
          {/* نفس السطر على الفاتورة الجديدة كمان، مش على التعديل بس: مثال مينا (فاتورة ٥٠٠٠ ودفع
              ٧٠٠٠) بيحصل على فاتورة جديدة، وده اللي بيطمنه إن الزيادة رايحة على الرصيد القديم. */}
          {Number(paid) > total + 0.004 && (
            <p className="mt-1 text-xs text-warning-deep">
              {t("المدفوع أكبر من الفاتورة — الزيادة {v} هتخصم من رصيد {name}", {
                v: moneyWithCurrency(round2(Number(paid) - total), settings),
                name: partyName.trim(),
              })}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            {t("المتبقي على الفاتورة: {v}", { v: moneyWithCurrency(round2(Math.max(total - paidToSave, 0)), settings) })}
          </p>
        </div>
      )}
      {/* **عرض السعر مش فاتورة** (١٩ ديسمبر ٢٠٢٦): السطر ده («بعد هذه الفاتورة» و«مدفوعة نقداً —
          الرصيد زي ما هو») كان بيظهر على عرض السعر، والعميل بيقرا «مدفوعة نقداً» في عرض لسه ما اتدفعش
          ولا اتحوّل لفاتورة. عرض السعر وعد بسعر، مالوش أثر على رصيد حد. */}
      {!noParty && selected && !balancesMissing && !isQuote && (
        <p className="mb-2 text-xs">
          <span className="text-muted-foreground">{t("الرصيد الحالي:")} </span>
          <b
            className={
              balance > 0 ? (isPurchase ? "text-warning-deep" : "text-destructive-deep") : "text-success"
            }
          >
            <Money
              value={balanceSide(balance, isPurchase) ? sideAmount(balance) : balance}
              settings={settings}
              after={balanceSide(balance, isPurchase)}
            />
          </b>
          {items.length > 0 && (
            <span className="text-muted-foreground">
              {" • "}
              {t(
                isReturnType
                  ? "بعد هذا المرتجع:"
                  : isPurchase
                    ? "بعد فاتورة الشراء:"
                    : "بعد هذه الفاتورة:",
              )}{" "}
              <Money
                value={balanceSide(balanceAfter, isPurchase) ? sideAmount(balanceAfter) : balanceAfter}
                settings={settings}
                after={balanceSide(balanceAfter, isPurchase)}
              />
              {/* و«مدفوعة نقداً» مش على مرتجع: المرتجع مش بيدفع، وسطر «المدفوع» عليه بيلخبط. */}
              {cashMode && !isReturnType && (
                <span className="text-xs">
                  {" ("}
                  {/* The note claims the balance did not move, so it is said only when that is
                      true of this save. */}
                  {cashNoteTrue ? t("مدفوعة نقداً — الرصيد زي ما هو") : t("مدفوعة نقداً")}
                  {")"}
                </span>
              )}
              {cashMode && editing && selected && !balancesMissing && Math.abs(round2(balance)) > 0.004 && (
                <button
                  type="button"
                  className="ms-1 text-xs text-primary underline"
                  onClick={goCollect}
                >
                  {t("دفع زيادة على الحساب")}
                </button>
              )}
            </span>
          )}
        </p>
      )}
      {!noParty && nearParties.length > 0 && (
        <div className="mb-2 rounded-xl border border-amber-500/50 bg-amber-50 p-2 text-xs dark:bg-amber-950/30">
          <p className="font-semibold text-amber-900 dark:text-amber-200">
            {isPurchase ? t("مفيش مورد بالاسم ده — قريب منه:") : t("مفيش عميل بالاسم ده — قريب منه:")}
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {nearParties.map((p) => (
              <button
                key={p.id}
                type="button"
                className="rounded-md border border-amber-500/60 bg-white px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
                onClick={() => selectParty(p)}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {!noParty && partyNoteHere === "new" && (
        <p className="mb-2 text-xs text-muted-foreground">
          {isPurchase
            ? t('سيتم إضافة "{name}" كمورد جديد تلقائياً', { name: partyName.trim() })
            : t('سيتم إضافة "{name}" كعميل جديد تلقائياً', { name: partyName.trim() })}
        </p>
      )}
      {!noParty && (partyNoteHere === "searching" || partyNoteHere === "missing") && (
        <div className="mb-2 text-xs text-muted-foreground">
          {partyNoteHere === "missing"
            ? isPurchase
              ? isLocalOnly()
                ? t("مفيش موردين لسه — ضيف أول مورد")
                : t("قايمة الموردين لسه مش على الموبايل — محتاجة نت مرة واحدة")
              : isLocalOnly()
                ? t("مفيش عملاء لسه — ضيف أول عميل")
                : t("قايمة العملاء لسه مش على الموبايل — محتاجة نت مرة واحدة")
            : isPurchase
              ? t("بيدوّر على الموردين…")
              : t("بيدوّر على العملاء…")}
          {partyNoteHere === "missing" && (
            <div>
              <DownloadNowButton what={isPurchase ? t("الموردين") : t("العملاء")} />
            </div>
          )}
        </div>
      )}

      {(branchWarehouses.length > 1 || (isPurchase && branchWarehouses.length > 0)) && (
        <div className="mb-2">
          <p className="lbl">{t("المخزن")}</p>
          {editing ? (
            // A saved invoice's warehouse does not move: update_invoice reverses and re-applies the
            // stock against the invoice's own warehouse, so a selector here only looked like it
            // worked. Moving stock between warehouses has its own screen.
            <>
              <p className="flex h-11 items-center rounded-xl border-2 border-primary bg-card px-3 text-sm text-muted-foreground">
                {warehouses.find((w) => w.id === (editing.warehouse_id ?? ""))?.name ??
                  mainWarehouse?.name ??
                  t("المخزن الرئيسي")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("مخزن الفاتورة ما بيتغيرش بعد الحفظ — لنقل المخزون استخدم شاشة المخازن")}
              </p>
            </>
          ) : branchWarehouses.length > 1 ? (
            <select
              className="h-11 w-full px-3 text-sm"
              value={warehouseId || mainWarehouse?.id || ""}
              onChange={(e) => setWarehouseId(e.target.value)}
              aria-label={t("المخزن")}
            >
              {branchWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          ) : (
            /**
             * **فاتورة الشراء بتقول المخزون بيروح فين** (٢٥ ديسمبر ٢٠٢٦، المراجع: فاتورة الشراء
             * ملهاش اختيار مخزن، والسؤال «المخزون بيروح فين؟» مفتوح في الواجهة). الشركة اللي عندها
             * مخزن واحد مش محتاجة تختار، بس محتاجة تعرف — فالسطر بيسمّي المخزن اللي البضاعة هتدخله.
             */
            <>
              <p className="flex h-11 items-center rounded-xl border border-border bg-secondary px-3 text-sm font-semibold">
                {mainWarehouse?.name ?? branchWarehouses[0]?.name ?? t("المخزن الرئيسي")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {isReturnType
                  ? t("البضاعة بتخرج من المخزن ده — المخزون بيتحدّث عليه بعد الحفظ")
                  : t("البضاعة بتدخل المخزن ده — المخزون بيتحدّث عليه بعد الحفظ")}
              </p>
            </>
          )}
        </div>
      )}

      <form className="contents" onSubmit={onPickerSubmit}>
        {/* الصف والقايمة في حاوية واحدة: القايمة تبدأ **تحت الصف** مش فوق اللافتات (٢٦ ديسمبر ٢٠٢٦). */}
        <div className="relative">
        <div className="relative mb-2">
          <p className="lbl">{t("الصنف")}</p>
          <Input
            ref={searchRef}
            enterKeyHint="next"
            className="h-11"
            aria-label={t("الصنف")}
            value={productSearch}
            onChange={(e) => {
              setProductSearch(e.target.value);
              setPick(null);
              setNearHint(null);
            }}
            onKeyDown={onEnterAdd}
          />
          {nearHint !== null && (
            <p className="mb-1 text-xs font-semibold text-primary">
              {t("فيه {n} أصناف بالاسم ده — اختار من الليستة", { n: String(nearHint) })}
            </p>
          )}
          {/**
            * **حالة البحث مكتوبة تحت الخانة نفسها، مش في الشيت العائم بس** (٢٩ ديسمبر ٢٠٢٦، ٤٣٨).
            *
            * الشيت العائم عنصر واحد بيعتمد على `position` و`z-index`؛ لو غطّاه الكيبورد (أندرويد ١٥)
            * مفيش أي رسالة بتوصل لمينا. السطر ده **في مسار الصفحة العادي** — مالوش `position` ولا
            * `z-index` — فمستحيل يتخبى، وهو فوق الكيبورد دايمًا. وبيقول كام صنف على الجهاز، عشان
            * «الأصناف مش موجودة» تبان من «الأصناف موجودة والبحث مش لاقي».
            */}
          {!!ps && !pick && deferredMatches.length === 0 && (
            <p className="mb-1 text-xs font-semibold text-muted-foreground" data-item-status="1">
              {products.length === 0 || productsMissing ? (
                <>
                  {t("الأصناف لسه ما نزلتش على الجهاز — محتاجة نت مرة واحدة")}
                  <span className="ms-2 inline-block align-middle">
                    {itemsDownloadOrRestore}
                  </span>
                </>
              ) : itemNoteHere === "searching" ? (
                t("بيدوّر على الأصناف…")
              ) : (
                <>
                  {t("مفيش صنف بالاسم ده")}{" "}
                  <span className="tabular-nums">
                    ({products.length} {t("صنف في الجهاز")})
                  </span>
                  {/* **تشخيص الفرع** (٢٩ ديسمبر ٢٠٢٦، ٤٤٠): الفرع اللي البرنامج شايفه على الجهاز،
                      وهل بيقيّد القايمة ولا لأ — عشان «٦ أصناف» تتفسّر من الشاشة نفسها. */}
                  <span className="ms-1 text-xs font-normal">
                    · {t("الفرع:")} {branchView.branchId ? branchView.branchId.slice(0, 8) : t("مش معروف")}
                    {" · "}
                    {branchView.filtering ? t("القايمة مقيّدة بالفرع") : t("من غير تقييد فرع")}
                  </span>
                </>
              )}
            </p>
          )}


        </div>
        {/**
          * **صف «الكمية/السعر/ضيف» فوق قايمة الاقتراحات** (٢٥ ديسمبر ٢٠٢٦، القياس: أول دوسة على
          * «ضيف» بتقفل القايمة بس، والدوسة التانية بتنجح — على ٤ باندلات). القايمة المفتوحة
          * `absolute z-20` وطولها لحد ٢٨٨ بكسل، فبتنزل فوق الصف ده بالظبط: أول دوسة بتقع عليها.
          * الصف بقى `relative z-30` فبياخد الدوسة دايمًا، والقايمة بتتقفل جوه `addLine` زي ما هي.
          *
          * **وبعدين القايمة نفسها اتنقلت تحت الصف** (٢٦ ديسمبر ٢٠٢٦، صور مينا على ٣٦٠–٤١٠px): كانت
          * `absolute top-full` جوّه خانة الاسم، فكانت بتبدأ **فوق لافتات «الكمية» و«السعر»** وتتراكب
          * معاهم. دلوقتي الحاوية `relative` بتضمّ الصف كله والقايمة جوّاها بـ`top-full`، فبتبدأ تحت
          * الصف — واللافتات والخانات فوقها مفيش حاجة بتغطيها. شريط الإجمالي `fixed z-30` فبيفضل
          * فوق القايمة كمان.
          */}
        <div className="relative z-30 mb-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
          <div>
            <p className="lbl">{t("الكمية")}</p>
            <Input
              ref={qtyRef}
              className="h-11"
              inputMode="decimal"
              enterKeyHint="next"
              aria-label={t("الكمية")}
              value={pickQty}
              {...selectOnFocus}
              onChange={(e) => {
                pickQtyRef.current = e.target.value;
                setPickQty(e.target.value);
              }}
              onKeyDown={onEnterAdd}
            />
          </div>
          <div>
            <p className="lbl">{t("السعر")}</p>
            <Input
              className="h-11"
              inputMode="decimal"
              enterKeyHint="done"
              aria-label={t("السعر")}
              value={pickPrice}
              {...selectOnFocus}
              onChange={(e) => {
                pickPriceRef.current = e.target.value;
                setPickPrice(e.target.value);
              }}
              onKeyDown={onEnterAdd}
            />
          </div>
          {/* الزرار في نفس سطر الخانات: ارتفاع واحد ومحاذاة على آخر السطر، مش طالع فوقهم. */}
          <Button type="submit" className="gbtn mt-auto h-11 gap-1 self-end px-4" disabled={!productSearch.trim()}>
            <Plus className="size-5" /> {t("ضيف")}
          </Button>
        </div>
          {ps && !pick && (
            /**
             * **القايمة شيت ثابت على الشاشة** (٢٩ ديسمبر ٢٠٢٦، بعد محاولتين فشلوا على تليفون مينا:
             * `absolute` جوّه حاوية ⇒ مرة الكيبورد بيغطيها ومرة الحاوية بتقصها فما بتظهرش خالص).
             *
             * `fixed` على طول الشاشة من تحت: مالهاش علاقة بأي حاوية، ولا بـ`overflow` ولا بـ`z-index`
             * ولا بحركة الصفحة. الكيبورد بيفضل مفتوح فوقيها، والشيت بياخد نص الشاشة تحت.
             */
            <div
              className="fixed z-40 overflow-y-auto rounded-xl border border-border bg-popover shadow-card"
              style={suggestBox ? { top: suggestBox.top, maxHeight: suggestBox.maxHeight } : undefined}
            >
              {/** عدد الأصناف اللي على الجهاز — سطر واحد بيقول في ثانية إذا المشكلة في التنزيل ولا في البحث. */}
              <p className="border-b border-border px-3 py-1 text-xs font-semibold text-muted-foreground tabular-nums">
                {products.length} {t("صنف في الجهاز")}
              </p>
              {/**
                * **نفس الشيت بيقول الحالة لو مفيش نتائج** (٢٩ ديسمبر ٢٠٢٦، الوالد): لو الشيت ظهر
                * وفاضي، السبب لازم يتقال جواه — مفيش صنف مطابق، ولا الأصناف نفسها مش على الجهاز.
                */}
              {deferredMatches.length === 0 && (
                <p className="px-4 py-5 text-center text-sm leading-relaxed text-muted-foreground">
                  {products.length === 0 || productsMissing ? (
                    <>
                      {t("الأصناف لسه ما نزلتش على الجهاز — محتاجة نت مرة واحدة")}
                      <span className="mt-2 flex justify-center">
                        {itemsDownloadOrRestore}
                      </span>
                    </>
                  ) : itemNoteHere === "searching" ? (
                    t("بيدوّر على الأصناف…")
                  ) : (
                    <>
                      {t("مفيش صنف بالاسم ده")}{" "}
                      <span className="tabular-nums">({products.length} {t("صنف في الجهاز")})</span>
                      {/** مطابقة اتشالت من القايمة (صنف موقوف) — بتتقال بالاسم، عشان ما يبقاش «مفيش» وخلاص. */}
                      {productMatches.length > 0 && (
                        <span className="mt-1 block text-xs">
                          {t("مطابق بس موقوف:")} {productMatches.slice(0, 3).map((p) => p.name).join("، ")}
                        </span>
                      )}
                    </>
                  )}
                </p>
              )}
            <ul
              ref={suggestionListRef}
              className="max-h-[45vh] overflow-auto pb-2"
            >
              {deferredMatches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    // Tapping a suggestion must not pull the keyboard down and up again: the focus
                    // moves straight to the quantity box that the tap fills.
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => onPickProduct(p)}
                    className="w-full border-b border-border px-3 py-2.5 text-start last:border-0 hover:bg-secondary"
                  >
                    <p className="text-sm font-semibold">{p.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {/* **صفر مش «مش معروف»** (٢٠ ديسمبر ٢٠٢٦): الصنف اللي سعره أو كميته مش على
                          الجهاز بيبان «مش محمّل»، مش 0 — صفر سعر معناه بيع بخسارة. */}
                      {branchView.filtering ? (
                        stockText(p, branchView, branchStock)
                      ) : stockPending ? (
                        // **مش صفر** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٩): الرقم لسه بيتحمّل — «متوفر: ٠» على كل
                        // صنف معناها «مفيش بضاعة» وهو عنده.
                        t("المخزون لسه بيتحمّل")
                      ) : priceOrNull(p.qty) === null ? (
                        t("الكمية مش محمّلة")
                      ) : (() => {
                          /**
                           * **مخزون بالسالب بيتقال عليه** (٢٥ ديسمبر ٢٠٢٦، المراجع: «متوفر: -١ قطعة»
                           * من غير تحذير). الرقم السالب مش رصيد، ده فرق محتاج جرد — فبيتعرض بلون
                           * التحذير وبكلمة صريحة، مش زي أي رقم عادي.
                           */
                          const fig = branchView.filtering && branchStock ? branchStock.get(p.id) : null;
                          const shownQty = fig ? fig.qty : priceOrNull(p.qty);
                          return shownQty !== null && shownQty < 0 ? (
                            <span className="font-semibold text-destructive-deep">
                              {t("متوفر:")} {formatStockQty(p)} — {t("تحت الصفر، راجع الجرد")}
                            </span>
                          ) : (
                            `${t("متوفر:")} ${formatStockQty(p)}`
                          );
                        })()}{" "}
                      {t("• سعر:")}{" "}
                      {priceOrNull(priceFor(p)) === null || (priceFor(p) === 0 && priceOrNull(p[priceField]) === null) ? (
                        <span className="font-semibold text-warning-deep">{t("مش محمّل")}</span>
                      ) : (
                        <Money value={priceFor(p)} settings={settings} />
                      )}
                      {duplicatedNames.has(nameKey(p.name)) && (
                        <span className="font-semibold text-warning-deep"> {t("• صنف مكرر في الأصناف")}</span>
                      )}
                    </p>
                  </button>
                </li>
              ))}
              {productMore && (
                <li className="px-3 py-2 text-xs font-semibold text-muted-foreground">
                  {t("في نتايج أكتر — كمّل كتابة")}
                </li>
              )}
            </ul>
            </div>
          )}
        </div>
      </form>

      {/*
        The columns are fixed in pixels, not guessed by the browser and not percentages: on a phone
        the name column used to eat whatever it liked and the number columns ended up two digits
        wide, so a price of 100.00 showed as "00". Six digits are the floor he asked for, so every
        number column is wide enough for 999999 with two decimals and a thousands separator at 11px,
        with no wrapping: the number cells never break a figure onto a second line. The name column
        takes whatever is left.
      */}
      <table className="items screen w-full">
        <colgroup>
          <col style={{ width: 24 }} />
          <col />
          <col style={{ width: 46 }} />
          <col style={{ width: 66 }} />
          <col style={{ width: 74 }} />
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            <th>{t("الصنف")}</th>
            <th>{t("الكمية")}</th>
            <th>{t("السعر")}</th>
            <th>{t("الإجمالي")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, idx) => {
            const prod = it.product_id ? productById.get(it.product_id) : undefined;
            const nxt = isSale && !editing ? nextPromo(it, promos, today) : null;
            // Selling at or below what the item cost: shown on the line while he types. Never blocks.
            const costWarn = isSale
              ? priceVsCost(
                  Number(it.price) || 0,
                  liveLineCost(it, costByProduct),
                  Number(it.discount) || 0,
                )
              : null;
            return (
              <tr
                key={`${it.product_id}-${idx}`}
                className="align-middle"
                onClick={(e) => {
                  const el = e.target as HTMLElement;
                  if (el.closest("input,button,select,textarea")) return;
                  setRowEdit(false);
                  setRowMenu(idx);
                }}
              >
                <td>
                  <button
                    type="button"
                    aria-label={t("حذف البند")}
                    onClick={() => setItems((cur) => cur.filter((_, i) => i !== idx))}
                    className="text-destructive-deep"
                  >
                    <Trash2 className="mx-auto size-4" />
                  </button>
                  <span className="block text-xs leading-none text-muted-foreground">
                    {idx + 1}
                  </span>
                </td>
                <td className="nm">
                  <p className="flex items-center gap-1 text-[13px] font-bold leading-tight">
                    {costWarn && (
                      <TrendingDown
                        className="size-4 shrink-0 text-destructive-deep"
                        aria-label={t("تحذير: بتبيع بأقل من التكلفة")}
                      />
                    )}
                    <span>{it.product_name}</span>
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1 whitespace-nowrap">
                      {t("خصم٪")}
                      <NumberField
                        className="disc shrink-0 tabular-nums"
                        dir="ltr"
                        value={Number(it.discount) || 0}
                        onValue={(v) => { markChosen(idx); setDisc(idx, v); }}
                        aria-label={t("خصم ٪")}
                        placeholder={t("مفيش")}
                      />
                    </span>
                    <span className="whitespace-nowrap text-xs">({unitOf(it)})</span>
                  </div>
                  {(() => {
                    // آخر سعر باع بيه للعميل ده فعلًا: مرجع بضغطة، مش بديل للسعر.
                    const last = it.product_id ? partyPrices.get(it.product_id) : undefined;
                    if (
                      !listMode ||
                      last === undefined ||
                      Math.abs(last - (Number(it.price) || 0)) < 0.005
                    )
                      return null;
                    return (
                      <button
                        type="button"
                        onClick={() => { markChosen(idx); setPrice(idx, last); }}
                        className="mt-1 rounded bg-info/10 px-1.5 py-0.5 text-xs font-semibold text-info"
                      >
                        {isPurchase ? t("آخر سعر للمورد") : t("آخر سعر للعميل")}: <Money value={last} settings={settings} /> — {t("دوس تحطه")}
                      </button>
                    );
                  })()}
                  {(() => {
                    // فاتورة شراء: السعر جاي منين — مرجع صغير هادي، عشان يبقى عارف الرقم ده من إيه قبل ما يحفظ.
                    if (!isPurchase || !it.product_id) return null;
                    const price = Number(it.price) || 0;
                    const own = supplierPurchase.get(it.product_id);
                    const other = otherPrices[it.product_id] ?? storedPrices[it.product_id];
                    const cost = Number(prod?.cost_price) || 0;
                    if (own)
                      return (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("آخر سعر من {name} — {date}", {
                            name: selected?.name ?? "",
                            date: formatDate(own.at),
                          })}
                        </p>
                      );
                    if (other && other.supplier)
                      return (
                        <p className="mt-1 rounded bg-warning/10 px-1.5 py-0.5 text-xs font-semibold text-warning-deep">
                          {t("آخر سعر من {name} — {date}", {
                            name: other.supplier,
                            date: other.at ? formatDate(other.at) : "",
                          })}
                          {other.price > 0 ? (
                            <>
                              {" ("}
                              <Money value={other.price} settings={settings} />
                              {")"}
                            </>
                          ) : (
                            ""
                          )}
                        </p>
                      );
                    if (cost > 0 && Math.abs(cost - price) < 0.005)
                      return (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("سعر التكلفة المسجل على الصنف")}
                        </p>
                      );
                    if (!(price > 0))
                      return (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("سجّل سعر الشراء من شاشة الأصناف")}
                        </p>
                      );
                    return null;
                  })()}
                  {it.promo_name && (
                    <p
                      className="mt-1 rounded bg-success/10 px-1.5 py-0.5 text-xs font-bold text-success"
                      role="status"
                    >
                      🎁 {t("عرض مطبق:")} {it.promo_name}
                      {it.promo_kind === "bonus"
                        ? Number(it.price) === 0
                          ? ` — ${t("وحدات مجانية")}`
                          : ""
                        : (
                            <>
                              {" — "}
                              {t("وفّرت")} <Money value={Number(it.promo_discount) || 0} settings={settings} />
                            </>
                          )}
                    </p>
                  )}
                  {nxt && (
                    <p className="mt-1 rounded bg-warning/10 px-1.5 py-0.5 text-xs text-warning-deep">
                      {t("ضيف {n} كمان وتاخد عرض", { n: formatQty(nxt.missing) })}
                    </p>
                  )}
                  {costWarn && (
                    <p
                      className="mt-1 block rounded bg-destructive/10 px-1 py-1 text-xs font-bold leading-4 text-destructive-deep"
                      style={{ whiteSpace: "normal", lineHeight: 1.6 }}
                      role="status"
                    >
                      {t("تحذير: بتبيع بأقل من التكلفة")} — {t("الشراء:")}{" "}
                      <Money value={costWarn.cost} settings={settings} />
                    </p>
                  )}
                  {prod && hasUnit2(prod) && (
                    <div className="mt-1 flex gap-1">
                      <Button
                        type="button"
                        size="chip"
                        variant={Number(it.unit_factor) > 1 ? "chip" : "chipActive"}
                        onClick={() => { markChosen(idx); setUnit(idx, false); }}
                      >
                        {unitOf(prod)}
                      </Button>
                      <Button
                        type="button"
                        size="chip"
                        variant={Number(it.unit_factor) > 1 ? "chipActive" : "chip"}
                        onClick={() => { markChosen(idx); setUnit(idx, true); }}
                      >
                        {prod.unit2_name} ({formatQty(Number(prod.unit2_factor) || 0)})
                      </Button>
                    </div>
                  )}
                </td>
                <td>
                  <NumberField
                    className="!h-6 !px-0 text-center !text-[13px] tabular-nums"
                    dir="ltr"
                    value={Number(it.qty) || 0}
                    onValue={(v) => {
                      markChosen(idx);
                      scheduleItemWrite(`qty:${idx}`, v, (n) => setQty(idx, n));
                    }}
                    onBlur={() => flushItemWrite(`qty:${idx}`, (n) => setQty(idx, n))}
                    aria-label={t("الكمية")}
                  />
                  {/* بعد تبديل الوحدة الرقم بيبقى كسر (٠٫١٧ كرتونة) وهو صح رياضيًا بس مربك:
                      بنقول جنبه كام قطعة، فاللي بيقرا السطر يشوف نفس الكمية الفيزيائية (٢٠ ديسمبر ٢٠٢٦). */}
                  {Number(it.unit_factor) > 1 && (
                    <span className="block text-center text-xs leading-tight text-muted-foreground tabular-nums">
                      = {formatQty(piecesTotal([it]))} {t("قطعة")}
                    </span>
                  )}
                </td>
                <td className={costWarn ? "relative bg-warning/50" : "relative"}>
                  {/* Selling under the purchase price is a normal case for him: an item can be slow
                      and he clears it at a loss on purpose. So this is a mark, not a gate: it says
                      the price is under what the item cost, it never blocks adding the line or
                      saving, and it clears itself the moment the price goes above the cost. The
                      warning that pops up is short; this is the part that stays. */}
                  {costWarn && (
                    <span
                      className="pointer-events-none absolute -top-1.5 start-0 z-10 grid size-4 place-items-center rounded-full bg-warning-fill text-xs font-bold leading-none text-warning-foreground shadow"
                      aria-hidden
                    >
                      !
                    </span>
                  )}
                  <NumberField
                    className="!h-6 !px-0 text-center !text-[13px] tabular-nums"
                    dir="ltr"
                    value={Number(it.price) || 0}
                    onValue={(v) => {
                      markChosen(idx);
                      scheduleItemWrite(`price:${idx}`, v, (n) => applyPrice(idx, n));
                    }}
                    onBlur={() => flushItemWrite(`price:${idx}`, (n) => applyPrice(idx, n))}
                    aria-label={t("السعر")}
                  />
                </td>
                <td className="whitespace-nowrap text-[13px] font-bold leading-tight tabular-nums">
                  <Money value={it.total} settings={settings} />
                </td>
              </tr>
            );
          })}
          {items.length === 0 && (
            <tr>
              <td colSpan={5} className="py-6 text-sm text-muted-foreground">
                {t(
                  kind === "sale_return"
                    ? "ضيف أصنافًا لمرتجع البيع"
                    : kind === "purchase_return"
                      ? "ضيف أصنافًا لمرتجع الشراء"
                      : kind === "quote"
                        // **عرض السعر مش فاتورة** (٢٣ ديسمبر ٢٠٢٦، مينا): الشاشة كانت بتقول
                        // «ضيف أصنافًا للفاتورة» وهو بيعمل عرض سعر.
                        ? "ضيف أصنافًا للعرض"
                        : "ضيف أصنافًا للفاتورة",
                )}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/*
        **مساحة تحت المحتوى بقدر الشريط الثابت** (١٩ ديسمبر ٢٠٢٦).
        الشريط ده `fixed bottom-0` وارتفاعه ~١٣٠ بكسل، والصفحة ما كانش ليها `padding-bottom`، فآخر
        صفوف جدول الأصناف (وفيها زر «أضف» في قايمة الأصناف) كانت **تحت الشريط**: الضغط عليها بيروح
        للشريط، وأدوات الفحص بتقول «obscured». أي عنصر تفاعلي في آخر الصفحة كان مش قابلالضغط.
      */}
      {/* الارتفاع مقيس من الشريط نفسه، مش رقم ثابت: الشريط بيكبر لما يظهر «تعديلات مش محفوظة»
          أو سطر الإجمالي، و`h-36` القديمة كانت بتسيبه يغطي آخر صف (٢٣ ديسمبر ٢٠٢٦). */}
      <div style={{ height: barHeight + 12 }} aria-hidden />
      <div
        ref={barRef}
        data-pay-bar=""
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-2 shadow-float safe-bottom"
      >
        <div className="mx-auto max-w-lg">
          {editing && dirty && (
            <p className="mb-1 text-center text-xs font-bold text-warning-deep">
              {t("فيه تعديلات مش محفوظة")}
            </p>
          )}
          {/* Each number carries its own word. The strip used to be one bare figure beside
              «الإجمالي» and a second bare figure beside it, so the piece count read as the money
              total — and an invoice converted from a customer's order (every price zero) looked
              like a total that disagreed with its own lines. */}
          <table className="items mb-2 w-full" dir="rtl">
            <tbody>
              <tr className="tot">
                <td className="whitespace-nowrap tabular-nums">
                  <span className="lbl block">{t("الإجمالي")}</span>
                  <span className="block text-base"><Money value={total} settings={settings} /></span>
                </td>
                <td style={{ width: 92 }} className="whitespace-nowrap tabular-nums">
                  <span className="lbl block">{t("القطع")}</span>
                  <span className="block text-sm">{formatQty(qtyTotal)}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <div className="flex items-end gap-2">
            {editing ? (
              // An edit is a new invoice's screen: the money it carries (المدفوع، الخصم، المصاريف،
              // الملاحظات، وطريقة الدفع) lives in the same «دفع» dialog, so it is reachable here too.
              // Without this button the edit screen had no way at all to reach what was paid.
              <div className="flex flex-1 gap-2">
                {/**
                 * **الزرار بيتقفل لما الحفظ يبقى مقفول** (٢٦ ديسمبر ٢٠٢٦): كان بيبان مفعّل (أخضر)
                 * والبانر فوقه بيقول «الحفظ مقفول» — تناقض بيلخبط المستخدم. القاعدة: اللي مقفول
                 * في الكود يبان مقفول على الشاشة.
                 */}
                {/*
                  **الزرار شغال والدوسة بتقول السبب** (قرار ٢٠ ديسمبر ٢٠٢٦): `editIncomplete` هنا
                  كان بيرجّع الزرار الميت الساكت اللي مينا داس عليه عشرات المرات — والحارس اللي جوه
                  `saveInner` بيوقف الحفظ وبيقول السبب. الحماية زي ما هي، والسكوت اللي اتشال.
                */}
                <Button className="gbtn h-12 flex-1 text-base" onClick={save} disabled={saving || partsMismatch}>
                  {saving ? t("جارٍ الحفظ...") : t("حفظ التعديلات")}
                </Button>
                {canPay && (
                  <Button
                    variant="outline"
                    className="h-12 shrink-0 gap-1 rounded-xl px-4 text-base"
                    onClick={openPay}
                    disabled={saving}
                  >
                    <Wallet className="size-5" /> {isReturnType ? t("ردّ كاش") : t("دفع")}
                  </Button>
                )}
              </div>
            ) : saveAction === "return" ? (
              // سؤال واحد: الكاش رجع للعميل ولا إشعار دائن على حسابه؟ الخزنة بتتحرك في الأول بس.
              <div className="flex flex-1 flex-col gap-2">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[hsl(var(--primary))]"
                    checked={!refundBlockReason && (refundCash || refundCashLocked)}
                    disabled={refundCashLocked || !!refundBlockReason}
                    onChange={(e) => setRefundCash(e.target.checked)}
                  />
                  <span>
                    {/* **الطرف الصح** (٢٠ ديسمبر ٢٠٢٦): الشاشة دي مرتجع شراء — المورد هو اللي فلوسه
                        راجعة، مش العميل. النص كان ثابت على «العميل» في النوعين. */}
                    {type === "purchase_return" ? t("ردّ الكاش للمورد من الخزنة") : t("ردّ الكاش للعميل من الخزنة")}
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {type === "purchase_return"
                        ? t("لو سايبه من غير علامة، المبلغ بيتسجل إشعار دائن على حساب المورد.")
                        : t("لو سايبه من غير علامة، المبلغ بيتسجل إشعار دائن على حساب العميل.")}
                    </span>
                    {refundBlockReason && (
                      <span className="mt-1 block text-xs font-semibold text-destructive-deep">{refundBlockReason}</span>
                    )}
                  </span>
                </label>
                <div className="flex gap-2">
                  <Button className="gbtn h-12 flex-1 text-base" onClick={save} disabled={saving || partsMismatch}>
                    {saving ? t("جارٍ الحفظ...") : justSaved ? t("تم الحفظ") : t("حفظ")}
                  </Button>
                  {canPay && (
                    <Button
                      variant="outline"
                      className="h-12 shrink-0 gap-1 rounded-xl px-4 text-base"
                      onClick={openPay}
                      disabled={saving}
                    >
                      <Wallet className="size-5" /> {isReturnType ? t("ردّ كاش") : t("دفع")}
                    </Button>
                  )}
                </div>
              </div>
            ) : canPay ? (
              <Button
                className="gbtn h-12 flex-1 gap-1 text-base"
                onClick={openPay}
                disabled={saving}
              >
                <Wallet className="size-5" /> {isReturnType ? t("ردّ كاش") : t("دفع")}
              </Button>
            ) : (
              <Button className="gbtn h-12 flex-1 text-base" onClick={save} disabled={saving || partsMismatch}>
                {saving
                  ? t("جارٍ الحفظ...")
                  : t("حفظ عرض السعر — {v0}", { v0: moneyWithCurrency(total, settings) })}
              </Button>
            )}
            {/* Hidden while a receipt is a separate row from the invoice's own paid amount: the same
                money typed in «المدفوع» and recorded here would be counted twice. */}
            {false && editing && collectible && (
              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-11 rounded-xl"
                  aria-label={isReturnType ? t("ردّ كاش") : t("دفع")}
                  onClick={goCollect}
                  disabled={saving}
                >
                  <Wallet className="size-5" />
                </Button>
                <span className="text-xs font-semibold leading-3 text-muted-foreground">
                  {t("دفع")}
                </span>
              </div>
            )}
            {/* Each icon carries its word: a row of bare glyphs says nothing, and two of them read as
                one shape. Same width, same gap, and the label under the button, so the row is read
                rather than guessed. */}
            <div className="flex shrink-0 flex-col items-center gap-0.5">
              <Button
                size="icon"
                variant="outline"
                className="size-11 rounded-xl"
                aria-label={t("مسح باركود")}
                onClick={() => setScanning(true)}
              >
                <ScanLine className="size-5" />
              </Button>
              <span className="text-xs font-semibold leading-3 text-muted-foreground">
                {t("باركود")}
              </span>
            </div>
            {!isPurchase && (
              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-11 rounded-xl"
                  aria-label={t("الأمر الصوتي")}
                  onClick={() => setVoiceOpen(true)}
                >
                  <Mic className="size-5" />
                </Button>
                <span className="text-xs font-semibold leading-3 text-muted-foreground">
                  {t("صوت")}
                </span>
              </div>
            )}
            {!editing && !source && (
              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-11 rounded-xl"
                  aria-label={t("استيراد أصناف من فاتورة قديمة")}
                  onClick={() => setImportOpen(true)}
                >
                  <FileInput className="size-5" />
                </Button>
                <span className="text-xs font-semibold leading-3 text-muted-foreground">
                  {t("استيراد")}
                </span>
              </div>
            )}
            {/* الأدوات السبعة هنا، مش في صف تحته: نفس الارتفاع، صف أقل (٢٣ ديسمبر ٢٠٢٦). */}
            <div className="flex shrink-0 flex-col items-center gap-0.5">
              <Button
                size="icon"
                variant="outline"
                className="size-11 rounded-xl"
                aria-label={t("أدوات")}
                onClick={() => setToolsOpen(true)}
              >
                <Wrench className="size-5" />
              </Button>
              <span className="text-xs font-semibold leading-3 text-muted-foreground">
                {t("أدوات")}
              </span>
            </div>
          </div>

        </div>
      </div>

      {scanning && <BarcodeScanner onScan={handleScan} onClose={() => setScanning(false)} />}

      {/* أدوات الفاتورة: نفس السبعة، بترتيب مينا، في نافذة بدل صف في الشريط. */}
      <Dialog open={toolsOpen} onOpenChange={setToolsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("أدوات")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2">
            <ToolButton label={t("حاسبة")} onClick={() => { setToolsOpen(false); setCalcOpen(true); }}>
              <CalculatorIcon className="size-5" />
            </ToolButton>
            <ToolButton label={t("طباعة")} onClick={() => { setToolsOpen(false); void doPrint(); }}>
              <Printer className="size-5" />
            </ToolButton>
            <ToolButton label="PDF" onClick={() => { setToolsOpen(false); void doPdf(); }}>
              <FileDown className="size-5" />
            </ToolButton>
            <ToolButton label={t("ملحوظة")} onClick={() => { setToolsOpen(false); setNoteOpen(true); }}>
              <StickyNote className="size-5" />
            </ToolButton>
            <ToolButton label={t("استعلام سعر")} onClick={() => { setToolsOpen(false); setLookupOpen(true); }}>
              <Search className="size-5" />
            </ToolButton>
            {/* One action, not two: these lines, carried into another new invoice.
                **مش على مرتجع**: المرتجع مابيتنسخش في فاتورة. */}
            {!isReturnType && (
              <ToolButton label={t("نسخ لفاتورة")} onClick={() => { setToolsOpen(false); copyLines(); }}>
                <Copy className="size-5" />
              </ToolButton>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Calculator open={calcOpen} onClose={() => setCalcOpen(false)} />

      {voiceOpen && (
        <VoiceOrderDialog
          open={voiceOpen}
          onOpenChange={setVoiceOpen}
          parties={parties.map((p) => ({ id: p.id, name: p.name }))}
          products={products.filter((p) => !isStopped(p)).map((p) => ({ id: p.id, name: p.name }))}
          onApply={applyVoice}
        />
      )}

      {/* الفاتورة اتعدلت على جهاز تاني — القرار: رفض واضح وزرار يفتح النسخة الجديدة. */}
      <Dialog open={staleId !== null} onOpenChange={(v) => !v && setStaleId(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-[24rem] gap-3 rounded-2xl p-4">
          <DialogTitle className="text-start text-base font-bold">
            {t("الفاتورة اتعدلت على جهاز تاني")}
          </DialogTitle>
          <p className="text-start text-sm leading-6 text-muted-foreground">
            {t(
              "الفاتورة دي اتعدلت على جهاز تاني بعد ما فتحتها. افتحها من جديد وشوف آخر نسخة قبل ما تعدل.",
            )}
          </p>
          <p className="text-start text-xs text-muted-foreground">
            {t("التعديل اللي عملته ما اتحفظش، والفاتورة على السيرفر زي ما هي.")}
          </p>
          <Button
            className="gbtn h-11 w-full"
            onClick={() => {
              const id = staleId;
              setStaleId(null);
              if (id) navigate({ to: "/invoice/$id", params: { id } });
            }}
          >
            {t("افتح النسخة الجديدة")}
          </Button>
          <Button variant="ghost" className="h-10 w-full" onClick={() => setStaleId(null)}>
            {t("أعدّل هنا")}
          </Button>
        </DialogContent>
      </Dialog>

      {/* The note is a field on the invoice itself and prints at its foot; this is the same field. */}
      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-[22rem] gap-3 rounded-2xl p-4">
          <DialogTitle className="text-start text-base font-bold">
            {t("ملحوظة أسفل الفاتورة")}
          </DialogTitle>
          <Textarea
            autoFocus
            className="min-h-24"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("تطبع تحت الفاتورة")}
          />
          <Button className="gbtn h-11 w-full" onClick={() => setNoteOpen(false)}>
            {t("تم")}
          </Button>
        </DialogContent>
      </Dialog>

      {/* What the item cost him, from whom, and when: a sale is priced from the supplier invoices. */}
      <Dialog
        open={lookupOpen}
        onOpenChange={(v) => {
          setLookupOpen(v);
          if (!v) {
            setLookupQuery("");
            setLookupProductId(null);
            setLookupSearched(false);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-[22rem] gap-3 rounded-xl border-2 border-primary p-4">
          <DialogTitle className="text-center text-sm font-bold text-blue-700">
            {t("الاستعلام عن سعر شراء صنف (من فواتير الموردين)")}
          </DialogTitle>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setLookupSearched(true);
            }}
          >
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-xs font-bold">{t("اسم الصنف")}</span>
              <Input
                className="h-11 flex-1"
                value={lookupQuery}
                onChange={(e) => {
                  setLookupQuery(e.target.value);
                  setLookupProductId(null);
                  setLookupSearched(false);
                }}
                placeholder={t("اسم الصنف")}
              />
            </div>
            {/* The list takes its own room under the field instead of floating over the buttons:
                a suggestion he cannot tap because بحث is on top of it is worse than no list. */}
            {lookupMatches.length > 0 && !lookupProductId && (
              <ul className="mt-2 max-h-40 overflow-auto rounded-xl border border-border bg-card">
                {lookupMatches.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setLookupQuery(p.name);
                        setLookupProductId(p.id);
                        setLookupSearched(true);
                      }}
                      className="w-full truncate border-b border-border px-3 py-2.5 text-start text-sm font-semibold last:border-0 hover:bg-secondary"
                    >
                      {p.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex items-center justify-between gap-3">
              <Button type="submit" className="gbtn h-11 w-32">
                {t("بحث")}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-32"
                onClick={() => setLookupOpen(false)}
              >
                {t("إلغاء")}
              </Button>
            </div>
          </form>
          {lookupSearched && (
            <div className="max-h-[45vh] overflow-y-auto">
              {purchaseRows.length === 0 ? (
                <div className="rounded-lg bg-muted px-3 py-2 text-xs">
                  {lookupFailed && (
                    <p className="mb-1 font-bold text-destructive-deep">
                      {t("مش قادر أجيب فواتير الشراء دلوقتي — جرّب تاني.")}
                    </p>
                  )}
                  {lookupItem && Number(lookupItem.cost_price) > 0 ? (
                    <>
                      <p className="font-bold">
                        {t("سعر الشراء المسجل:")} <Money value={lookupItem.cost_price} settings={settings} />
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        {t("مفيش فواتير شراء من موردين للصنف ده — الرقم ده مسجل على الصنف نفسه.")}
                      </p>
                    </>
                  ) : lookupLoading ? null : (
                    <p className="text-muted-foreground">
                      {t(
                        "مفيش فواتير شراء من موردين للصنف ده، ومفيش سعر شراء مسجل عليه. سجّل سعر الشراء من شاشة الأصناف.",
                      )}
                    </p>
                  )}
                  {lookupLoading && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("بيتم تحميل فواتير الشراء…")}
                    </p>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {purchaseRows.map((r, i) => (
                    <li
                      key={i}
                      className="flex items-center justify-between gap-2 px-1 py-2 text-sm"
                    >
                      <span className="truncate font-semibold">{r.party || t("بدون مورد")}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        ({r.date})
                      </span>
                      <span className="shrink-0 font-bold tabular-nums">
                        (<Money value={r.price} settings={settings} />)
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* A tap on a line offers its three actions: no hunting for the small icons on the row. */}
      <Dialog
        open={rowMenu !== null}
        onOpenChange={(v) => {
          if (!v) {
            setRowMenu(null);
            setRowEdit(false);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-[20rem] gap-3 rounded-xl p-4">
          {rowMenu !== null && items[rowMenu] ? (
            <>
              <DialogTitle className="text-center text-base font-bold">
                {items[rowMenu].product_name}
              </DialogTitle>
              <p className="text-center text-sm text-muted-foreground">
                {formatQty(items[rowMenu].qty)} {unitOf(items[rowMenu])} —{" "}
                <Money value={items[rowMenu].total} settings={settings} />
              </p>
              {rowEdit && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="lbl">{t("الكمية")}</p>
                    <Input
                      className="h-11 text-center tabular-nums"
                      inputMode="decimal"
                      dir="ltr"
                      value={rowQty}
                      {...selectOnFocus}
                      onChange={(e) => setRowQty(e.target.value)}
                      aria-label={t("الكمية")}
                    />
                  </div>
                  <div>
                    <p className="lbl">{t("السعر")}</p>
                    <Input
                      className="h-11 text-center tabular-nums"
                      inputMode="decimal"
                      dir="ltr"
                      value={rowPrice}
                      {...selectOnFocus}
                      onChange={(e) => setRowPrice(e.target.value)}
                      aria-label={t("السعر")}
                    />
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2">
                {rowEdit ? (
                  <>
                    <Button
                      className="gbtn h-11 flex-1"
                      onClick={() => {
                        const idx = rowMenu;
                        if (idx === null) return;
                        markChosen(idx);
                        setQty(idx, parseNumber(rowQty));
                        setPrice(idx, parseNumber(rowPrice));
                        setRowEdit(false);
                        setRowMenu(null);
                      }}
                    >
                      {t("حفظ")}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-11 flex-1"
                      onClick={() => setRowEdit(false)}
                    >
                      {t("إلغاء")}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      className="gbtn h-11 flex-1"
                      onClick={() => {
                        const it = rowMenu === null ? null : items[rowMenu];
                        setRowQty(String(it?.qty ?? 0));
                        setRowPrice(String(it?.price ?? 0));
                        setRowEdit(true);
                      }}
                    >
                      {t("تعديل")}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-11 flex-1 border-destructive text-destructive-deep"
                      onClick={() => {
                        const idx = rowMenu;
                        if (idx !== null) setItems((cur) => cur.filter((_, i) => i !== idx));
                        setRowMenu(null);
                        setRowEdit(false);
                      }}
                    >
                      {t("حذف")}
                    </Button>
                    <Button
                      variant="ghost"
                      className="h-11 flex-1"
                      onClick={() => setRowMenu(null)}
                    >
                      {t("إلغاء")}
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        {/* **النافذة بتكبر مع الشاشة** (٢٣ ديسمبر ٢٠٢٦): كانت `max-w-sm` (٣٨٤px) على شاشة ١٢٨٠ —
            نافذة ضيقة في نص شاشة واسعة. على الموبايل زي ما هي، وعلى الشاشة الكبيرة بتاخد عرض أوسع. */}
        <DialogContent className="nv max-h-[90vh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto border-4 border-primary sm:max-w-md lg:max-w-lg">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("دفع")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2.5">
            <Row label={t("إجمالي الفاتورة")}>
              <div className="flex h-10 w-36 items-center justify-center rounded-md border border-input bg-muted px-2 font-bold text-blue-700">
                <Money value={total} settings={settings} />
              </div>
            </Row>
            {isSale && !isQuote && (
              <Row label={t("نوع الفاتورة")}>
                {/* The one place the type is set, so both choices are always visible and one tap switches. */}
                <span className="flex gap-1.5">
                  <Button
                    type="button"
                    size="chip"
                    variant={saleKind === "cash" ? "chipActive" : "chip"}
                    onClick={() => {
                      kindTouched.current = true;
                      setSaleKind("cash");
                      setMethod("cash");
                    }}
                  >
                    {t("نقدي")}
                  </Button>
                  <Button
                    type="button"
                    size="chip"
                    variant={saleKind === "credit" ? "chipActive" : "chip"}
                    onClick={() => {
                      kindTouched.current = true;
                      setSaleKind("credit");
                      setMethod("credit");
                    }}
                  >
                    {t("آجل")}
                  </Button>
                </span>
              </Row>
            )}
            {isSale && !isQuote && (
              /**
               * **النوع مكتوب بالكلام تحت المفتاح** (٢٨ ديسمبر ٢٠٢٦، مينا: «ليه فاتورتين مكتوبين آجل
               * وهما نقدي»): المفتاح لوحده كان سهل يتفوّت — خصوصًا لما الفاتورة تفتح بنوعها الأصلي أو
               * تتنسخ من فاتورة آجلة. السطر ده بيقول النوع الحالي وأثره على الفلوس قبل الحفظ.
               */
              <p className="text-xs font-semibold text-muted-foreground">
                {saleKind === "cash"
                  ? t("نوع الفاتورة: نقدي — المدفوع بيتقفل على الإجمالي.")
                  : t("نوع الفاتورة: آجل — الباقي بيتسجل على حساب العميل.")}
              </p>
            )}
            {type === "purchase" && (
              <Row label={t("نوع الفاتورة")}>
                <span className="flex gap-1.5">
                  <Button
                    type="button"
                    size="chip"
                    variant={purchaseKind === "cash" ? "chipActive" : "chip"}
                    onClick={() => setPurchaseKind("cash")}
                  >
                    {t("نقدي")}
                  </Button>
                  <Button
                    type="button"
                    size="chip"
                    variant={purchaseKind === "credit" ? "chipActive" : "chip"}
                    onClick={() => setPurchaseKind("credit")}
                  >
                    {t("آجل")}
                  </Button>
                </span>
              </Row>
            )}
            {isSale && !noParty && (
              <Row label={t("طريقة الدفع")}>
                <select
                  className="h-10 w-36 px-2 text-sm"
                  value={method}
                  onChange={(e) => {
                    // The method no longer decides the type: «آجل» is the type, set by its own chip.
                    const m = e.target.value as Method;
                    setMethod(m);
                    setMethodTouched(true);
                    if (m === "cash") setSaleKind("cash");
                  }}
                >
                  {METHOD_CHOICES.map((m) => (
                    <option key={m.key} value={m.key}>
                      {t(m.label)}
                    </option>
                  ))}
                </select>
              </Row>
            )}
            {!isReturnType && paidSplit.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">
                  {t("أجزاء المدفوع — كل جزء بطريقة دفع")}
                </p>
                {paidSplit.map((part, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <NumberField
                      className="h-10 w-24 text-center"
                      placeholder={t("مفيش")}
                      value={part.amount}
                      onValue={(v) => {
                        setPartsTouched(true);
                        setPaidSplit(paidSplit.map((x, j) => (j === i ? { ...x, amount: v } : x)));
                      }}
                    />
                    <select
                      className="h-10 min-w-0 flex-1 px-2 text-sm"
                      aria-label={t("طريقة الدفع")}
                      value={part.method}
                      onChange={(e) => {
                        setPartsTouched(true);
                        setPaidSplit(
                          paidSplit.map((x, j) => (j === i ? { ...x, method: e.target.value } : x)),
                        );
                      }}
                    >
                      {METHOD_CHOICES.map((m) => (
                        <option key={m.key} value={t(m.label)}>
                          {t(m.label)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="text-xs font-bold text-destructive-deep"
                      onClick={() => {
                        setPartsTouched(true);
                        setPaidSplit(paidSplit.filter((_, j) => j !== i));
                      }}
                    >
                      {t("امسح")}
                    </button>
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">
                  {t("مجموع الأجزاء: {v0} — المدفوع: {v1}", {
                    v0: moneyWithCurrency(splitTotal, settings),
                    v1: moneyWithCurrency(Number(paidToSave) || 0, settings),
                  })}
                </p>
                {partsMismatch && (
                  /**
                   * **الرسالة بالرقمين والفرق** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦): «الأجزاء ١٠٠٠
                   * والمدفوع ٧٠٠ — الفرق ٣٠٠». رقم واحد واضح يتظبط في ثانية، بدل «أكبر/أقل من».
                   * والحفظ مقفول لحد ما يتظبط (`partsMismatch`).
                   */
                  <p className="text-xs font-semibold text-destructive-deep">
                    {t("الأجزاء {v0} والمدفوع {v1} — الفرق {v2}. ظبّطهم قبل الحفظ.", {
                      v0: moneyWithCurrency(splitTotal, settings),
                      v1: moneyWithCurrency(Number(paidToSave) || 0, settings),
                      v2: moneyWithCurrency(Math.abs(partsDiff), settings),
                    })}
                  </p>
                )}
              </div>
            )}
            {!isReturnType && (
              <Row label={kind === "purchase" ? t("المدفوع للمورد") : t("المدفوع")}>
                <NumberField
                  className="h-10 w-36 text-center"
                  // **النقدي بياخد مبلغ أقل** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦): الحقل كان `readOnly` في وضع
                  // النقدي وقيمته `paidToSave` (الإجمالي)، فاللي بيكتبه المستخدم بيتكتب فوقه في
                  // الرندر اللي بعده والفاتورة بتتحفظ بالإجمالي. دلوقتي الحقل مفتوح وبيقرا من
                  // الحالة اللي بتتحفظ. الأجزاء بس هي اللي بتقفل الحقل (لأن المبلغ ساعتها مجموعها).
                  readOnly={paidSplit.length > 0}
                  // The figure that will actually be saved, not the parts' sum: an edit keeps the
                  // invoice's own paid amount, so showing the parts total here said 800 while the line
                  // above it said المدفوع 700. One figure, the one that gets written.
                  // **النقدي مدفوع بالكامل** (مني، ٢٣ ديسمبر ٢٠٢٦): الخانة بتتملى بالإجمالي لوحدها،
                  // وقابلة للتعديل لو دفع جزء، ولو مسحها ترجع تتملى — النقدي مدفوع.
                  value={
                    paidSplit.length > 0
                      ? Number(paidToSave) || 0
                      : // الخانة بتتملى بالإجمالي في النقدي **لحد ما حد يكتب فيها**؛ بعد كده الرقم
                        // اللي مكتوب هو اللي يبان — ولو صفر.
                        cashMode && !paidTouchedRef.current && !(Number(paid) > 0)
                        ? total
                        : paid
                  }
                  onValue={(v) => {
                    /**
                     * **مسح الخانة في النقدي = رجوع للإجمالي، والصفر المكتوب = صفر** (٢٥ ديسمبر ٢٠٢٦).
                     * كان الشرط `!(Number(v) > 0)`، فالـ«٠» كان بيتقري «فاضي» ويترجع للإجمالي:
                     * فاتورة نقدية ١٠٠٠ كتب فيها صفر كانت بتتحفظ مدفوع ١٠٠٠، وكشف الحساب يقول
                     * «مدفوع مع الفاتورة ١٠٠٠» والشاشة تقول «مدفوع ٠».
                     */
                    const blank = paidBoxBlank(v);
                    const next = cashMode && blank ? total : v;
                    paidRef.current = next;
                    paidTouchedRef.current = cashMode && blank ? false : true;
                    setPaid(next);
                  }}
                  placeholder={t("سيبه فاضي لو مفيش")}
                />
              </Row>
            )}
            {/**
              * **النقدي بيسمح بتقسيم الدفع** (٢٤ ديسمبر ٢٠٢٦، قرار مينا، عيب ٣٥٧): عميل بيدفع جزء
              * كاش وجزء فيزا في نفس الفاتورة. الشرط كان `!cashMode` فالنقدي كان بيقفل التقسيم خالص.
              */}
            {!isReturnType && paidSplit.length === 0 && (
              <button
                type="button"
                className="text-xs font-bold text-primary"
                onClick={() => {
                  setPartsTouched(true);
                  setPaidSplit([
                    {
                      amount: typedPaid > 0 ? typedPaid : 0,
                      method: t(METHOD_CHOICES.find((m) => m.key === method)?.label ?? METHOD_CHOICES[0]!.label),
                    },
                  ]);
                }}
              >
                {t("+ قسّم المدفوع على أكتر من طريقة")}
              </button>
            )}
            {!isReturnType && !cashMode && paidSplit.length > 0 && (
              <button
                type="button"
                className="text-xs font-bold text-primary"
                onClick={() => {
                  setPartsTouched(true);
                  setPaidSplit([...paidSplit, { amount: 0, method: t(METHOD_CHOICES[0]!.label) }]);
                }}
              >
                {t("+ جزء بطريقة تانية")}
              </button>
            )}
            {!isReturnType && !cashSale && typedPaid > total + 0.004 && (
              <p className="text-xs font-semibold text-muted-foreground">
                {t("المدفوع أكبر من الفاتورة — الزيادة ({a}) هتخصم من رصيده في الحساب", {
                  a: moneyWithCurrency(round2(typedPaid - total), settings),
                })}
              </p>
            )}
            <Row label={t("خصم")}>
              <span className="flex items-center gap-1.5">
                <NumberField
                  className="h-10 w-20 text-center"
                  value={discountAmountShown}
                  onValue={(v) => {
                    setDiscountAmount(v);
                    setDiscountMode("amount");
                  }}
                  placeholder={t("مفيش")}
                  aria-label={t("خصم مبلغ")}
                />
                <span className="text-sm">{currencyOf(settings)}</span>
                <NumberField
                  className="h-10 w-16 text-center"
                  value={discountPctShown}
                  onValue={(v) => {
                    setDiscountPercent(v);
                    setDiscountMode("percent");
                  }}
                  placeholder={t("مفيش")}
                  aria-label={t("خصم ٪")}
                />
                <span className="text-sm">%</span>
              </span>
            </Row>
            {!isReturnType && (
              <div className="rounded-lg border border-dashed border-border p-2">
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
                  {t("مصاريف إضافية")}
                </p>
                {extras.map((e, i) => (
                  <div key={i} className="mb-1.5 flex items-center gap-1.5">
                    <Input
                      className="h-9 flex-1"
                      value={e.name}
                      onChange={(ev) =>
                        setExtras((l) =>
                          l.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)),
                        )
                      }
                      placeholder={t("اسم المصروف")}
                    />
                    <NumberField
                      className="h-9 w-20"
                      value={e.amount}
                      onValue={(v) =>
                        setExtras((l) => l.map((x, j) => (j === i ? { ...x, amount: v } : x)))
                      }
                      placeholder={t("مفيش")}
                    />
                    <button
                      type="button"
                      aria-label={t("حذف")}
                      className="px-2 text-destructive-deep"
                      onClick={() => setExtras((l) => l.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap gap-1.5">
                  {EXTRA_CHARGE_PRESETS.map((n) => (
                    <Button
                      key={n}
                      type="button"
                      size="chip"
                      variant="chip"
                      onClick={() => setExtras((l) => [...l, { name: t(n), amount: 0 }])}
                    >
                      + {t(n)}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    size="chip"
                    variant="chip"
                    onClick={() => setExtras((l) => [...l, { name: "", amount: 0 }])}
                  >
                    + {t("أخرى")}
                  </Button>
                </div>
              </div>
            )}
            {!noParty && (
              <Row label={isPurchase ? t("المورد") : t("العميل")}>
                {/*
                  **الخانة بتتكتب هنا** (٢٣ ديسمبر ٢٠٢٦): كانت `readOnly`، والرسالة اللي تحتها
                  بتقول «اقفل النافذة واكتبه في خانة العميل فوق» — يعني بتطلّع المستخدم من النافذة
                  تاني وتقوله يكتب في خانة هي أصلًا قصاده. دلوقتي الخانة نفسها بتتكتب، والرسالة
                  بتقول «اكتب اسم العميل هنا».
                */}
                <Input
                  className="h-10 w-44"
                  value={partyName}
                  onChange={(e) => {
                    setPartyName(e.target.value);
                    setPartyId(null);
                  }}
                  placeholder={isPurchase ? t("اسم المورد") : t("اسم العميل")}
                  aria-label={isPurchase ? t("اسم المورد") : t("اسم العميل")}
                />
              </Row>
            )}
            {!noParty && !partyName.trim() && (
              // The reason «حفظ» will not save is behind the dialog, so it is said here: a toast
              // that came from another screen left the button looking dead.
              <p className="text-xs font-bold text-destructive-deep">
                {t(
                  isPurchase
                    ? "اكتب اسم المورد هنا — أو اختار «شراء بدون مورد»"
                    : "اكتب اسم العميل هنا — أو اختار «بيع سريع بدون عميل»",
                )}
              </p>
            )}
            {!isReturnType && (
              <Row label={t("الباقي")}>
                <div className="flex h-10 w-36 items-center justify-center rounded-md border border-input bg-muted px-2">
                  <Money value={remainingNow} settings={settings} />
                </div>
              </Row>
            )}
            {!noParty && selected && (
              <Row label={t("الحساب الحالي")}>
                <div className="flex h-10 w-36 items-center justify-center rounded-md border border-input bg-muted px-2 font-bold text-blue-700">
                  <Money value={balanceAfter} settings={settings} />
                </div>
              </Row>
            )}
            <div>
              <p className="lbl">{t("ملاحظات")}</p>
              <Textarea
                ref={notesRef}
                className="min-h-16"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("ملاحظات إضافية...")}
              />
            </div>
            {saving && slowSave && (
              <p className="rounded-lg border border-border bg-secondary/50 p-2 text-xs text-muted-foreground">
                {t("لسه بيتحفظ — الشغل اللي كتبته محفوظ على الجهاز، وممكن تقفل النافذة.")}
              </p>
            )}
            {saveBlockerHere && (
              <div className="space-y-2">
                <p className="rounded-lg border border-destructive/50 bg-destructive/10 p-2 text-xs font-semibold leading-relaxed text-destructive-deep">
                  {t("الحفظ مش هينفع: {reason}", { reason: saveBlockerHere })}
                </p>
                {/**
                 * **الزرار جوّه النافذة** (٢٦ ديسمبر ٢٠٢٦): التحذير كان بيقول «اختار بيع سريع بدون
                 * عميل»، والزرار اللي بيعمل كده **برّه النافذة** — فالمستخدم يقف قدام تحذير بلا
                 * مخرج وهو شايف زرار «حفظ» مقفول. نفس اللي الزرار اللي برّه بيعمله بالحرف: عرض بس،
                 * مفيش أي لمسة على الإجمالي ولا الخصم ولا الباقي.
                 */}
                {!noParty && (
                  <Button
                    size="chip"
                    variant="chip"
                    onClick={() => {
                      setNoParty(true);
                      setSaleKind("cash");
                      setMethod("cash");
                      setPartyId(null);
                      setPartyName("");
                    }}
                  >
                    {isPurchase ? t("شراء بدون مورد") : t("بيع سريع بدون عميل")}
                  </Button>
                )}
              </div>
            )}
            <div className="sticky bottom-0 grid grid-cols-2 gap-2 bg-background pt-2">
              <Button className="gbtn h-11" onClick={save} disabled={saving || !!saveBlockerHere || partsMismatch}>
                {saving ? t("جارٍ الحفظ...") : justSaved ? t("تم الحفظ") : t("حفظ")}
              </Button>
              <Button
                variant="outline"
                className="h-11 rounded-xl"
                onClick={() => setPayOpen(false)}
              >
                {t("إلغاء")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[80vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("استيراد أصناف من فاتورة قديمة")}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={importSearch}
            onChange={(e) => setImportSearch(e.target.value)}
            placeholder={t("بحث برقم الفاتورة أو الاسم")}
            aria-label={t("بحث في الفواتير")}
          />
          {/* **قايمة الفواتير كلها ما تدخلش الشاشة وهي مش مفتوحة**: كانت بتتمرر للاستيراد دائمًا،
              فالشاشة شايلة ١٠٧٣٢ فاتورة في مسار الإدخال وهي مش محتاجاها (٢٠ ديسمبر ٢٠٢٦). */}
          <ImportInvoiceList
            search={importSearch}
            invoices={importOpen ? invoices : []}
            isPurchase={isPurchase}
            onPick={importFrom}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={copyOpen} onOpenChange={setCopyOpen}>
        <DialogContent className="max-h-[80vh] max-w-sm overflow-y-auto">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("نسخ لفاتورة")}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={copySearch}
            onChange={(e) => setCopySearch(e.target.value)}
            placeholder={t("بحث برقم الفاتورة أو الاسم")}
            aria-label={t("بحث في الفواتير")}
          />
          <ImportInvoiceList
            search={copySearch}
            invoices={copyOpen ? invoices : []}
            isPurchase={isPurchase}
            onPick={(inv: { id: string }) => {
              setCopyOpen(false);
              navigate({ to: "/new-invoice", search: { type: kind, copy: inv.id } });
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={blocker.status === "blocked"}>
        <DialogContent
          dir="rtl"
          className="w-[calc(100%-2rem)] max-w-[23.5rem] gap-3 rounded-2xl"
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="text-start text-base font-bold">
              {t("تحفظ التغييرات؟")}
            </DialogTitle>
            <DialogDescription className="text-start text-sm leading-6 text-muted-foreground">
              {t(
                "فيه تعديلات على الفاتورة دي لسه ما اتحفظتش. لو خرجت، التعديل هيفضل محفوظ على الجهاز وهترجعله لما تفتح الفاتورة تاني.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Button className="h-11" onClick={() => void leaveSaving()}>
              {t("حفظ")}
            </Button>
            <Button variant="outline" className="h-11" onClick={discardAndLeave}>
              {t("تجاهل التعديلات")}
            </Button>
            <Button variant="ghost" className="h-11" onClick={() => blocker.reset?.()}>
              {t("رجوع")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
