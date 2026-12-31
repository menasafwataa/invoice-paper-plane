import { unitOf, unitSuffix } from "@/lib/units";
import { useReadTimeout } from "@/lib/read-timeout";
import { INVOICE_LINES_PAGE, linesShownNote, visibleLines } from "@/lib/invoice-lines-page";
import { invoiceLinesOnDevice } from "@/lib/invoice-lines-read";
import { downloadModeOn } from "@/lib/offline-cache";
import { createFileRoute, Link, useNavigate, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { noteScreenCost } from "@/lib/screen-cost";
import { mergeById } from "@/lib/party-merge";
import { devicePartyIndexIo, partyInvoicesFromIndex } from "@/lib/party-index";
import { traceEnabled } from "@/lib/order-done";
import { FileDown, HandCoins, MessageCircle, Pencil, Printer, TrendingDown, Trash2 } from "lucide-react";
import { invoicesQuery, invoiceQuery, liveInvoice, takeServedFromDevice, invoiceReturnsQuery, partiesQuery, partyInvoicesQuery, partyPaymentsQuery, paymentsQuery, productsQuery, settingsQuery } from "@/lib/data";
import { fillInvoiceItemsMirror } from "@/lib/backup";
import { writeOrQueue, writeOrQueueAll } from "@/lib/write-queue";
import { useAllowed } from "@/components/app/NotAllowed";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { invoiceStockMovements, reverseStockMovements } from "@/lib/local-ledger";
import { InvoiceOfflineError, isNetworkFailure, isOnline, NEEDS_CONNECTION, shownSendProblem } from "@/lib/offline-errors";
import { FULL_HISTORY_DAYS, LINES_WINDOW_DAYS, warmLinesMirror } from "@/lib/data";

/** The window the device holds, in months, so the sentence and the constant cannot drift apart. */
const MIRROR_MONTHS = Math.max(1, Math.round(LINES_WINDOW_DAYS / 30));
import { forgetInvoice, refreshAfterInvoiceChange, rememberLocalInvoice } from "@/lib/invoice-cache";
import { copyAsOf } from "@/lib/paper-balance";
import { balanceGapFor, openingForPaper, paperAccountFor, paperPaymentsFor, partyRowsKnown } from "@/lib/paper-account";
import { readPendingOpenings } from "@/lib/pending-opening";
import { refundLineOf } from "@/lib/return-refund";
import { returnFlagLine } from "@/lib/return-excess";
import { forgetInvoiceInMirror, isNotLoaded, readOfflineEntry, saveLinesFromQuery, servedCopiesSnapshot } from "@/lib/offline-cache";
import { useNotLoaded, useServedSavedAt } from "@/lib/offline-status";
import { supabase } from "@/integrations/supabase/client";
import { invoiceBalance, linkedPaidToInvoice, liveLineCost, priceVsCost, type InvoiceBalance } from "@/lib/accounting";
import { storedBalanceOf } from "@/lib/invoice-balance-block";
import { coveredFromAccountFor, overpaidShownFor, paidShownFor, remainingShownFor } from "@/lib/paid-shown";
import { chainAdjusted, effectOf, writeChainAtomically } from "@/lib/balance-chain";
import { adjustStoredBalance } from "@/lib/stored-balance";
import { invoiceRemaining } from "./invoices";
import { invoicePaidLine } from "@/lib/invoice-paid-line";
import { round2 } from "@/lib/format";
import { formatDate, formatQty, invoiceNo, moneyWithCurrency } from "@/lib/format";
import {
  deleteImpact,
  orphanNote,
  overReturnLine,
  refundVoucherOf,
  refundVoucherSummary,
  type RefundVoucher,
} from "@/lib/invoice-delete-text";
import { Money, moneyTone } from "@/components/app/Money";
import { buildPdfFile, invoiceHtml, invoicePagesHtml, invoiceText, openWhatsapp, pctText, shareOrDownloadFile, sharePdf } from "@/lib/share";
import { shareFileToPhone } from "@/lib/share-file";
import { totalQtyLabel } from "@/lib/invoice-qty";
import { printDoc, printDocPages } from "@/lib/print-doc";
import { dropQueuedEdit, queuedUpdateFor, retryQueued } from "@/lib/offline-queue";
import { storedUserId } from "@/lib/auth-session";
import { clearNumberChange, markPrinted, staleNumberNotice, type NumberChange } from "@/lib/number-changes";
import { BranchBadge } from "@/components/app/BranchScope";
import { knownBranches } from "@/lib/scope";
import { invoiceExtras, invoiceTypeLabel, isPurchaseSide, type AppSettings, type Invoice, type InvoiceItem, type Party, type Payment, type Product } from "@/lib/types";
import { isLocalOnly } from "@/lib/local-only";
import { returnsOfInvoiceRows } from "@/lib/invoice-edit-save";
import { readLocalRowsExact, useLocalRows, useLocalRowsExact } from "@/lib/local-rows";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { RouteError } from "@/components/app/RouteError";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { applyQueuedPaymentWrites, asEditedInvoice, discardPending, pendingAsInvoices, useLocalPendingPayments, usePendingPayments, usePendingQueue, usePendingWrites } from "@/lib/pending";

import { t } from "@/lib/i18n";
import { askConfirm } from "@/components/app/ask-confirm";
import { paidPartLabel } from "@/lib/paid-parts";
import { paymentsOfInvoiceParty } from "@/lib/paid-allocation";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";

export const Route = createFileRoute("/_authenticated/invoice/$id")({
  head: () => ({
    meta: [
      { title: "تفاصيل الفاتورة — المندوب" },
      { name: "description", content: "عرض بنود الفاتورة وطباعتها ومشاركتها واتساب أو PDF." },
      { property: "og:title", content: "تفاصيل الفاتورة — المندوب" },
      { property: "og:description", content: "عرض الفاتورة وطباعتها ومشاركتها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // No loader: the screen reads the invoice itself, from the device first. Anything awaited here
  // is time the person spends looking at nothing, and with no connection it is the whole timeout.
  component: InvoiceDetail,
  // An invoice whose lines are not on the device says exactly that, instead of a generic page
  // about the connection: the way out is to open this invoice once with the network on.
  errorComponent: InvoiceError,
});

function InvoiceError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  if (!(error instanceof InvoiceOfflineError)) return <RouteError error={error} reset={reset} withNav={false} />;
  return <InvoiceOfflineNotice error={error} onRetry={() => { void router.invalidate(); reset(); }} />;
}

function InvoiceOfflineNotice({ error, onRetry }: { error: InvoiceOfflineError; onRetry: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { id } = Route.useParams();
  const older = error.message === "older";
  // The invoice's own row is on the phone even when its lines are not: the download keeps every
  // invoice header, the lines are what has a window. So the screen paints the number, the date, the
  // customer and the money from that row, and says the lines are what is missing - instead of the
  // whole screen being replaced by a notice with no invoice on it (Mena, 14 December 2026).
  const header = (qc.getQueryData<Invoice[]>(invoicesQuery().queryKey) ?? []).find((i) => i.id === id);
  // **عملة الشركة، مش الافتراضية**: السطور اللي تحت بتقرا الأرقام من صف الفاتورة اللي على الجهاز،
  // و`settings={null}` كان بيطبع العملة الافتراضية (ج.م) على فاتورة شركة عملتها غير كده — نفس الرقم
  // بعملتين على شاشتين (١٨ ديسمبر ٢٠٢٦). الإعدادات على الجهاز بنفس المفتاح اللي الشاشة الكاملة بتقرا به.
  const settings = qc.getQueryData<AppSettings>(settingsQuery().queryKey) ?? null;
  const [fetching, setFetching] = useState(false);
  /**
   * This invoice only: one request for one invoice's lines.
   *
   * The way out of «بنودها محتاجة نت» used to be «نزّل بنود كل الفواتير», which on a weak link is
   * the same dead end as nothing: he wants the invoice in his hand, not the whole history. The lines
   * are saved on the device, so the next open needs no connection at all.
   */
  const downloadThis = async () => {
    const uid = storedUserId();
    if (!uid) return;
    setFetching(true);
    try {
      const live = await liveInvoice(id);
      if (!live) {
        toast.error(t("الفاتورة دي مش موجودة على السيرفر."));
        return;
      }
      await saveLinesFromQuery([live], live.created_at ?? null, uid);
      toast.success(t("بنود الفاتورة دي نزلت — هتفتح من غير نت بعد كده."));
      onRetry();
    } catch {
      toast.error(t("مقدرناش نجهّزها — جرّب تاني."));
    } finally {
      setFetching(false);
    }
  };
  /**
   * One tap puts the lines of the whole history on the device, so an invoice older than the window
   * stops being a dead end: from then on it opens, prints and reports with no connection at all.
   */
  const downloadAll = async () => {
    const uid = storedUserId();
    if (!uid) return;
    setFetching(true);
    try {
      const ok = await warmLinesMirror(uid, FULL_HISTORY_DAYS, true);
      if (ok) {
        toast.success(t("بنود كل الفواتير نزلت على الموبايل — هتفتح من غير نت بعد كده."));
        onRetry();
      } else {
        toast.error(t("مقدرناش نجهّزها — جرّب تاني."));
      }
    } catch {
      toast.error(t("مقدرناش نجهّزها — جرّب تاني."));
    } finally {
      setFetching(false);
    }
  };
  return (
    <div className="grid min-h-[50vh] place-items-center px-4 text-center">
      <div className="max-w-sm">
        {header && (
          <div className="mb-4 rounded-xl border border-border bg-card p-4 text-start shadow-card">
            <p className="text-sm font-bold">
              {invoiceTypeLabel(header)} {invoiceNo(header.number) || header.id.slice(0, 8)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("التاريخ:")} {formatDate(header.created_at)}
              {header.party_name ? ` · ${header.party_name}` : ""}
            </p>
            <div className="mt-2 space-y-1 text-sm">
              <Line label={t("الإجمالي:")} value={<Money value={header.total} settings={settings} />} />
              {/* «المدفوع» بنفس قاعدة «الباقي» اللي تحته: `paid_amount` الخام كان بيطلع ٠ على بيع نقدي
                  قديم مدفوع بالكامل، فالسطرين ما يكملوش بعض (٣٠ ديسمبر ٢٠٢٦). */}
              {header.invoice_type !== "sale_return" && header.invoice_type !== "purchase_return" && (
                <Line label={t("المدفوع:")} value={<Money value={invoicePaidLine(header)} settings={settings} />} />
              )}
              {/* نفس قاعدة قايمة الفواتير: المرتجع مالهوش «باقي»، والفاتورة المدفوعة بالكامل صفر.
                  قبل كده كان بيستخدم `remainingOf` على الهيدر، فمرتجع كان بيقول إجماليه كأنه دين. */}
              <Line
                label={t("الباقي:")}
                value={<Money value={invoiceRemaining(header)} settings={settings} />}
                valueClass={invoiceRemaining(header) > 0 ? "text-destructive-deep" : ""}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("البنود مش على الموبايل — نزّلها مرة واحدة والنت شغال.")}
            </p>
          </div>
        )}
        <p className="text-lg font-bold text-foreground">
          {older
            ? t("الفاتورة دي أقدم من النسخة اللي على الموبايل ({m} شهر) — بنودها محتاجة نت", { m: String(MIRROR_MONTHS) })
            : t("الفاتورة دي مش متحمّلة على الموبايل")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {older
            ? t("البنود المحفوظة على الجهاز بترجع آخر {m} شهر. افتح الفاتورة مرة واحدة والنت شغال، وهتفضل عليها بعد كده.", { m: String(MIRROR_MONTHS) })
            : t("محتاجة نت مرة واحدة عشان تنزل، وبعد كده بتفتح من غير نت.")}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button disabled={fetching} onClick={() => void downloadThis()}>
            {fetching ? t("بيتنزّل…") : t("نزّل بنود الفاتورة دي")}
          </Button>
          {older && (
            <Button variant="outline" disabled={fetching} onClick={() => void downloadAll()}>
              {t("نزّل بنود كل الفواتير")}
            </Button>
          )}
          <Button variant="outline" onClick={() => void navigate({ to: "/invoices" })}>{t("الفواتير")}</Button>
        </div>
      </div>
    </div>
  );
}

function InvoiceDetail() {
  const { id } = Route.useParams();
  // Nothing on this screen is awaited in a loader: the invoice comes from the device first, and
  // everything around it fills in without holding up the invoice itself.
  // An invoice still on the device has its final number already, so it opens and prints right away,
  // before it reaches the server. It is read from the queue, not from the server.
  // **الفاتورة المستنية معرّفها `saveKey` (uuid) مش بادئة `L-`**. الشرط القديم كان بادئة، فكل فاتورة
  // على الطابور كانت بتتعامل كأنها على السيرفر: أزرار السيرفر تظهر عليها، والحذف يروح على معرّف مش
  // موجود، والتعديل يضيع. بنسأل الطابور نفسه بدل ما نخمّن من شكل المعرّف.
  const queue = usePendingQueue();
  const isLocal = /^L-/.test(id) || queue.some((q) => q.kind !== "update" && !q.invoiceSent && q.localId === id);
  /**
   * **سطر الانتظار ما يفضلش للأبد** (٢٠ ديسمبر ٢٠٢٦، مينا: «فاتورة محفوظة بتفتح على الفاتورة لسه
   * بتتقرا من الجهاز وبتفضل كده للأبد»). الشرط كان `invoiceRead.isPending` لوحده، والقراءة ممكن
   * تفضل معلّقة (شبكة، بنود، مهلة) — فيقف المستخدم على سطر واحد بلا نهاية.
   *
   * بعد ثانيتين بنكمّل باللي متاح: رأس الفاتورة وأرقامها، والبنود تتقال إنها لسه بتتقرا.
   */
  const writes = usePendingWrites();
  /**
   * **الطابور بيتحوّل مرة واحدة في الرسم** (٣١ ديسمبر ٢٠٢٦، قياس): `pendingAsInvoices` كانت
   * بتتنادى **تلات مرات** في نفس الرسم — السطر المحلي، وفواتير الطرف من الطابور، والمرتجعات —
   * وكل نداء بيمشي على الطابور كله ويبني صفوف جديدة. التحويل بقى في `useMemo` واحد، والثلاثة
   * بياخدوا نفس المصفوفة، فمرجعها ثابت ما دام الطابور والكتابات ما اتغيّروش.
   */
  const queuedInvoices = useMemo(() => pendingAsInvoices(queue), [queue]);
  const localInvoice = isLocal ? queuedInvoices.find((i) => i.id === id) : undefined;
  // An edit to a saved invoice waits on the device the same way a new one does, and the screen
  // shows what he typed - so it has to say that the server does not have it yet.
  const queuedEdit = isLocal ? undefined : queuedUpdateFor(queue, id);
  /**
   * What the paper says when the sheet is printed from a device copy whose edit has not reached the
   * server: the person holding it must not be told the books already have these lines. Without this
   * the paper and the books disagreed and only the screen knew.
   */
  /**
   * **«نسخة محلية — التعديل لسه ما اتبعتش للسيرفر» ممنوعة في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦، مينا:
   * سطر طالع تحت الفاتورة في الـPDF). في الوضع المحلي مفيش سيرفر يتبعت له أصلاً، والسطر بيوهم
   * إن فيه شغل مستني — نفس عيلة «قايمة ما نزلتش». السطر بيفضل بس لما يكون فيه سيرفر فعلاً.
   */
  const localCopyNote = queuedEdit && !isLocalOnly() ? t("نسخة محلية — التعديل لسه ما اتبعتش للسيرفر") : undefined;
  /**
   * **الفاتورة المحفوظة للتوّ بتتعرض من الكاش، مش بعد قراءة** (٢٢ ديسمبر ٢٠٢٦). الحفظ بيكتبها في
   * `["invoice", id]` قبل ما الشاشة تتنقل؛ الشاشة كانت بتتجاهل الكاش وتستنى قراءة الجهاز، فالمستخدم
   * يقف على «الفاتورة لسه بتتقرا من الجهاز…» على فاتورة عنده. `initialData` بيعرضها في نفس اللحظة،
   * والقراءة بتكمل في الخلفية.
   */
  const invoiceCache = useQueryClient();
  const cachedInvoice = invoiceCache.getQueryData<Invoice>(["invoice", id]);
  // `placeholderData` مش `initialData`: بتتعرض فورًا وبتفضل تُقرأ في الخلفية (بسقفها).
  /**
   * **في الوضع المحلي صفر طلبات سيرفر** (٢٥ ديسمبر ٢٠٢٦): الشاشة دي لوحدها كانت بتفتح ٧ استعلامات
   * شبكة، وكل واحد بيتكرر ٣ مرات، فالمستخدم واقف على شاشة بتضرب ~٣٨ طلب في ٤ ثواني. البيانات
   * بتتقرا من مخزن الجهاز (`useLocalRows` → `readAll`) بدل السيرفر.
   */
  const device = isLocalOnly();
  /**
   * **قراءة الفاتورة شغالة في الوضع المحلي كمان** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc369: القايمة فيها
   * الفاتورة، وبفتحها «الفاتورة مش موجودة على الجهاز»).
   *
   * الشاشة كانت بتقرا **الطابور بس** في الوضع المحلي (`localInvoice`)، والفاتورة اللي اتحفظت خلاص
   * وخرجت من الطابور ماكانش ليها مصدر خالص. `invoiceQuery` نفسها بتقرا الجهاز الأول بسقف ثانية،
   * وبعدها القايمة المحفوظة — فهي المصدر الصح في الحالتين.
   */
  const invoiceRead = useQuery({
    ...invoiceQuery(id),
    ...(cachedInvoice ? { placeholderData: cachedInvoice } : {}),
  });
  // **السطور بمفتاح الفاتورة، عند الطلب** (٢٨ ديسمبر ٢٠٢٦): المستند الكامل محفوظ في `invoice:<id>`.
  // الهيدريشن ما اتغيّرش — لو القايمة جابت سطورها هي اللي بتتعرض، والمفتاح بيتقرا بس لما تبقى رؤوس.
  const [linesByKey, setLinesByKey] = useState<InvoiceItem[] | null>(null);
  useEffect(() => {
    if ((invoiceRead.data?.invoice_items?.length ?? 0) > 0) return setLinesByKey(null);
    let alive = true;
    void (async () => {
      const uid = storedUserId();
      if (!uid) return;
      /**
       * **المستند بلا بنود ≠ الفاتورة بلا بنود** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد: (ب)).
       *
       * ترميم ٤٢١ بيكتب لكل فاتورة من الـ٣٧٦ مستند برأس وبلا بنود، والتعمير بيكتب بنود الـ٢٥٩ في
       * قايمة `invoice_items` بس. القراءة هنا بتمشي: المستند، وبعده القايمة مفلترة بمعرّف الفاتورة
       * (`invoiceLinesOnDevice`) — من غير أي كتابة زيادة على جهاز حد.
       */
      const rows = await invoiceLinesOnDevice(uid, id).catch(() => [] as InvoiceItem[]);
      if (alive && rows.length) setLinesByKey(rows);
    })();
    return () => {
      alive = false;
    };
  }, [id, invoiceRead.data]);

  /**
   * **سطر الانتظار بيتقال مرة واحدة للفاتورة الواحدة، وبعد ثانيتين ما بيرجعش** (٢١ ديسمبر ٢٠٢٦، مينا:
   * «الفاتورة لسه بتتقرا من الجهاز» ووقف). الحالة القديمة كانت `boolean` بتترجع `false` كل مرة
   * القراءة تخرج من `pending` وترجع له — فأي إعادة محاولة كانت بتبدأ العدّ من الأول، والشاشة تقدر
   * تفضل على السطر ده بلا نهاية. دلوقتي الحالة مربوطة بمعرّف الفاتورة: بعد ثانيتين على الفاتورة دي،
   * الشاشة ما ترجعش للسطر ده أبدًا، وتعرض اللي في إيدها أو رسالة خطأ بزرار محاولة.
   */
  const readTimedOut = useReadTimeout(id, 2000);
  // عدد السطور المعروضة على الشاشة (مش في الحساب ولا على الورق).
  const [shownLines, setShownLines] = useState(INVOICE_LINES_PAGE);
  /**
   * التعديل المعلّق بيتطبق فوق اللي جاي من السيرفر كمان، مش على نسخة الجهاز بس. الجهاز ممكن ما يكونش
   * حامل نسخة محفوظة للفاتورة، وساعتها الشاشة كانت بترسم نسخة السيرفر القديمة وهي فوقها بتقول «نسخة
   * محلية — التعديل لسه ما اتبعتش»: تناقض في نفس الشاشة (مينا، ١٦ ديسمبر ٢٠٢٦).
   */
  /**
   * **الفاتورة بتفتح من صف القايمة لو المستند مش على الجهاز** (٢٩ ديسمبر ٢٠٢٦، مينا: «أغلب الفواتير
   * بتقول مش موجودة على الجهاز»).
   *
   * ترميم ٤٢١ نضّف المستندات الكاملة من الجهاز، والقايمة فضلت حاملة الرؤوس. الشاشة كانت بتدوّر على
   * المستند بس، فما تلاقيهوش ⇒ «الفاتورة مش موجودة على الجهاز» على فاتورة القايمة نفسها شايفاها.
   * صف القايمة بيكفي لرأس الفاتورة، والبنود بتيجي من `invoiceLinesOnDevice` (المستند ← قايمة
   * `invoice_items`). قراءة من الكاش بس — مفيش قراءة تاريخ جديد، ومفيش أي كتابة على جهاز حد.
   */
  const cachedList = useQuery({ ...invoicesQuery(), enabled: false });
  const listRow = (cachedList.data ?? []).find((row) => String(row.id) === String(id)) as Invoice | undefined;
  const invoice: Invoice | undefined =
    (localInvoice ?? (invoiceRead.data && queuedEdit ? asEditedInvoice(invoiceRead.data, queuedEdit) : invoiceRead.data)) ??
    listRow ??
    undefined;
  // What each item costs, so a line sold at or below cost is marked here too, not only while typing.
  /**
   * **التكلفة من نفس مصدر شاشة الفاتورة** (٣٠ ديسمبر ٢٠٢٦): الخريطة كانت بتقرا `cost_price` الخام،
   * وشاشة الإدخال والطلبات بتقرا `shownPurchaseCost`. نفس الفاتورة: التحذير بيظهر في الإدخال وما
   * بيظهرش هنا — و٢٨٢ صنف عند مينا كارتهم صفر وسعرهم في فواتير الشراء.
   */
  const { data: serverProducts = [] } = useQuery({ ...productsQuery(), enabled: !device });
  const { data: deviceProducts = [] } = useLocalRows<Product>("products", device);
  const products = device ? deviceProducts : serverProducts;
  // **بعد تعريف `products`** (٣٠ ديسمبر ٢٠٢٦): السطرين دول كانوا فوقه فـ`tsc` رفضهم
  // («Block-scoped variable 'products' used before its declaration»).
  const needsInvoiceCost = products.some((p) => !(Number(p.cost_price) > 0));
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  // بيانات الأصناف مش على الجهاز: الفاتورة نفسها (اسم/سعر/وحدة) جاية من سطورها، فالتنبيه للكاشير
  // في الشاشة بس — ومش بيروح على الورق. (مين، ١٧ ديسمبر ٢٠٢٦)
  const productsMissing = useNotLoaded("products");
  const { data: settings = null } = useQuery(settingsQuery());
  /**
   * **المرتجعات من الجهاز في الوضع المحلي** (٣٠ ديسمبر ٢٠٢٦، مقاس على ١٫٩٫٤٦٦): الاستعلام كان
   * `enabled: !isLocal && !device`، ومينا محلي بالكامل ⇒ `returns` تفضل `[]` للأبد، و`hasReturns`
   * تبقى غلط، والزرار «تعديل» يظهر على فاتورة عليها مرتجع. وأسوأ من كده: حذف الفاتورة كان بيسيب
   * مرتجعاتها ورا (السطر اللي بيمسحها مش بيتنفّذ أصلًا)، وسطر «المرتجع الزيادة» بيتحسب على صفر.
   * الحل: القراءة من مستندات الجهاز نفسها اللي الشاشة محمّلة بيها (`ref_invoice_id`)، والاستعلام
   * بيفضل للسيرفر في وضع المزامنة.
   */
  const { data: serverReturns = [] } = useQuery({ ...invoiceReturnsQuery(id), enabled: !isLocal && !device });
  // Only this party's invoices: the balance line filters by party anyway, and this is a fraction
  // of the history. It stays empty for a cash invoice with no party.
  const partyInvoicesRead = useQuery({
    ...partyInvoicesQuery(invoice?.party_id ?? ""),
    enabled: !!invoice?.party_id && !device,
  });
  // The account block is worked out on the device, from the copy the phone holds: offline the query
  // above answers from that same copy instead of the server, and this invoice and anything else
  // still queued for the same party count in it the way they will once they land. A sale made a
  // minute ago with no signal must not be missing from «الرصيد الحالي».
  const queuedParty = invoice?.party_id
    ? queuedInvoices.filter((i) => i.party_id === invoice.party_id && i.id !== invoice.id)
    : [];
  // The company-wide invoice list the download fills, read from the cache only: this screen must not
  // start a download of its own. The per-party read above has a saved copy only for a party whose
  // statement was opened before, so offline it answers empty while his invoices sit right here.
  /**
   * **قايمة الجهاز الكاملة، مش نسخة الكاش الجزئية** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367: ورقة
   * العميل بتطبع «الرصيد غير متاح» ٣ مرات والفاتورة في القايمة).
   *
   * `invoicesQuery()` بـ`enabled: false` كان بياخد اللي في الكاش وقتها — وده قراءة فرقية، مش التاريخ
   * كله. فالرصيد ما بيتحسبش. `useInvoicesWithPending` في الوضع المحلي بيرجّع `invoicesForScreen`
   * (نفس مصدر القايمة) + الطابور، فحساب العميل بيطلع من مستنداته.
   */
  /**
   * **فواتير الطرف من فهرس الجهاز، مش قايمة الشركة الكاملة** (٢٧ ديسمبر ٢٠٢٦): القياس قال إن الحساب
   * ٧٠ مللي والثواني في القراءة الباردة (١٠٬٨٠٥ مستند عشان فاتورة واحدة). الفهرس بيخزّن معرّفات بس،
   * والشاشة بتقرا مستندات الطرف لوحدها، والرصيد بيتحسب من المستندات دي زي ما هو.
   *
   * `useInvoicesWithPending` المشترك ما اتلمسش: الشاشات التانية لسه بتستعمله. هنا بنقرا من الفهرس،
   * وطول ما القراية شغالة مفيش رقم: `indexLoading` بيمنع `bal` (الشاشة بتقول «بيتحمّل» مش صفر).
   */
  const partyIdForIndex = invoice?.party_id ?? "";
  const partyIndexQuery = useQuery({
    queryKey: ["party-invoices-index", partyIdForIndex],
    enabled: !!partyIdForIndex && device,
    queryFn: async () => {
      const uid = storedUserId();
      if (!uid) return [] as Invoice[];
      const out = await partyInvoicesFromIndex<Invoice>(partyIdForIndex, devicePartyIndexIo(uid));
      if (out.rebuilt) noteScreenCost("party-index", `فهرس الطرف اتبنى تاني (${out.reason}) · ${out.docsRead} مستند`);
      return out.invoices;
    },
  });
  const indexLoading = !!partyIdForIndex && device && partyIndexQuery.data === undefined;
  /**
   * **قايمة الطرف من المستندات كلها، مش من فهرس** (٢٧ ديسمبر ٢٠٢٦، قياس على دامب مينا): فاتورة شراء
   * L-PU-16710 للمورد «اسلام مجمدات سيتي» طلعت «الرصيد السابق −٢٦٦٬٧٨٨٫٥١»، والرقم ده بالحرف =
   * (إجمالي فواتير المورد − المدفوع) **ناقص فاتورة واحدة بـ١٬٥٨٩** (`ق-01465`، الأقدم، ١٤ مارس
   * ٢٠٢٥) — يعني فهرس الطرف ما جابش أقدم مستند. الرصيد بيتحسب من **مستندات الجهاز** (`readAll`)،
   * نفس المصدر اللي `balancesOfParties()` بتقرا منه، مش من فهرس ممكن يكون ناقص.
   */
  const deviceAllInvoices = useLocalRows<Invoice>("invoices", device);
  /**
   * **المرتجعات من مستندات الجهاز** (٣٠ ديسمبر ٢٠٢٦، مقاس على ١٫٩٫٤٦٦): الحارس كان بيقرا من استعلام
   * سيرفر مقفول في الوضع المحلي (`enabled: !isLocal && !device`)، ومينا محلي بالكامل ⇒ `returns` فاضية
   * للأبد و«تعديل» بيظهر على فاتورة عليها مرتجع. نفس المصدر اللي الشاشة بتحسب منه أرصدة الطرف
   * (`deviceAllInvoices`)، ودالة واحدة (`returnsOfInvoiceRows`) للعدد والسطور.
   */
  const deviceReturns = useMemo(
    () => (device ? returnsOfInvoiceRows(deviceAllInvoices.data ?? [], id) : []),
    [device, deviceAllInvoices.data, id],
  );
  const returns = device ? deviceReturns : serverReturns;
  const devicePartyInvoices = partyIdForIndex
    ? (device
        ? (deviceAllInvoices.data ?? []).filter((r) => String(r?.party_id ?? "") === String(partyIdForIndex))
        : (partyIndexQuery.data ?? []))
    : [];
  // **دمج مرة واحدة بخريطة** (٢٧ ديسمبر ٢٠٢٦): `findIndex` لكل عنصر كان O(n²) على قايمة ممكن
  // تبقى آلاف. `mergeById` بتحافظ على «أول ظهور» بالحرف، فالحساب ما بيتغيّرش.
  const partyInvoices = mergeById(
    isLocal && localInvoice ? [localInvoice] : [],
    partyInvoicesRead.data ?? [],
    devicePartyInvoices,
    queuedParty,
  );
  /**
   * **قايمة السندات الكاملة مش لازمة لما الفاتورة ليها طرف** (٢٧ ديسمبر ٢٠٢٦): الصفحة كانت بتحمّل
   * كل سندات الشركة عشان رصيد طرف واحد. سندات الطرف ليها استعلامها (`partyPaymentsQuery`)، والقراءة
   * الكاملة بتفضل للحالة اللي مفيش طرف (فاتورة نقدي) واللي محتاجة كل السندات المربوطة.
   */
  const paymentsRead = useQuery({ ...paymentsQuery(), enabled: !device && !invoice?.party_id });
  const devicePayments = useLocalRows<Payment>("payments", device);
  /**
   * **«لسه ما نزلتش» مش «فاضية»** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد: الإصلاح الجذري). `readAll` بترجّع `[]`
   * للمفتاح الغايب، فالشاشة كانت تحسب «الحساب السابق» بالفواتير لوحدها على جهاز السندات ما نزلتش
   * عليه خالص (16720: 18,154.74 بدل 780.02). `useLocalRowsExact` بترجّع `undefined` للمفتاح الغايب.
   */
  const devicePaymentsExact = useLocalRowsExact<Payment>("payments", device);
  // This party's own receipts: the paper's «حساب سابق» needs his vouchers, not every voucher in the
  // company, and this query keeps its rows on the device for the party it belongs to.
  const partyPaymentsRead = useQuery({
    ...partyPaymentsQuery(invoice?.party_id ?? ""),
    enabled: !!invoice?.party_id && !device,
  });
  const customersRead = useQuery({ ...partiesQuery("customers"), enabled: !device });
  const suppliersRead = useQuery({ ...partiesQuery("suppliers"), enabled: !device });
  const deviceParties = useLocalRows<Party>("parties", device);
  const customers = device ? (deviceParties.data ?? []).filter((p) => (p as { party_type?: string }).party_type !== "supplier") : (customersRead.data ?? []);
  const suppliers = device ? (deviceParties.data ?? []).filter((p) => (p as { party_type?: string }).party_type === "supplier") : (suppliersRead.data ?? []);
  /**
   * **السند المربوط بالفاتورة جزء من صفحتها** (٢٤ ديسمبر ٢٠٢٦، ٣٣٧).
   *
   * الصفحة كانت بتقرا قايمة السندات العامة بس. سند التحصيل اللي بيكتبه الجهاز (تحصيل أوفلاين، أو
   * سند الصرف اللي بيتكتب جوه مرتجع كاش) مش في القايمة دي، فالصفحة تقول «مدفوع ١٠ · باقي ٢٠»
   * وكشف الحساب يقول صفر — والورق يطلع بالرقم الغلط. الحساب هنا بقى نفس مصدر الكشف: سندات
   * الطرف + اللي على الجهاز + سندات الطابور + السندات المحلية، بمعرّف واحد لكل سند.
   */
  const pendingPayments = usePendingPayments();
  const localPayments = useLocalPendingPayments();
  const payments = useMemo(
    () =>
      // **سندات الفاتورة بس** (٣٠ ديسمبر ٢٠٢٦): الطابور والسندات المحلية مش مفلترين بالطرف، فسند طرف
      // تاني كان بيدخل «المدفوع» و«الباقي» على فاتورة مش بتاعته (فاتورة شراء طلعت مدفوعة ١٠٠ بسند
      // مربوط بفاتورة آجل لعميل تاني).
      paymentsOfInvoiceParty(invoice, [
        ...applyQueuedPaymentWrites(
          device ? (devicePayments.data ?? []) : (invoice?.party_id ? (partyPaymentsRead.data ?? []) : (paymentsRead.data ?? [])),
          writes,
        ),
        ...pendingPayments,
        ...localPayments,
      ]).filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i),
    // ٣١ ديسمبر ٢٠٢٦: `invoice` كامل في القايمة، لأن الجسم بيمرّره لـ`paymentsOfInvoiceParty` —
    // و`invoice?.party_id` لوحدها كانت بتخلي الميمو ما يتحدّثش لو باقي حقول الفاتورة اتغيّرت.
    [paymentsRead.data, partyPaymentsRead.data, invoice, devicePayments.data, device, writes, pendingPayments, localPayments],
  );
  /**
   * اللي السندات المربوطة بالفاتورة حصّلته. نفس دالة قايمة الفواتير (`linkedPaidToInvoice`) عشان
   * «الباقي» في القايمة والفاتورة والكشف يبقوا رقم واحد.
   */
  const linkedToInvoice = useMemo(
    () =>
      invoice && invoice.id
        ? linkedPaidToInvoice(invoice.id, payments, invoice.invoice_type === "purchase" || invoice.invoice_type === "purchase_return" ? "supplier" : "customer")
        : 0,
    [invoice, payments],
  );
  const paidTotal = round2((Number(invoice?.paid_amount) || 0) + linkedToInvoice);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * **قياس زمن الفتح** (٢٣ ديسمبر ٢٠٢٦، عيوب الأداء): «الفاتورة بعد الحفظ بتاخد وقت عشان تتفتح».
   * الرقم بيتقاس من أول رندر لحد ما الفاتورة تبقى على الشاشة، وبيتكتب في سجل القياس اللي في
   * الإعدادات — عشان «قبل وبعد» يبقوا أرقام من الجهاز مش تقدير.
   */
  /**
   * **الشريط السفلي الثابت ما يغطّيش صف الأزرار** (٢٥ ديسمبر ٢٠٢٦، القياس: الدوسة على «عمل مرتجع»
   * راحت على «تعديل»، وأداة القياس قالت «مغطّى بزرار تاني»). الشريط `fixed bottom-0` وارتفاعه
   * ~٨٠ بكسل، وصف «دفع / عمل مرتجع / نسخ» هو آخر حاجة في الصفحة — فكان بيقعد تحته والضغط عليه
   * بيروح للشريط. المساحة بتتقاس من الشريط نفسه (بيكبر مع الأزرار وسطر التحذير) مش رقم ثابت.
   */
  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null);
  const [barHeight, setBarHeight] = useState(96);
  useEffect(() => {
    /**
     * **القياس بيبدأ لما الشريط يبقى موجود فعلًا** (٢٦ ديسمبر ٢٠٢٦، القياس على vc370: الارتفاع
     * فضل ٩٦ وهو الحقيقي ١٣٨ — الإفكت كان بيقرا `barRef.current` مرة واحدة قبل ما الفاتورة ترسم،
     * فما كانش فيه عنصر ولا `ResizeObserver`، والمساحة المحجوزة تحته فضلت أقل من الشريط بـ٤٢ بكسل
     * — وده اللي كان بيحطّ صف «دفع» تحت الشريط). الـref بقى حالة، فأول ما الشريط يتركّب القياس
     * يشتغل ويتابع أي تغيير في ارتفاعه.
     */
    if (!barEl) return;
    const measure = () => setBarHeight(barEl.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(barEl);
    return () => ro.disconnect();
  }, [barEl]);
  /**
   * **التوست ما يغطّيش صف «دفع»** (٢٦ ديسمبر ٢٠٢٦، القياس على vc370: مركز «دفع» عند ٧٥٥، والتوست
   * من ٧٤٥ لـ٨٤٣ — `elementFromPoint` رجّع التوست، يعني الدوسة عليه بتضيع). التوست ثابت على ٨٤
   * بكسل من تحت، والصف ده أعلى من الشريط. بنرفع التوست لقمة آخر صف أزرار مقاس من الشاشة نفسها،
   * فالشريط والصف الاتنين يبقوا تحت التوست مش تحته.
   */
  const payRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const lift = () => {
      // أسوأ حالة هي آخر الصفحة: صف الأزرار بيقف فوق الشريط بالظبط. التوست لازم يبقى فوق
      // الاتنين، فالمسافة = ارتفاع الشريط + ارتفاع الصف + هامش.
      const rowH = payRowRef.current?.getBoundingClientRect().height ?? 0;
      const px = Math.max(84, Math.round(barHeight + rowH + 24));
      document.documentElement.style.setProperty("--toast-lift", `${px}px`);
      document.documentElement.setAttribute("data-toast-lift", "");
    };
    lift();
    window.addEventListener("resize", lift);
    return () => {
      window.removeEventListener("resize", lift);
      document.documentElement.removeAttribute("data-toast-lift");
      document.documentElement.style.removeProperty("--toast-lift");
    };
  }, [barHeight]);
  const openedAt = useRef<number>(typeof performance !== "undefined" ? performance.now() : Date.now());
  const notedOpen = useRef(false);
  const [printing, setPrinting] = useState(false);
  /**
   * A number the server refused was replaced by another one after this invoice had already gone onto
   * paper. He is the only one who can see that the sheet in the customer's hand is out of date, so
   * the invoice says it here, with the old and the new number, until it is printed again.
   */
  const [numberNotice, setNumberNotice] = useState<NumberChange | null>(null);
  useEffect(() => {
    const uid = storedUserId();
    setNumberNotice(uid ? staleNumberNotice(uid, invoice?.number) : null);
  }, [invoice?.number, localInvoice?.number]);

  // These two read the offline stores, and they must run on every render of this screen: the loading
  // and "not found" branches below return early, so calling them after those returns gave the screen
  // one set of hooks on its first paint and a different set once the invoice arrived — React's
  // "rendered more hooks than during the previous render" (#310), which is why the error page's
  // «إعادة المحاولة» then opened the same invoice perfectly.
  const partyInvoicesMissing = useNotLoaded("invoices");

  /**
   * **الصلاحية بتخفي الجزء، مش بس تقفل الشاشة** (١٩ ديسمبر ٢٠٢٦).
   *
   * «أرصدة العملاء» مقفولة والشاشة مرفوضة صح — بس كارت «حساب العميل» جوه تفاصيل الفاتورة كان لسه
   * بيعرض الافتتاحي والرصيد بعد الفاتورة من نسخة الجهاز، و«تعديل وحذف الفواتير» مقفولة وزرّي
   * التعديل والحذف لسه ظاهرين. **زر ظاهر ومش شغال أسوأ من زر مش موجود**: بيوهم المندوب إنه يقدر.
   *
   * `null` (لسه مش معروف) بيتعامل كمسموح — نفس قاعدة `useAllowed` في باقي الشاشات، وحماية
   * السيرفر مكانها لوحدها.
   */
  const canEditDelete = useAllowed("invoice_edit_delete") === true;
  const canSeeBalances = useAllowed("party_balances") === true;

  // Opens at the top, exactly like tapping an invoice from the invoices list: the header card with
  // the number, date and customer is the first thing he sees, even when the screen he came from was
  // scrolled down (a converted order, a long list).
  useEffect(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [id]);

  // Painted from the phone: ask the server for its copy in the background, so a change made
  // somewhere else shows up without the person ever waiting for it.
  useEffect(() => {
    if (!invoice || !takeServedFromDevice(id)) return;
    const timer = setTimeout(() => {
      void liveInvoice(id)
        .then((fresh) => { if (fresh) qc.setQueryData(["invoice", id], fresh); })
        .catch(() => undefined);
    }, 800);
    return () => clearTimeout(timer);
  }, [id, invoice, qc]);

  /**
   * **مرتجعات السيرفر + مرتجعات الطابور** — فوق كل `return` شرطي (١٩ ديسمبر ٢٠٢٦).
   *
   * كان مكانه بعد `if (!invoice) return …`، فلما الفاتورة المحفوظة توصل من الجهاز بعد أول رندر
   * (والـquery لسه pending) الشاشة تعدّي الـreturns وتوصل لـ`useMemo` ده ⇒ React ترمي
   * **«Rendered more hooks than during the previous render»** والشاشة تقع قبل ما تعرض الفاتورة.
   * ترتيب الـhooks لازم يبقى واحد في كل الرندرات، فالـhook بيتحسب دايمًا — والشاشة اللي بتقع أسوأ
   * من رقم مش ظاهر.
   *
   * المرتجع اللي لسه على الجهاز ما كانش بيتحسب، فالحذف بيعدي → الفاتورة تتمسح والمرتجع يفضل
   * والمخزون يزيد من غير مستند.
   */
  useEffect(() => {
    if (notedOpen.current || !invoice) return;
    notedOpen.current = true;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    noteScreenCost("invoice", `فتح الفاتورة ${Math.round(now - openedAt.current)}ms${isLocal ? " · جهاز" : ""}`);
  }, [invoice, isLocal]);

  const queuedReturns = useMemo(
    () =>
      queuedInvoices.filter(
        (i) => i.ref_invoice_id === id && (i.invoice_type === "sale_return" || i.invoice_type === "purchase_return"),
      ),
    [queuedInvoices, id],
  );
  /**
   * **الرابط المباشر بيعيد المحاولة لوحده** (٢٥ ديسمبر ٢٠٢٦، المراجع: `/invoice/<id>` بيقول «الفاتورة
   * مش موجودة على الجهاز» وبعد الضغط على «جرّب تقراها تاني» بتظهر). السبب إن قراءة الجهاز بتخلص
   * بـ«مفيش» قبل ما الصف يوصل، والشاشة بتاخد «مفيش» على إنها الحقيقة. الشاشة بقت تعيد القراءة
   * لوحدها ٣ مرات بقفلة قصيرة، وتقول «لسه بتتقرا» بدل «مش موجودة» لحد ما تجرب كفاية.
   */
  /**
   * **مهلة أخيرة: «مش موجودة» بدل «لسه بتتقرا» للأبد** (٢٥ ديسمبر ٢٠٢٦، المراجع: فاتورة محذوفة أو
   * id مش موجود كان بيفضل على «الفاتورة لسه بتتقرا» بلا نهاية). بعد ٣ ثواني من غير فاتورة، الشاشة
   * بتبطّل تقول «بتتقرا» وتقول الحقيقة مع طريق رجوع.
   */
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (invoice) {
      setGaveUp(false);
      return;
    }
    const timer = setTimeout(() => setGaveUp(true), 3000);
    return () => clearTimeout(timer);
  }, [invoice, id]);
  const [autoTries, setAutoTries] = useState(0);
  useEffect(() => {
    if (invoice || invoiceRead.isPending || invoiceRead.error) return;
    if (autoTries >= 3) return;
    const timer = setTimeout(() => {
      setAutoTries((n) => n + 1);
      void invoiceRead.refetch();
    }, 200 * (autoTries + 1));
    return () => clearTimeout(timer);
  }, [invoice, invoiceRead, autoTries]);

  /**
   * **حتى في الوضع المحلي: مفيش «لسه بتتقرا» بلا سقف** (٢٨ ديسمبر ٢٠٢٦، مينا: «فاتورة مش فاتحه» واقفة
   * على السطر ده بلا زرار). الشرط كان `!isLocal`، ففي الوضع المحلي الشاشة كانت بتسقط لفرع تاني مالهوش
   * زرار. دلوقتي الفرع ده بيمسك الحالتين، وفيه زرار «جرّب تقراها تاني» من أول ثانية.
   */
  /**
   * **مفيش حالة وسطية على شاشة الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مينا: «مش عاوز الرسالة دي» — سكرين شوت
   * سطر الانتظار القديم وزرار إعادة القراءة تحته).
   *
   * دي شاشة فاتورة، مش صفحة تحميل. رأس الصفحة بيتعرض فورًا، والفاتورة بترسم أول ما توصل (والكاش
   * بيعرضها في نفس اللحظة أصلًا لو الفاتورة اتفتحت قبل كده أو اتسجلت للتوّ). مفيش سطر انتظار، ومفيش
   * زرار إعادة محاولة — القراءة بتكمّل لوحدها، والترميم بيشتغل في الخلفية.
   */
  if (!invoice && invoiceRead.isPending && !readTimedOut && !gaveUp) {
    return (
      <div>
        <PageHeader back backTo="/invoices" title={t("فاتورة")} />
      </div>
    );
  }
  if (!invoice) {
    const e = invoiceRead.error;
    if (e instanceof InvoiceOfflineError) {
      return <InvoiceOfflineNotice error={e} onRetry={() => void invoiceRead.refetch()} />;
    }
    if (e) return <RouteError error={e as Error} reset={() => void invoiceRead.refetch()} withNav={false} />;
    if (autoTries < 3 && !gaveUp) {
      // نفس القاعدة: مفيش سطر انتظار ولا زرار. رأس الصفحة بس، والقراءة بتكمّل في الخلفية.
      return (
        <div>
          <PageHeader back backTo="/invoices" title={t("فاتورة")} />
        </div>
      );
    }
    return (
      <div>
        <PageHeader back backTo="/invoices" title={t("فاتورة")} />
        <EmptyState>{t("الفاتورة مش موجودة على الجهاز")}</EmptyState>
        <div className="space-y-2 text-center">
          {/* مفيش زرار «جرّب تقراها تاني» (٢٩ ديسمبر ٢٠٢٦): القراءة بتكمّل لوحدها، والطريق الوحيد
              اللي على الشاشة هو الرجوع لقايمة الفواتير. */}
          <div><Link to="/invoices" className="text-primary">{t("كل الفواتير")}</Link></div>
        </div>
      </div>
    );
  }
  // سطور المستند نفسه الأول؛ ولو القايمة جابت رؤوس بس، اللي اتقرا بمفتاح الفاتورة.
  const items = (invoice.invoice_items?.length ? invoice.invoice_items : (linesByKey ?? [])) as InvoiceItem[];
  const costById = new Map(products.map((p) => [p.id, shownPurchaseCost(p, invoiceCosts.data).value]));
  const saleSide = invoice.invoice_type === "cash_sale" || invoice.invoice_type === "credit_sale";
  // The list kept on the device carries invoice headers only, so an invoice never opened on this
  // phone has no lines offline. Printing or sharing it then would send a blank invoice.
  const linesMissing = items.length === 0 && Number(invoice.total) > 0;
  /**
   * **«لسه بتتقرا» ممنوعة في الوضع المحلي** (٢٤ ديسمبر ٢٠٢٦): البرنامج محلي، فمفيش حاجة بتيجي —
   * السطر كان بيفضل على الشاشة للأبد على ٩٠٠٠ فاتورة مستوردة بنودها مش على الجهاز. الشاشة تقول
   * الحقيقة: البنود مش هنا، ومحتاجة نت مرة واحدة.
   */
  const linesStillReading = readTimedOut && linesMissing && !isLocalOnly();
  /**
   * **الطباعة والمشاركة بيتقفلوا على فاتورة ناقصة البنود — من غير رسالة** (٢٩ ديسمبر ٢٠٢٦، مينا:
   * «صفر حالات انتظار»). التوست اللي كان بيقول «بنود الفاتورة لسه مش متاحة… جرّب تفتحها تاني» اتشال:
   * مفيش زرار «جرّب» ومفيش نص انتظار. الحارس نفسه فضل — ورقة فاضية بتمشي للعميل أسوأ من زرار ما
   * بيعملش حاجة، والبنود بتوصل في الخلفية.
   */
  const needLines = () => linesMissing;
  const refund = refundLineOf(invoice as unknown as Parameters<typeof refundLineOf>[0]);
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const party = (purchaseSide ? suppliers : customers).find((p) => p.id === invoice.party_id);

  // The party's invoices answered from the copy on the device, not from the server. That copy can be
  // days old, so the balance line stays off: a wrong «الرصيد السابق» on a customer's invoice, or in
  // the message he sends him, is money. A dash is not.

  // His invoices count as known when either copy answers — his own, or the company list on the
  // device. Requiring his own was the whole defect: offline that one is empty for every party whose
  // statement he never opened, and the screen said «غير متاح» about a customer it had every row for.
  /**
   * **الشرط بيتحسب من وجود البيانات فعلًا** (٢٥ ديسمبر ٢٠٢٦، مراجع vc312): فاتورة لعميل عنده فاتورة
   * واحدة **على نفس الجهاز**، والشاشة بتقول «الرصيد مش ظاهر لأن فواتير العميل ده لسه مش على
   * الموبايل» — وكارت العميل والتقارير بيقولوا ٥٠ في نفس اللحظة.
   *
   * العدّاد كان `devicePartyInvoices.length` بس (قايمة الشركة المفلترة)، والقايمة المدمجة
   * (`partyInvoices`: نسخة الجهاز + الطابور + المحلية + قراءة الطرف) ممكن يكون فيها الصف والعدّاد
   * ده لسه صفر. الحكم على المدمجة — هي اللي الشاشة بتحسب منها.
   */
  const invoicesKnown = partyRowsKnown(
    partyInvoicesRead.data?.length,
    partyInvoicesMissing,
    partyInvoices.length,
  );
  // Only the side this invoice belongs to. A sale needs the customer list, a purchase needs the
  // supplier list — asking for both is what killed a customer's account block while the supplier
  // list was still downloading (Mena, 14 December 2026, invoice 10688).
  const sideList = purchaseSide ? "suppliers" : "customers";
  /**
   * **الوضع المحلي: العلامة مرفوعة للأبد، فما تمنعش الرقم** (٢٧ ديسمبر ٢٠٢٦، مراجع على 4402e05):
   * صفحة فاتورة 00009 قالت «الرصيد مش ظاهر لأن فواتير العميل ده لسه مش على الموبايل» والعميل عنده
   * فاتورة وسند على الجهاز والكشف بيحسب ٣٠٠ صح. السبب: `isNotLoaded` الخام — وهي بتتنضّف بس من
   * مسارات التنزيل من السيرفر، وفي الوضع المحلي مفيش تنزيل فتفضل مرفوعة. نفس القاعدة اللي
   * `useNotLoaded` بتطبّقها في باقي الشاشات: بره الوضع المحلي بس.
   */
  const sideListReady =
    (device || (purchaseSide ? suppliersRead.data : customersRead.data) !== undefined) &&
    (device || !isNotLoaded(sideList));
  // A list with no copy on the device answers empty and marked not-loaded: reading that as zero
  // would print a balance that ignores money already paid.
  /**
   * **قايمة سندات لسه ما وصلتش مش «مفيش سندات»** (٢٧ ديسمبر ٢٠٢٦): `devicePayments.data ?? []` على
   * كويري لسه ما خلصش بيدي قايمة فاضية، والحساب بيتحسب كأن الطرف ما دفعش حاجة — رصيد المورد طلع
   * ٢٦٦ ألف بدل صفر. القاعدة: القايمة لسه ما وصلتش ⇒ الرقم «بيتحمّل»، مش رقم غلط.
   */
  const paymentsReady = device
    ? devicePaymentsExact.data !== undefined
    : paymentsRead.data !== undefined && !isNotLoaded("payments");
  const balanceGap = balanceGapFor({
    partyId: invoice.party_id,
    sideListReady,
    paymentsReady,
    invoicesKnown,
  });
  // **مفيش رقم قبل ما القراية تخلص**: صفر أو رقم قديم في اللحظة دي أسوأ من «بيتحمّل».
  const balanceReady = !balanceGap && !indexLoading;
  // The opening balance comes from the customers/suppliers list, and any of these lists can be the
  // copy saved on the phone rather than a live read. The balance is still worked out — it is the
  // number he has — but it carries the day the oldest of them was saved, on the screen and on the
  // paper, so an old number is never read as a fresh one.
  const balAsOf = copyAsOf(["invoices", "payments", "customers", "suppliers"]);
  /**
   * **الأرقام المخزّنة على الفاتورة أولًا** (٢٨ ديسمبر ٢٠٢٦): الفاتورة بتحفظ حسابها وقت الحفظ،
   * والشاشة بتقرا المخزّن — نفس الرقم اللي على الورق اللي خرج للعميل، ومش بيتغيّر لما قايمة على
   * الجهاز تبقى ناقصة. الفاتورة القديمة مالهاش بلوك، فبتكمل بالحساب الحقيقي زي ما هي.
   */
  const storedBal = storedBalanceOf(invoice);
  /**
   * **الشاشة والورقة على نفس القاعدة** (٣٠ ديسمبر ٢٠٢٦، قرار مينا «١»): البلوك المخزّن ما بيتقدّمش
   * على الحساب الحيّ في السطور اللي بتتعرض — «المدفوع» و«الباقي من الفاتورة» من نفس اللحظة. البلوك
   * بيفضل شبكة أمان لما الحساب الحيّ مش جاهز (قوايم ناقصة)، وساعتها السطور كلها منه فيبقى متسق مع نفسه.
   */
  const liveBal = balanceReady
    ? {
        // صف الطرف مش موجود ≠ افتتاحي صفر: الافتتاحي فلوس، وما بيتفترضش صفر.
        /**
         * **الافتتاحي من نفس المصدر اللي الورق بياخد منه** (٢٨ ديسمبر ٢٠٢٦).
         *
         * الشاشة كانت بتاخد صف الطرف الخام، والورق (`paperAccountFor` ← `openingForPaper`) بياخد
         * الافتتاحي اللي لسه في مخزنه على الجهاز. عميل لسه ما اتبعتش افتتاحيه ٥٠٠: الشاشة والورق
         * بيطبعوا رقمين بيختلفوا بـ٥٠٠ لنفس الفاتورة.
         */
        ...invoiceBalance(
          invoice,
          party
            ? openingForPaper(party.opening_balance, readPendingOpenings(storedUserId() ?? "").get(party.id))
            : 0,
          partyInvoices,
          payments,
          purchaseSide ? "supplier" : "customer",
        ),
        ...(balAsOf ? { asOf: balAsOf } : {}),
      }    : undefined;
  const bal = liveBal ?? storedBal;
  /** «المدفوع» بنفس قاعدة الورق: الإجمالي − الباقي المعروض + الزيادة (مش `paid_amount` لوحده). */
  const paidForBlock = paidShownFor({
    isReturn: invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return",
    total: Number(invoice.total) || 0,
    effect: bal ? Number(bal.effect) : null,
    storedPaid: storedBal ? (storedBal.paid ?? null) : null,
    fallbackPaid: paidTotal,
  });
  /**
   * **«الباقي» و«الرصيد بعد الفاتورة» من نفس دالة الورق** (٣٠ ديسمبر ٢٠٢٦، مقاس على ١٫٩٫٤٦٧):
   * الورق بقى بيحسب من الأثر (`remainingShownFor` / `balanceAfterFor`) والشاشة فضلت على
   * `bal.remaining` (المقصوص على صفر بعد توزيع السندات) و`bal.current` (رصيد النهاردة). فاتورة
   * ق-٠٦٣٠٧: الورق «باقي ٥٣٠ · رصيد ١٬٨٤٠»، والشاشة «باقي ٠ · رصيد ‎−٣٩٬٨١٠». رقمين لنفس المستند
   * على نفس الجهاز = أسوأ من غلطة واحدة. دلوقتي الاتنين بيقروا من نفس الدالة.
   */
  const isReturnDoc = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  const effectShown = bal ? Number(bal.effect) || 0 : null;
  /**
   * **المرتجع: «الباقي» على الشاشة = رصيد الحساب بعده، زي الورق بالحرف** (٣٠ ديسمبر ٢٠٢٦).
   *
   * الورق بقى بيطبع «السابق + أثر المرتجع» (عيب ٢١)، والشاشة فضلت على `remainingShownFor` اللي
   * بترجّع صفر لكل مرتجع — فمرتجع على حساب فيه ٥٥ كان يقول على الشاشة «باقي ٠» وعلى الورقة «باقي ٥٥».
   * القايمة بتفضل تعرض المرتجع بلا باقي (المرتجع مش دين)، بس الشاشة والورقة ما يختلفوش.
   */
  const remainingForBlock = isReturnDoc
    ? Math.max(round2((Number(bal ? bal.previous : storedBal ? storedBal.previous : 0) || 0) + Number(effectShown || 0)), 0)
    : remainingShownFor({
        isReturn: isReturnDoc,
        effect: effectShown,
    // **الباقي بتاع الحساب هو المرجع** (حكم مينا، ٣٠ ديسمبر ٢٠٢٦): الشاشة بتاخد نفس `remaining` اللي
    // القايمة والكشف بياخدوها.
    remaining: bal ? Math.max(Number(bal.remaining) || 0, 0) : null,
    storedRemaining: storedBal ? storedBal.remaining : null,
    total: Number(invoice.total) || 0,
    paid: paidForBlock,
  });
  // آخر سطر = **رصيد الحساب النهاردة** (آخر سطر في الكشف)، مش «الرصيد بعد الفاتورة».
  const currentForBlock = bal?.closing !== undefined && bal?.closing !== null ? Number(bal.closing) : (storedBal ? storedBal.current : bal?.current);
  // الجزء اللي غطّته سندات على الحساب — ليه سطره باسمه، فمافيش رقمين اسمهم «باقي».
  const coveredOnScreen = coveredFromAccountFor({
    isReturn: isReturnDoc,
    effect: effectShown,
    remaining: bal ? Math.max(Number(bal.remaining) || 0, 0) : null,
  });
  /** الزيادة المدفوعة على الفاتورة نفسها (مش على الحساب): الأثر السالب = دفع أكتر من الإجمالي. */
  const overpaidForInvoice = overpaidShownFor({ isReturn: isReturnDoc, effect: effectShown });


  const hasReturns = returns.length > 0 || queuedReturns.length > 0;
  /**
   * **سندات الصرف بتاعة المرتجعات الكاش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): بتفضل في التحصيلات بعد حذف
   * المرتجع («مفيش خروج فلوس يتمسح بصمت»)، فبنقولها في الحوار بالرقم والتاريخ، وبنعلّمها إن مستندها
   * اتمسح. البحث بملاحظة السند — لأن السند مش مربوط بالفاتورة أصلًا (`invoice_id` فاضي).
   */
  const refundVouchers = useMemo<RefundVoucher[]>(() => {
    const out: RefundVoucher[] = [];
    for (const doc of [invoice, ...returns]) {
      const v = refundVoucherOf(doc, payments);
      if (v) out.push(v);
    }
    return out;
  }, [invoice, returns, payments]);
  const canReturn = invoice.invoice_type === "cash_sale" || invoice.invoice_type === "credit_sale" || invoice.invoice_type === "purchase";
  const kindOf = (ty: Invoice["invoice_type"]) => (ty === "cash_sale" || ty === "credit_sale" ? "sale" : ty);

  /**
   * تعليم سند الصرف إن مستنده اتمسح — بعد الحذف بس، ولو فشل ما بيمنعش الحذف (السند نفسه سليم).
   */
  const markOrphanVouchers = async (list: RefundVoucher[]) => {
    for (const v of list) {
      const row = payments.find((x) => x.id === v.id);
      if (!row) continue;
      try {
        await writeOrQueue({ op: "payment_update", args: { id: row.id, patch: { notes: orphanNote(row.notes) } } });
      } catch {
        // السند بيفضل زي ما هو؛ العلامة تحسين عرض، مش شرط لحذف المستند.
      }
    }
  };

  const doDelete = async () => {
    /**
     * **الفاتورة اللي عليها مرتجع بتتمسح مع مرتجعها** (٢٠ ديسمبر ٢٠٢٦، مينا: «حذف مستند ليه مرتجع
     * ما يتمنعش — يسأل ويوضح، وبعد التأكيد يمسح المرتجع معاه»). قبل كده كان بيتمنع تمامًا.
     */
    // An edit of this invoice still waiting to be sent is moot now: the delete is what he asked for,
    // and an edit that went out after the delete would be a change to a row that is gone.
    const uid = storedUserId();
    if (uid) dropQueuedEdit(uid, invoice.id);
    setBusy(true);
    try {
      /**
       * المرتجع بيمشي الأول: كل مرتجع محفوظ بيتحذف بنفس مسار حذف الفاتورة (مع إرجاع حركته
       * للمخزون)، والمرتجع اللي لسه على الجهاز بيتشال من الطابور. لو واحد منهم فشل، الفاتورة
       * ما بتتمسحش — عشان ما نسيبهاش مرتجع بيشاور على فاتورة مش موجودة.
       */
      // كل المرتجعات في نداء واحد بدل قراءة/كتابة الطابور لكل مرتجع.
      if (returns.length > 0) {
        await writeOrQueueAll(returns.map((ret) => ({ op: "invoice_delete" as const, args: { id: ret.id } })));
        for (const ret of returns) forgetInvoice(qc, ret.id);
      }
      for (const ret of queuedReturns) {
        await discardPending(ret.localId ?? ret.id);
      }
      /**
       * **فاتورة على الجهاز: الحذف بيشيلها من الجهاز** (٢٠ ديسمبر ٢٠٢٦، مينا: مرتجع شراء ١٠٧٦٥
       * زرار «حذف» ظاهر ومش بيعمل حاجة). في الشركة ذات المستخدم الواحد كل فاتورة بتتعمل بعد التحول
       * للمحلي بتفضل في الطابور بعلامة `local`، فـ`isLocal` كانت بتبقى صح عليها للأبد — والزرار كان
       * `disabled` عليها، وما كانش فيه أي مسار بيمسحها من الجهاز أصلًا. الحذف هنا: الطابور + الميرور
       * + الكاش، ونفس اللي بيحصل للفاتورة اللي على السيرفر في الوضع المحلي.
       */
      if (isLocal) {
        /**
         * **البضاعة بترجع للمخزون كمان** (٢٢ ديسمبر ٢٠٢٦): الحذف المحلي كان بيشيل الفاتورة من الطابور
         * والميرور بس، من غير `reverseStockMovements` — فحذف فاتورة محلية كان بيسيب نقص في مخزون
         * الجهاز للأبد. نفس اللي المسار التاني بيعمله.
         */
        const localStock = reverseStockMovements(invoiceStockMovements(invoice, items));
        if (localStock.length > 0) {
          // نفس مسار الحذف اللي على السيرفر: الحركة العكسية بتتكتب في السجل المحلي، والقوايم
          // والشاشات بتقراها من هناك — فالكمية ترجع من غير ما نلمس صف الصنف بإيدينا.
          await writeOrQueue({ op: "invoice_delete", args: { id: invoice.id, stock: localStock } });
        }
        if (localInvoice) await discardPending(localInvoice.localId ?? invoice.id);
        forgetInvoice(qc, invoice.id);
        const deviceUid = storedUserId();
        if (deviceUid) void forgetInvoiceInMirror(deviceUid, invoice.id).catch(() => undefined);
        refreshAfterInvoiceChange(qc);
        await markOrphanVouchers(refundVouchers);
        toast.success(t("اتحذفت من الجهاز"));
        navigate({ to: "/invoices", replace: true });
        return;
      }
      // The shelf goes back up on the device now, and the reversal travels with the delete so it is
      // still right after a restart, when the invoice row itself is no longer on the phone.
      const stock = reverseStockMovements(invoiceStockMovements(invoice, items));
      const outcome = await writeOrQueue({
        op: "invoice_delete",
        args: { id: invoice.id, ...(stock.length ? { stock } : {}) },
      });
      // The row is gone on the server: take it out of the lists already on the phone and refresh
      // the totals in the background. This used to wait for a full refetch of every invoice and
      // payment, which is what made deleting an invoice feel like a download.
      // ممنوع إلغاء قراءة شغالة أثناء التنزيل: حفظ فاتورة كان بيلغي تنزيل «كل الفواتير» ويرجّع
      // CancelledError في نص الخطوات (مينا، 15 ديسمبر 2026).
      if (!downloadModeOn()) {
        await Promise.all(["invoices", "invoices_page", "invoices_recent"].map((k) => qc.cancelQueries({ queryKey: [k] })));
      }
      /**
       * **حذف فاتورة: السلسلة والرصيد المخزّن بيتظبطوا بالفرق** (٢٨ ديسمبر ٢٠٢٦).
       *
       * كل فاتورة بعدها لنفس الطرف «حسابها السابق» بيرجع بأثرها (بالسالب)، ورصيد الطرف المخزّن
       * كمان — زي ما الورق بيقول. الفواتير القديمة اللي مالهاش بلوك ما بتتلمسش، ولو الكتابة فشلت
       * بنقولها صريح بدل ما نسيب رقم غلط.
       */
      if (invoice.party_id) {
        const chainUid = storedUserId();
        if (chainUid) {
          const delta = -effectOf(invoice);
          try {
            const rows = (qc.getQueryData<Invoice[]>(partyInvoicesQuery(invoice.party_id).queryKey) ?? []).filter(
              (r) => r.id !== invoice.id,
            );
            const updated = chainAdjusted(rows, {
              partyId: invoice.party_id,
              anchor: { id: invoice.id, created_at: invoice.created_at, number: invoice.number ?? null },
              delta,
            });
            await writeChainAtomically(
              updated.map((row) => ({ before: rows.find((r) => r.id === row.id) as Invoice, after: row })),
              (row) => rememberLocalInvoice(chainUid, row),
            );
            adjustStoredBalance(chainUid, invoice.party_id, delta);
          } catch {
            toast.error(t("اتحذفت — الحساب السابق لفاتورة بعدها مش اتظبط"));
          }
        }
      }
      forgetInvoice(qc, invoice.id);
      void supabase.auth.getSession().then(({ data }) => (data.session ? forgetInvoiceInMirror(data.session.user.id, invoice.id) : undefined)).catch(() => undefined);
      refreshAfterInvoiceChange(qc);
      await markOrphanVouchers(refundVouchers);
      toast.success(
        outcome === "queued"
          ? isLocalOnly()
            ? t("اتحذفت من الموبايل")
            : t("اتحذفت من الموبايل — هتتشال من السيرفر لوحدها")
          : t("تم حذف الفاتورة وإرجاع الكميات للمخزون"),
      );
      navigate({ to: "/invoices", replace: true });
    } catch (e) {
      const msg = (e as Error)?.message ?? "";
      if (msg.includes("has returns")) {
        toast.error(t("مش ممكن تمسح فاتورة ليها مرتجعات — امسح المرتجعات الأول"));
      } else if (isNetworkFailure(e)) {
        toast.error(t(NEEDS_CONNECTION));
      } else {
        // The friendly line stays, and the server's own sentence goes under it: «تعذر حذف الفاتورة»
        // alone sent him, and us, round a full round trip guessing at the reason.
        toast.error(t("تعذر حذف الفاتورة — جرّب تاني"), msg ? { description: msg.slice(0, 200), duration: 12_000 } : undefined);
      }
    } finally {
      setBusy(false);
    }
  };
  /** What the delete confirmation spells out: stock back, balance adjusted, separate payments stay. */
  // **الكلام اللي بيقوله لازم يطابق اللي بيحصل.** كان بيوعد إن الرصيد هيرجع «كأن الفاتورة لم
  // تحدث» وفي نفس السطر يقول إن السندات مش بتتحذف — والاتنين مش صح مع بعض: سند القبض/الصرف
  // المسجل على الفاتورة **بيفضل**، فالرصيد ما بيرجعش زي الأول (وده الصح محاسبياً — الفلوس اتحركت
  // فعلًا). الرسالة بقت بتقول اللي بيحصل بالظبط (١٩ ديسمبر ٢٠٢٦).
  // الكلام بيتقال بالأرقام: قيمة المرتجع اللي بيتشال، وفلوس السند المسجّل على الفاتورة.
  const impact = deleteImpact({
    total: Number(invoice.total) || 0,
    returnsCount: returns.length + queuedReturns.length,
    returnsTotal: returns.reduce((sum, r) => sum + (Number(r.total) || 0), 0),
    paidTotal,
    refundVoucher: refundVoucherSummary(refundVouchers),
    money: (n) => moneyWithCurrency(n, settings),
  });
  const overReturnExcess = Number(invoice.total) ? impact.overReturn ? returns.reduce((sum, r) => sum + (Number(r.total) || 0), 0) - (Number(invoice.total) || 0) : 0 : 0;
  const deleteText = `${t("الفاتورة هتتحذف خالص وكمياتها هترجع للمخزون")}.${impact.returnsLine}${impact.paidLine}${impact.refundLine}${
    impact.overReturn ? ` ${overReturnLine(overReturnExcess, (n) => moneyWithCurrency(n, settings))}` : ""
  } ${t("هل أنت متأكد؟")}`;

  /**
   * The account lines for a PDF, a share or a print. The screen leaves the balance off while any of
   * its sources is a copy from the device or still loading, which is right for the screen, but a
   * paper that quietly lacks «حساب سابق» is a worse answer than waiting a second: so before the
   * paper is made the sources are read from the server, fresh, and the balance is worked out from
   * those. Offline, or when a source cannot be read live, the paper goes out without the lines and
   * says so, never with a number that might be days old.
   */
  const balanceForPaper = async (): Promise<{ bal: InvoiceBalance | undefined; inv: Invoice } | null> => {
    if (bal) return { bal, inv: invoice };
    const side = purchaseSide ? "supplier" : "customer";
    // Nothing is read from the server here: the paper is made from what is on the device, and says
    // when that copy was saved. Only a party with nothing saved at all prints «الرصيد غير متاح».
    // The party's own rows are what «حساب سابق» needs: his invoices and his receipts. The company-wide
    // lists (every customer, every voucher) were required too, and a missing one of those put
    // «الرصيد غير متاح» on the paper while the rows the number is built from were right there.
    const ready = !balanceGap;
    // Two ways of knowing his receipts: the company-wide list the download fills, or his own saved
    // copy. Anything else means the vouchers were not read, and a number without them is wrong.
    /**
     * **في الوضع المحلي الحارس هو وجود المفتاح مش `isNotLoaded`** (٢٧ ديسمبر ٢٠٢٦): `isNotLoaded` بتتعلّم
     * من مسار السيرفر بس، وفي الوضع المحلي مفيش سيرفر — فكانت true والمفتاح مش موجود أصلًا، والورق
     * يحسب «الحساب السابق» بالفواتير لوحده. القاعدة: الورق والشاشة على نفس الحارس.
     */
    const companyPaymentsOnDevice = device
      ? (await readLocalRowsExact<Payment>("payments")) !== undefined
      : !isNotLoaded("payments");
    // `?? []` here printed 18,934.76 as «الحساب السابق» on a customer who had paid 17,934.74: an
    // empty list is not "he has no vouchers", it is "we could not read them".
    const partyPayments = paperPaymentsFor(partyPaymentsRead.data, payments, companyPaymentsOnDevice);
    if (ready && (invoice.party_id || invoice.party_name?.trim())) {
      let inv = invoice;
      // `null` = مش مقروءة (مش «مفيش حركات») — `paperAccountFor` بتفهمها.
      let invs: Invoice[] | null = partyInvoices;
      if (!invoice.party_id) {
        // Saved with a typed name and no id: only an exact, single match on the device is used.
        const nm = invoice.party_name!.trim().toLowerCase();
        const hits = (purchaseSide ? suppliers : customers).filter((x) => x.name.trim().toLowerCase() === nm);
        if (hits.length === 1) {
          inv = { ...invoice, party_id: hits[0]!.id };
          /**
           * **قايمة فاضية ≠ مفيش حركات** (٣٠ ديسمبر ٢٠٢٦): `?? []` هنا كانت تطبع «الحساب السابق» من
           * قايمة مش مقروءة، فيطلع صفر أو رقم ناقص على الورق. نفس قاعدة السندات فوق: مش مقروء =
           * `null` والورق يقول «لسه بيتحسب»، مش رقم غلط. والمصدر: الكاش، وإلا مستندات الجهاز.
           */
          const matchedId = String(hits[0]!.id);
          const cachedParty = qc.getQueryData<Invoice[]>(partyInvoicesQuery(matchedId).queryKey);
          const deviceRows = device ? deviceAllInvoices.data : undefined;
          invs =
            cachedParty ??
            (deviceRows
              ? deviceRows.filter((r) => String((r as { party_id?: string | null })?.party_id ?? "") === matchedId)
              : null);
        }
      }
      if (inv.party_id) {
        const p = (purchaseSide ? suppliers : customers).find((x) => x.id === inv.party_id);
        // **صف الطرف مش موجود ≠ افتتاحي صفر**: الافتتاحي فلوس، وما بيتفترضش صفر. عميل افتتاحي ٢,٣٢٥
        // وصفه مش في النسخة اللي على الموبايل كان الورق يطبع «الحساب السابق» ناقص ٢,٣٢٥ بالظبط
        // (نفس نوع غلطة ١٨,٩٣٤٫٧٦ بدل ١,٠٠٠٫٠٢) — ١٨ ديسمبر ٢٠٢٦.
        const b = p
          ? paperAccountFor({
          invoice: inv,
          partyType: side,
          // الافتتاحي المحلي (لسه ما اتبعتش) الأول، وإلا صف الطرف — عيب ٣٤٧.
          openingBalance: openingForPaper(p.opening_balance, readPendingOpenings(storedUserId() ?? "").get(p.id)),
          invoices: invs,
          // His own receipts when they answered, else the company-wide list on the device, else
          // «الرصيد غير متاح». Never the invoices alone.
          payments: partyPayments,
        })
          : undefined;
        if (b) {
          const asOf = copyAsOf(["invoices", "payments", "customers", "suppliers"]);
          return { bal: asOf ? { ...b, asOf } : b, inv };
        }
      }
    }
    if (!invoice.party_id && invoice.party_name?.trim()) {
      // Saved with a typed name and no customer row: nothing has happened to him, so his account
      // starts at zero rather than printing a hole.
      const b = paperAccountFor({ invoice, partyType: side, openingBalance: 0, invoices: [], payments: [] });
      if (b) return { bal: b, inv: invoice };
    }
    if (invoice.party_id || invoice.party_name?.trim()) {
      // A paper that says «الرصيد غير متاح» where the customer's account belongs is one he may not
      // want to hand over: he decides, instead of finding out after it is printed.
      const go = await askConfirm({
        message: t("الرصيد السابق مش محفوظ على الجهاز — الورقة هتطلع بـ «الرصيد غير متاح» بدل حساب العميل. تطبع كده؟"),
        confirmLabel: t("اطبع"),
        cancelLabel: t("رجوع"),
      });
      if (!go) return null;
    }
    return { bal: undefined, inv: invoice };
  };

  const pdf = async () => {
    if (needLines()) return;
    /**
     * **«بيتجهز» من أول دوسة** (٢٣ ديسمبر ٢٠٢٦، مينا: «المشاركة بتاخد وقت قبل ما تعمل حاجة»).
     * توليد الملف بيقرا الحساب والبنود قبل ما أي حاجة تظهر، فالشاشة كانت ساكتة ثانية أو أكتر.
     * التوست بيظهر فورًا، والزرار بيتقفل، والملف بيتولد في الخلفية.
     */
    const wait = toast.loading(t("بنجهّز ملف الفاتورة…"));
    setBusy(true);
    try {
      const pb = await balanceForPaper();
      if (!pb) return;
      const { result, file } = await sharePdf(invoiceHtml(pb.inv, items, settings, pb.bal, "a4", localCopyNote), t("فاتورة-{v0}.pdf", { v0: invoiceNo(invoice.number) || invoice.id.slice(0, 8) }), "a4");
      if (result === "shared" || result === "downloaded") noteOnPaper();
      if (result === "downloaded") toast.success(t("تم تنزيل ملف الفاتورة"));
      if (result === "needs-tap") {
        toast(t("ملف الفاتورة جاهز"), {
          duration: 30_000,
          action: {
            label: t("مشاركة"),
            onClick: async () => {
              if ((await shareOrDownloadFile(file)) === "downloaded") toast.success(t("تم تنزيل ملف الفاتورة"));
            },
          },
        });
      }
    } catch {
      toast.error(t("تعذر إنشاء ملف الفاتورة — جرّب تاني"));
    } finally {
      toast.dismiss(wait);
      setBusy(false);
    }
  };

  /**
   * **«PDF واتساب» بيبعت الملف نفسه، مش تنزيل** (٢٦ ديسمبر ٢٠٢٦، القياس على vc370: تنزيل ١ ·
   * مرفقات ٠ · التوست «اربطه في المحادثة»). المسار بقى `shareFileToPhone`: جسر التطبيق في الـAPK،
   * وقايمة مشاركة المتصفح بملف في المتصفح، ولو الجهاز مش بيدعم مشاركة ملفات الملف ينزل والرسالة
   * تقول بالنص إنه لازم يتبعت بإيده — مفيش «اتبعت» على حاجة ما اتبعتتش.
   */
  const pdfWhatsapp = async () => {
    if (needLines()) return;
    const wait = toast.loading(t("بنجهّز ملف الفاتورة…"));
    setBusy(true);
    try {
      const pb = await balanceForPaper();
      if (!pb) return;
      const file = await buildPdfFile(
        invoiceHtml(pb.inv, items, settings, pb.bal, "a4", localCopyNote),
        t("فاتورة-{v0}.pdf", { v0: invoiceNo(invoice.number) || invoice.id.slice(0, 8) }),
      );
      const result = await shareFileToPhone(file);
      if (result === "shared") {
        noteOnPaper();
        toast.success(t("اختار واتساب من قائمة المشاركة"));
      } else if (result === "downloaded") {
        noteOnPaper();
        toast(t("الملف اتحمّل على الجهاز — لازم تبعته بإيدك في المحادثة"), {
          duration: 30_000,
          action: {
            label: t("افتح واتساب"),
            onClick: () => openWhatsapp(invoiceText(pb.inv, settings, pb.bal, localCopyNote), invoice.party_phone, settings?.whatsapp_country_code),
          },
        });
      } else if (result === "failed") {
        toast.error(t("الملف ما اتبعتش — المشاركة فشلت على الجهاز ده"));
      }
    } catch {
      toast.error(t("تعذر إنشاء ملف الفاتورة — جرّب تاني"));
    } finally {
      toast.dismiss(wait);
      setBusy(false);
    }
  };

  /**
   * **زرار واتساب = نفس ورقة الطباعة** (٢٩ ديسمبر ٢٠٢٦، مراجعة شاشة الفاتورة).
   *
   * الزرار كان بيبعت الرسالة من الصف الخام والرصيد اللي على الشاشة، والطباعة والـPDF و«PDF واتساب»
   * من `balanceForPaper` (`pb.inv` + `pb.bal`). النتيجة: فاتورة اتحفظت باسم مكتوب بلا صف عميل —
   * والاسم بيطابق عميل واحد على الجهاز — الورق بيطبع معاها «الحساب السابق» و«رصيد الحساب بعد
   * الفاتورة» (الورق بيربطها بالعميل)، والرسالة اللي بتوصل على واتساب بتسيب السطرين خالص. ولو
   * الرصيد لسه ما وصلش على الشاشة، الرسالة تطلع بلا حساب والورق يقول «الرصيد غير متاح».
   * مصدر واحد للاتنين: نفس دالة الورق.
   */
  const whatsapp = async () => {
    if (needLines()) return;
    const pb = await balanceForPaper();
    if (!pb) return;
    noteOnPaper();
    openWhatsapp(invoiceText(pb.inv, settings, pb.bal, localCopyNote), invoice.party_phone, settings?.whatsapp_country_code);
  };

  /** One tap: the receipt goes to paper through the same path every printed page uses. */
  const doPrint = async () => {
    if (needLines()) return;
    setPrinting(true);
    try {
      const pb = await balanceForPaper();
      if (!pb) return;
      // فاتورة ١٠٠+ بند بتتقسم أوراق: رابط RawBT بيسقط فوق ~٦٠٠ ألف حرف، والورقة الواحدة الطويلة
      // كانت بتتبني كاملة وتترمي (١٨ ديسمبر ٢٠٢٦).
      const printed = await printDocPages(invoicePagesHtml(pb.inv, items, settings, pb.bal, undefined, localCopyNote), {
        text: invoiceText(pb.inv, settings, pb.bal, localCopyNote),
      });
      // التنبيه بيتشال لما ورقة تطلع فعلاً: نافذة الطباعة بترجع «إلغاء» برضه، وكانت بتمسح تنبيه
      // «رقمها اتغيّر» من غير ما ورقة تطلع.
      const uid = storedUserId();
      if (printed && uid) {
        markPrinted(uid, invoice.number);
        clearNumberChange(uid, invoice.number);
        setNumberNotice(null);
      }
    } finally {
      setPrinting(false);
    }
  };

  /** The invoice left the device: the number is with the customer, so a later change must be visible. */
  const noteOnPaper = () => {
    const uid = storedUserId();
    if (uid) markPrinted(uid, invoice.number);
  };

  return (
    <div className="pb-24">
      {/* **تحت رقم الفاتورة: مجموع الكميات** (٢٥ ديسمبر ٢٠٢٦، vc281 — طلب مينا). نفس رقم الورق. */}
      <PageHeader
        back
        backTo="/invoices"
        title={t("فاتورة {v0}", { v0: invoiceNo(invoice.number) || t("مسودة") })}
        subtitle={[
          invoiceTypeLabel(invoice),
          totalQtyLabel(invoice.invoice_items ?? []) ? t("القطع: {n}", { n: totalQtyLabel(invoice.invoice_items ?? [])! }) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      {!String(settings?.store_name ?? "").trim() && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {t("اسم المحل غير مسجّل — سجّله من الإعدادات عشان يطلع على الورق (الورق ما بيطبعش التحذير ده)")}
        </p>
      )}
      {/* الرأس موجود على الجهاز والبنود مش موجودة: الشاشة كانت بتعرض فاتورة كاملة من غير بنود
          ومن غير أي تحذير (٢٠ ديسمبر ٢٠٢٦). الطباعة والمشاركة بيتقفلوا (`needLines`)، والباقي
          إن الشاشة تقول الحقيقة بدل ما تبين فاتورة ناقصة كأنها كاملة. */}
      {/* **مفيش سطر انتظار ولا تحذير وسط الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مينا: «مش عاوز الرسالة دي»).
          الفاتورة بتفتح براسها وبنودها اللي على الجهاز، ولو البنود مش موجودة بتفتح براسها بس في
          هدوء، والترميم بيكمّل في الخلفية. الطباعة والمشاركة لسه بيتقفلوا (`needLines`). */}
      {productsMissing && !isLocalOnly() && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("بيانات الأصناف لسه ما نزلتش على الجهاز — الفاتورة بتتطبع من سطورها زي ما هي، والأرقام اللي جوه الفاتورة مش متأثرة.")}
        </p>
      )}
      {/* The paper already left with the old number: the sheet in the customer's hand and this
          invoice now disagree, and he is the only one who can put it right. */}
      {numberNotice && (
        <div className="mt-3 rounded-xl border border-destructive/60 bg-destructive/10 p-3 text-xs text-destructive-deep">
          <p className="font-semibold">
            {t("رقمها اتغيّر من {v0} إلى {v1} بعد الطباعة — اطبعها تاني", {
              v0: invoiceNo(numberNotice.from),
              v1: invoiceNo(numberNotice.to),
            })}
          </p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void doPrint()} disabled={printing}>
            {t("اطبعها تاني")}
          </Button>
        </div>
      )}
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <p className="text-lg font-bold text-primary">{invoiceTypeLabel(invoice)}</p>
        {(() => {
          const known = knownBranches();
          return <BranchBadge id={invoice.branch_id} branches={known} multi={known.length > 1 || (known.length === 0 && !!invoice.branch_id)} />;
        })()}
        <p className="mt-1 text-sm text-muted-foreground">{t("رقم:")} {invoiceNo(invoice.number) || t("مسودة")}</p>
        <p className="text-sm text-muted-foreground">{t("التاريخ:")} {formatDate(invoice.created_at)}</p>
        <p className="text-sm text-muted-foreground">{purchaseSide ? t("المورد") : t("العميل")}: {invoice.party_name || t("نقدي")}</p>
      </div>
      <div className="mt-3 space-y-2">
        {visibleLines(items, shownLines).map((it) => (
          <div key={it.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 truncate text-sm font-bold">
                {saleSide && priceVsCost(Number(it.price) || 0, liveLineCost(it, costById), Number(it.discount) || 0) && (
                  <TrendingDown className="size-4 shrink-0 text-destructive-deep" aria-label={t("تحذير: بتبيع بأقل من التكلفة")} />
                )}
                {it.product_name}
              </p>
              <p className="text-xs text-muted-foreground">{formatQty(it.qty)} {unitOf(it)} × <Money value={it.price} settings={settings} />{Number(it.discount) > 0 ? ` (−${pctText(it.discount)}%)` : ""}</p>
              {it.promo_name && <p className="text-xs font-semibold text-success">🎁 {t("عرض:")} {it.promo_name}{Number(it.promo_discount) > 0 ? (
              <>
                {" ("}
                {t("وفّر")} <Money value={it.promo_discount ?? 0} settings={settings} />
                {")"}
              </>
            ) : (
              ""
            )}</p>}
            </div>
            <span className="font-bold"><Money value={it.total} settings={settings} /></span>
          </div>
        ))}
        {/**
         * **٦٠ ألف سطر مش بيتعرضوا كلهم في نفس اللحظة** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت بترسم سطر
         * لكل بند، وفاتورة مستوردة بآلاف البنود بتقفل الموبايل (والشاشة تفضل فاضية). أول
         * `INVOICE_LINES_PAGE` سطر بس، والباقي بزرار — والإجماليات لسه محسوبة من كل البنود.
         */}
        {linesShownNote(items.length, shownLines) && (
          <button
            type="button"
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-xs font-bold"
            onClick={() => setShownLines(items.length)}
          >
            {linesShownNote(items.length, shownLines)}
          </button>
        )}
      </div>
      <div className="mt-3 space-y-1.5 rounded-xl border border-border bg-card p-4 shadow-card text-sm">
        <Line label={t("الإجمالي الفرعي")} value={<Money value={invoice.subtotal} settings={settings} />} />
        <Line label={t("الخصم")} value={<Money value={invoice.discount} settings={settings} />} />
        {items.some((it) => Number(it.promo_discount) > 0) && <Line label={t("منها عروض الكميات (داخل أسعار البنود)")} value={<Money value={items.reduce((s, it) => s + (Number(it.promo_discount) || 0), 0)} settings={settings} />} />}
        {invoiceExtras(invoice).map((e, i) => (
          <Line key={i} label={e.name} value={<Money value={e.amount} settings={settings} />} />
        ))}
        <div className="flex justify-between border-t border-border pt-2">
          <span className="font-bold">{t("الصافي")}</span>
          <span className="text-xl font-bold text-primary"><Money value={invoice.total} settings={settings} /></span>
        </div>
        {/* المرتجع مش بياخد دفع، فسطر «المدفوع» عليه بيلخبط: الرقم اللي يهم هو اللي رجع. */}
        {/* **رقم واحد للمدفوع على الشاشة** (٣٠ ديسمبر ٢٠٢٦): كان فوق `paid_amount` وجوه البلوك رقم تاني،
            فالمستخدم يشوف «مدفوع ١٬٥٠٠» و«مدفوع ٢٬٠٣٠» في نفس الصفحة. */}
        {!refund && <Line label={t("المدفوع")} value={<Money value={paidForBlock} settings={settings} />} valueClass={moneyTone(paidForBlock, "text-success")} />}
        {/* **السند اللي سدّد الفاتورة ليه سطر** (٢٤ ديسمبر ٢٠٢٦، ٣٣٧): الطباعة والمشاركة كانت
            بتطلع «مدفوع ١٠» على فاتورة مسددة بالكامل، والمندوب يطالب بفلوس مدفوعة. */}
        {!refund && Math.abs(linkedToInvoice) > 0.004 && (
          <Line label={t("سندات مرتبطة:")} value={<Money value={linkedToInvoice} settings={settings} />} valueClass="text-success" />
        )}
        {/* المرتجع بيقول فلوسه رجعت إزاي: كاش من الخزنة، ولا إشعار دائن على الحساب. المرتجع
            القديم مالوش خيار مسجل، وبنقول عليه كده بدل ما نخترع. */}
        {refund && (
          <Line
            label={t(
              refund.label === "cash"
                ? purchaseSide
                  ? "فلوس رجعت من المورد (كاش)"
                  : "فلوس رجعت للعميل (كاش)"
                : refund.label === "account"
                  ? "إشعار دائن على الحساب"
                  : "مرتجع قديم — قبل خيار الكاش/الإشعار",
            )}
            value={<Money value={refund.amount} settings={settings} />}
            valueClass={refund.cash ? "text-destructive-deep" : "text-muted-foreground"}
          />
        )}
        {/* How it was paid. An invoice from before the breakdown existed reads as paid with the
            invoice and no method — the label says that instead of inventing one. */}
        {Number(invoice.paid_amount) > 0 && (
          // A breakdown that no longer adds up to the paid amount (the amount was corrected) is not shown.
          invoice.paid_parts?.length && Math.abs(invoice.paid_parts.reduce((n, p) => n + Number(p.amount || 0), 0) - Number(invoice.paid_amount)) < 0.01 ? (
            invoice.paid_parts.map((part, i) => (
              <p key={i} className="text-xs text-muted-foreground">
                {t(paidPartLabel(part.method))}
                {part.reference ? ` • ${part.reference}` : ""}: <Money value={part.amount} settings={settings} />
              </p>
            ))
          ) : (
            <p className="text-xs text-muted-foreground">{t("مدفوع مع الفاتورة")}</p>
          )
        )}
        {invoice.notes && <p className="pt-1 text-xs text-muted-foreground">{t("ملاحظات:")} {invoice.notes}</p>}
        {/* **سطر القياس** (٢٥ ديسمبر ٢٠٢٦): المراجع بيقيس «مدفوع ٠» من غير ما يفتح IndexedDB.
            **وبناء الإنتاج ممنوع يعرضه** (٢٥ ديسمبر ٢٠٢٦، شكوى العميل: أسماء حقول داخلية على شاشة
            الفاتورة). `traceEnabled()` بتتخزن على الجهاز، فأي جهاز اتفتح عليه `?trace=order` مرة كان
            بيفضل يوري السطر للأبد. القيد بـ`DEV` بيقفله في البناء النازل للناس. */}
        {import.meta.env.DEV && traceEnabled() && (
          <p className="pt-1 font-mono text-xs leading-relaxed text-muted-foreground" dir="ltr">
            paid_amount={Number(invoice.paid_amount) || 0} · payment_recorded=
            {invoice.payment_recorded === true ? "true" : invoice.payment_recorded === false ? "false" : "absent"} · total=
            {Number(invoice.total) || 0}
          </p>
        )}
      </div>
      {canSeeBalances && (bal ? (
      <div className="mt-3 space-y-1.5 rounded-xl border border-border bg-card p-4 shadow-card text-sm">
        <p className="font-bold">{t("حساب {party}", { party: purchaseSide ? t("المورد") : t("العميل") })}</p>
        {invoice.return_flag?.items?.length ? (
          <div className="mb-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2">
            <p className="font-bold text-destructive-deep">{t("مرتجع بزيادة عن المباع")}</p>
            <p className="mt-0.5 text-xs leading-relaxed">{returnFlagLine(invoice.return_flag)}</p>
            <ul className="mt-1 space-y-0.5 text-xs">
              {invoice.return_flag.items.slice(0, 5).map((i) => (
                <li key={i.product_id}>
                  {t("مباع")} {i.sold} · {t("مرتجع")} {i.returned} · {t("زيادة")} {i.excess}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <Line label={t("الرصيد السابق:")} value={<Money value={bal.previous} settings={settings} />} />
        <Line label={t("قيمة الفاتورة:")} value={<Money value={invoice.total} settings={settings} />} />
        <Line label={t("المدفوع:")} value={<Money value={paidForBlock} settings={settings} />} valueClass={moneyTone(paidForBlock, "text-success")} />
        {/**
          * **الزيادة المدفوعة ليها سطر** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩): دفع ١٬٣٠٠ على فاتورة ١٬١٦٤،
          * والشاشة كانت «مدفوع ١٬٣٠٠ · باقي ٠» — الـ١٣٦ مش موجودة في أي سطر، والمجموع ما بيساويش
          * الإجمالي. السطر بيخلي الحساب مقفول: المدفوع + الباقي − الزيادة = الإجمالي.
          */}
        {overpaidForInvoice > 0.004 && (
          <Line
            label={t("منها زيادة عن إجمالي الفاتورة:")}
            value={<Money value={overpaidForInvoice} settings={settings} />}
            valueClass="text-success"
          />
        )}
        {coveredOnScreen > 0.004 && <Line label={purchaseSide ? t("مسدَّد من حساب المورد:") : t("مسدَّد من حساب العميل:")} value={<Money value={coveredOnScreen} settings={settings} />} />}
        {/**
          * **عنوان سطر المرتجع باسم رقمه** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): على المرتجع الرقم بقى «رصيد
          * الحساب بعد المرتجع»، لكن العنوان فضل «الباقي من الفاتورة» — رقم موجب تحت العنوان ده بيتقري
          * إن العميل عليه فلوس، والمرتجع إشعار دائن. العنوان بيتغيّر على المرتجع بس؛ الرقم والاتجاه
          * زي ما هما، والورق ما اتغيّرش.
          */}
        <Line label={isReturnDoc ? t("رصيد الحساب بعد المرتجع:") : t("الباقي من الفاتورة:")} value={<Money value={remainingForBlock} settings={settings} />} valueClass={remainingForBlock > 0 ? "text-destructive-deep" : ""} />
        {/**
          * **رقمين لعميل واحد مش تناقض** (٢٦ ديسمبر ٢٠٢٦، مينا: «الباقي ٦٠٠ في الفاتورة و٤٠٠ في
          * الكشف»). «الباقي من الفاتورة» بيعدّ السندات **المربوطة بالفاتورة** (`invoice_id`)،
          * و«الرصيد بعد الفاتورة» بيعدّ **كل سندات الحساب** — سند قبض مستقل بيقلّل رصيد الحساب وما
          * بيقلّلش باقي فاتورة معيّنة. السطرين تحت بيقولوا ده بالكلام عشان الرقمين ما يتقروا غلط.
          */}
        <p className="-mt-1 text-xs leading-relaxed text-muted-foreground">
          {t("السندات المربوطة بالفاتورة بس. أي سند على الحساب مش مربوط بفاتورة بيظهر في رصيد الحساب تحت.")}
        </p>
        {Number(bal.overpaid) > 0 && (
          // اللي دفع أكتر من الفاتورة مش باقي سالب: الفلوس الزيادة راحت على الرصيد القديم، وده ظاهر
          // في «الرصيد الحالي» تحت. السطر ده بيقولها بالاسم بدل رقم أحمر بالسالب.
          <Line label={t("زيادة على الحساب (تتخصم من القديم):")} value={<Money value={Number(bal.overpaid)} settings={settings} />} valueClass="text-success" />
        )}
        <div className="flex justify-between border-t border-border pt-2">
          <span className="font-bold">{t("الرصيد بعد الفاتورة:")}</span>
          <span className="text-lg font-bold text-primary"><Money value={currentForBlock ?? bal.current} settings={settings} /></span>
        </div>
        {/**
          * **«فممكن يفرق عن كشف الحساب» اتشال** (٢٧ ديسمبر ٢٠٢٦، مينا: «ده اعتراف في الواجهة إن البرنامج
          * بيدي رقمين لنفس العميل»): الرصيد بعد الفاتورة بقى = قفل كشف الحساب (سند نفس لحظة الفاتورة
          * داخل فيه)، وقياس ٢٠٨ طرف: صفر اختلاف. مفيش «ممكن يفرق» — فيه رقم واحد.
          */}
        {/**
          * **السطر ده اتشال** (٢٤ ديسمبر ٢٠٢٦): «الأرقام من نسخة على الجهاز بتاريخ…» كان بيطلع على
          * أرقام **صح** (بعد ما الرصيد بقى من نفس مصدر الكشف)، فبقى يوهم المستخدم إن الورقة قديمة.
          * السطر مالوش معنى لما الرقم صح، ووجوده أسوأ من غيابه.
          */
        null}
      </div>
      ) : (
        <div className="mt-3 rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground shadow-card">
          <p>
            {balanceGap === "parties"
              ? t("الرصيد مش ظاهر لأن قايمة {list} لسه مش على الموبايل.", {
                  list: purchaseSide ? t("الموردين") : t("العملاء"),
                })
              : balanceGap === "payments"
                ? t("الرصيد مش ظاهر لأن سجل السندات لسه مش على الموبايل.")
                : balanceGap === "invoices"
                  ? t("الرصيد مش ظاهر لأن فواتير {party} لسه مش على الموبايل.", {
                      party: purchaseSide ? t("المورد ده") : t("العميل ده"),
                    })
                  : indexLoading
                    ? t("بيتحمّل…")
                    : t("الرصيد غير متاح — حساب العميل مش محفوظ على الجهاز.")}
          </p>
          {balanceGap && <DownloadNowButton />}
        </div>
      ))}

      {queuedEdit && !isLocalOnly() && (
        <div className="mt-3 rounded-xl border border-dashed border-amber-500 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <p>{t("التعديل محفوظ على الجهاز ولسه ماوصلش للسيرفر. اللي على الشاشة هو اللي كتبته، والفاتورة على السيرفر هتتحدّث لما التعديل يتبعت.")}</p>
          {queuedEdit.lastError && (
            <div className="mt-2 border-t border-amber-300/60 pt-2 dark:border-amber-700/60">
              <p className={queuedEdit.stuck ? "font-semibold text-destructive-deep" : ""}>
                {queuedEdit.stuck ? t("التعديل مش بيتبعت — محتاج تدخل منك:") : t("آخر محاولة:")} {shownSendProblem(queuedEdit.lastError)}
              </p>
              {/* نص السيرفر الخام بيتعرض مترجم زي الرسالة فوق: صف قديم محفوظ من غير ترجمة كان
                  بيوري جملة إنجليزي عن صلاحيات قاعدة البيانات لمينا. */}
              {queuedEdit.lastErrorRaw && (
                <p dir="auto" className="mt-1 text-xs opacity-80">
                  {shownSendProblem(queuedEdit.lastErrorRaw)}
                </p>
              )}
              {queuedEdit.stuck && (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    const uid = storedUserId();
                    if (uid) retryQueued(uid, queuedEdit.localId);
                  }}
                >
                  {t("جرّب تاني")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {isLocal && (
        <div className="mt-3 rounded-xl border border-dashed border-amber-500 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {/* **مفيش وعد بإرسال** (٢٠ ديسمبر ٢٠٢٦، مينا): الشركة ذات المستخدم الواحد مفيش فيها إرسال
              خالص، فالنص القديم «وبتتبعت لوحدها» كان بيوعد بحاجة مش موجودة. */}
          {/* **مفيش وعد برقم مش موجود** (٢٤ ديسمبر ٢٠٢٦، ٣٣١): السطر كان بيقول «رقمها نهائي» على فاتورة
              رقمها ضاع، فالشاشة كانت بتطمّن على حاجة عكس اللي فوقها. الكلام عن الرقم بيتقال بس لما يبقى فيه رقم. */}
          <p>
            {(localInvoice?.number ?? invoice?.number)
              ? t("الفاتورة محفوظة على الجهاز. رقمها نهائي وتقدر تطبعها وتشاركها دلوقتي.")
              : t("الفاتورة محفوظة على الجهاز وتقدر تطبعها وتشاركها دلوقتي.")}
          </p>
          {/* A send that has not succeeded yet stays quiet here. Only one that stopped trying says
              why, in his words, with the server's own text under it so it can be read out. */}
          {localInvoice?.lastError && !isLocalOnly() && (
            <div className="mt-2 border-t border-amber-300/60 pt-2 dark:border-amber-700/60">
              <p className={localInvoice.stuck ? "font-semibold text-destructive-deep" : ""}>
                {localInvoice.stuck ? t("مش بتتبعت — محتاجة تدخل منك:") : t("آخر محاولة:")} {shownSendProblem(localInvoice.lastError)}
              </p>
              {/*
                **نص السيرفر الخام ما يتعرضش على كارت الفاتورة** (٢٣ ديسمبر ٢٠٢٦): كان سطر
                `dir="ltr"` تحت الرسالة العربية، فمينا قرا «The project's backend is paused or
                unreachable (upstream_unreachable)» و«error code: 1016» جوه كارت عربي (١٧١ · ١٩٤).
                العربي فوق بيقول اللي بيحصل؛ النص الخام مكانه نافذة «مستندات مش بتتبعت» اللي
                بتتفتح بقصد عشان يتبعت للدعم.
              */}
              {localInvoice.stuck && (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    const uid = storedUserId();
                    if (uid) retryQueued(uid, localInvoice.localId);
                  }}
                >
                  {t("جرّب تاني")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {/* **الفاتورة المحلية هي الفاتورة العادية دلوقتي** (٢٠ ديسمبر ٢٠٢٦، مينا: «أي شاشة محتاجة نت =
          عيب»). الشبكة كانت مخفية بـ`isLocal`، وفي الشركة ذات المستخدم الواحد كل فاتورة محلية — يعني
          «دفع» و«عمل مرتجع» و«نسخ الفاتورة» كانوا مختفيين على كل فاتورة. القاعدة: الزراير ظاهرة
          على أي فاتورة محفوظة؛ اللي بيمنع بس إنها بتتكتب دلوقتي (busy) أو الصلاحية. */}
      <div ref={payRowRef} className="mt-3 grid grid-cols-2 gap-2">
        {canReturn && (
          <Button variant="outline" onClick={() => navigate({ to: "/new-invoice", search: { type: invoice.invoice_type === "purchase" ? "purchase_return" : "sale_return", return_of: invoice.id } })}>
            {t("عمل مرتجع")}
          </Button>
        )}
        <Button variant="outline" onClick={() => navigate({ to: "/new-invoice", search: { type: kindOf(invoice.invoice_type), copy: invoice.id } })}>
          {t("نسخ الفاتورة")}
        </Button>
      </div>

      {/* مساحة بقدر الشريط الثابت: آخر صف في الصفحة (دفع · عمل مرتجع · نسخ) ما يبقاش تحته. */}
      <div style={{ height: barHeight + 12 }} aria-hidden />
      <div ref={setBarEl} className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-3 shadow-float safe-bottom">
        {/*
          **«تعديل» زرار أساسي في الشريط** (٢٠ ديسمبر ٢٠٢٦، مينا: شاشة الفاتورة المحفوظة فيها ٥ أزرار
          ومفيش تعديل). القاعدة: الفاتورة تتفتح للتعديل كأنها فاتورة جديدة بكل حقولها — فالتعديل
          بيقعد أول زرار في الشريط، مش مخبّي فوق.
        */}
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-2">
          {/*
            **«دفع» في الشريط، مش فوقه** (٢٦ ديسمبر ٢٠٢٦، القياس على vc370: الزرار عند ٧٣٧–٧٧٣
            والشريط الثابت فوقه من ٧٥٦، والتوست من ٧٤٥ — يعني الزرار كان مغطّى بالشريط والتوست مع بعض،
            و`elementFromPoint` على مركزه رجّع «تعديل» مرة والتوست مرة). الزرار اللي بيتحاسب على
            الفاتورة لازم يبقى في الشريط الثابت مع باقي الأزرار: مش بيتحرك مع السكرول، ومش بيغطيه
            توست، وموجود في كل فاتورة عليها رصيد.
          */}
          {canSeeBalances && invoice.party_id && bal && Math.abs(Number(bal.current)) > 0.004 && (
            <Button
              className="h-14 flex-col gap-1 text-xs"
              onClick={() =>
                navigate({
                  to: "/statement/$kind/$id",
                  params: { kind: purchaseSide ? "suppliers" : "customers", id: invoice.party_id! },
                  // الفاتورة معاها: السند اللي بيتعمل من هنا لازم يتكتب عليه رقمها (٢٦ ديسمبر ٢٠٢٦).
                  search: { pay: true, invoice: invoice.id },
                })
              }
            >
              <HandCoins />  {t("دفع")}
            </Button>
          )}
          {/*
            **فاتورة عليها مرتجع ما تتعدلش** (١٩ ديسمبر ٢٠٢٦، لسه ساري): المرتجع اتحسب على بنود
            الفاتورة الأصلية ومخزونه وفلوسه اتحركوا، فتعديل الأصل بعد كده بيسيب المرتجع على حساب قديم.
            الحذف مختلف: بيسأل ويوضح وبيمسح المرتجع معاه (قرار مينا)، لكن التعديل مالوش مرتجع يمسكه.
          */}
          {canEditDelete && !hasReturns && (
            <Button
              className="h-14 flex-col gap-1 text-xs"
              onClick={() => {
                // وقت الضغطة: شاشة التعديل بتقيس منه وتكتب السطر في سجل القياسات.
                try {
                  sessionStorage.setItem("edit-open-at", String(Date.now()));
                } catch {
                  /* القياس مساعد */
                }
                void navigate({ to: "/new-invoice", search: { type: kindOf(invoice.invoice_type), edit: invoice.id } });
              }}
            >
              <Pencil />  {t("تعديل")}
            </Button>
          )}
          <Button variant="outline" className="h-14 flex-col gap-1 text-xs" onClick={doPrint} disabled={printing}>
            <Printer />  {t("طباعة")}
          </Button>
          <Button variant="whatsapp" className="h-14 flex-col gap-1 text-xs" onClick={() => void whatsapp()}>
            <MessageCircle />  {t("واتساب")}
          </Button>
          <Button variant="whatsapp" className="h-14 flex-col gap-1 text-xs" onClick={pdfWhatsapp} disabled={busy}>
            <FileDown />  {t("PDF واتساب")}
          </Button>
          <Button variant="info" className="h-14 flex-col gap-1 text-xs" onClick={pdf} disabled={busy}>
            <FileDown />  {t("مشاركة PDF")}
          </Button>
          {/* الحذف شغال على كل فاتورة محفوظة على الجهاز. الممنوع: وهي بتتحذف دلوقتي (busy).
              فاتورة عليها مرتجع مش ممنوعة — بتسأل وتوضح وبتمسح المرتجع معاها. */}
          {canEditDelete && (
            <Button variant="destructive" className="h-14 flex-col gap-1 text-xs" onClick={() => setConfirm(true)} disabled={busy}>
              <Trash2 />  {t("حذف")}
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("حذف الفاتورة")}
        description={deleteText}
        confirmLabel={t("حذف")}
        destructive
        onConfirm={doDelete}
      />
    </div>
  );
}

function Line({ label, value, valueClass = "" }: { label: string; value: ReactNode; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-semibold ${valueClass}`}>{value}</span>
    </div>
  );
}
