import { NotLoadedState } from "@/components/app/NotLoadedState";
import { shopName } from "@/lib/share";
import { Money } from "@/components/app/Money";
import { useNotLoaded } from "@/lib/offline-status";
import { isLocalOnly } from "@/lib/local-only";
import { APPLY_STOCK_ON_SAVE } from "@/lib/local-products";
import { beforeCutover, stockCutoverAt } from "@/lib/stock-cutover";
import { documentStockMap, readDeviceQueue } from "@/lib/stock-onhand";
import { pendingAsInvoices } from "@/lib/pending";
import { storedUserId } from "@/lib/auth-session";
import { useReadAll } from "@/lib/read-all";
import type { QueuedInvoice } from "@/lib/offline-queue";
import type { Invoice } from "@/lib/types";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { ChevronLeft, MessageCircle, Printer } from "lucide-react";
import { invoicesQuery, productMovementsQuery, productTransfersQuery, productsQuery, settingsQuery, teamQuery, warehousesQuery } from "@/lib/data";
import { usePendingMovementRows, useProductsWithPending, useStockMovementsWithPending } from "@/lib/pending";
import { adjustmentAfterLog } from "@/lib/stock-movements";
import { logoSrc, openWhatsapp, reportHtml } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { Button } from "@/components/ui/button";
import { negativeStockNote, openingNote } from "@/lib/movement-notes";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { noteMovementTrace } from "@/lib/numbers-trace";
import { baseQtyOf, inDayWindow, movementChain, movementWindow, productMovements, transferMovements, unexplainedStock } from "@/lib/accounting";
import { lastCountAnchor } from "@/lib/stock-chain-anchor";
import { formatDateTime, formatMoney, invoiceNo, currencyOf, formatQty, moneyWithCurrency } from "@/lib/format";
import { movementMoney } from "@/lib/movement-money";
import { INVOICE_TYPE_LABELS, formatStockQty } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { BranchLine } from "@/components/app/BranchScope";
import { SearchBox } from "@/components/app/SearchBox";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

/**
 * الحركة اللي اتكتبت على الجهاز واتطبقت على القاعدة بعدين بأكتر من دقيقة: الفرق بيتعرض،
 * عشان العمود الزمني يبقى تصاعدي والفرق بين الوقتين يبان بدل ما يتخبّى.
 */
function wroteOffline(row: { created_at: string; applied_at?: string | null }): boolean {
  if (!row.applied_at) return false;
  return Math.abs(new Date(row.applied_at).getTime() - new Date(row.created_at).getTime()) > 60_000;
}

/** «−5» بعلامة واحدة في كل الشاشة، شمال الرقم في السطر العربي. */
function SignedQty({ value }: { value: number }) {
  const n = Number(value) || 0;
  const sign = n > 0 ? "+" : n < 0 ? "\u2212" : "";
  return (
    <span style={{ direction: "ltr", unicodeBidi: "isolate" }}>
      {sign}
      {formatQty(Math.abs(n))}
    </span>
  );
}

export const Route = createFileRoute("/_authenticated/product-movement")({
  validateSearch: (s: Record<string, unknown>): { id?: string | undefined } => ({ id: typeof s["id"] === "string" ? s["id"] : undefined }),
  head: () => ({
    meta: [
      { title: "حركة الصنف — المندوب" },
      { name: "description", content: "كل حركات الصنف الداخلة والخارجة مع الوصول المباشر للفاتورة." },
      { property: "og:title", content: "حركة الصنف — المندوب" },
      { property: "og:description", content: "حركات الأصناف الداخلة والخارجة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) => settleWithin([qc.ensureQueryData(productsQuery())]),
  component: ProductMovement,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * حركة الصنف: صلاحية «المخزون».
 */
function ProductMovement() {
  const denied = useDenied("stock", "حركة الصنف");
  if (denied) return denied;
  return <ProductMovementBody />;
}

function ProductMovementBody() {
  const { id } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // نفس المصدر اللي الرئيسية والبيع بيقروا منه: الكمية شاملة اللي في الطابور.
  const products = useProductsWithPending();
  const stockCutover = useMemo(() => (APPLY_STOCK_ON_SAVE ? stockCutoverAt(storedUserId()) : null), []);
  /**
   * **نفس رقم قايمة الأصناف** (٢٣ ديسمبر ٢٠٢٦، ٢٩٣): الشاشة دي كانت بتقرا `products.qty` المخزّن
   * (١٠) وقايمة الأصناف بقت تقرا من المستندات (٥) — رقمين لنفس الصنف في شاشتين. المصدر واحد هنا كمان:
   * المخزّن + حركة كل المستندات (`documentStockMap`)، والطابور بيتقرا متزامن من الجهاز.
   */
  const { data: rawProducts = [] } = useQuery(productsQuery());
  const { data: savedDocs = [] } = useQuery({ ...invoicesQuery(), enabled: isLocalOnly() });
  const queueDocs = useMemo(() => {
    const uid = storedUserId();
    return uid ? readDeviceQueue(uid) : [];
  }, [products, savedDocs]);
  const stockQty = useMemo(
    /**
     * **المستند المحفوظ بقى جوّه الرصيد المخزّن** (٢٤ ديسمبر ٢٠٢٦): الحفظ بيحرّك `products.qty`، فإضافة
     * حركة المستندات المحفوظة فوقه حساب مزدوج. اللي بيتضاف هنا الطابور بس.
     */
    () => documentStockMap(rawProducts.length ? rawProducts : products, [...savedDocs.filter((inv) => beforeCutover((inv as Invoice).created_at, stockCutover)), ...pendingAsInvoices(queueDocs as never)]),
    [rawProducts, products, savedDocs, queueDocs],
  );
  const productsMissing = useNotLoaded("products");
  const transfersMissing = useNotLoaded("stock_transfers");
  // Only this item's own lines: the movement list needs them, and the invoice headers never had them.
  const { data: itemInvoices, isError: movesFailed } = useQuery({ ...productMovementsQuery(id ?? ""), enabled: !!id && !isLocalOnly() });
  const allDeviceInvoices = useReadAll<Invoice>("invoices");
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const branchView = useBranchView();
  const { data: transfers } = useQuery({ ...productTransfersQuery(id ?? ""), enabled: !!id });
  const { data: warehouses } = useQuery(warehousesQuery());
  // The log: a count or a hand-typed quantity, one line each, so the difference has a reason.
  const log = useStockMovementsWithPending(id ?? "");
  const { data: team } = useQuery(teamQuery());
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  const [search, setSearch] = useState("");
  // All of the item's history until he picks a period, so nothing disappears on opening it.
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("all"));
  const selected = id ? products.find((p) => p.id === id) ?? null : null;
  /**
   * **سعر الشراء من نفس مصدر كل شاشة** (٢٩ ديسمبر ٢٠٢٦): سطور السجل كانت بتحسب الفرق بالفلوس من
   * `cost_price` الخام، فصنف سعره من آخر فاتورة شراء كان سطر الجرد/التعديل بتاعه يطلع **بلا فلوس**
   * خالص، وهو نفس الصنف اللي الكارت والمخزون بيقيّموه بسعر الفاتورة.
   */
  const invoiceCosts = useInvoicePurchaseCosts(!!selected && !(Number(selected.cost_price) > 0));
  const itemCost = selected ? shownPurchaseCost(selected, invoiceCosts.data).value : 0;
  const whName = useMemo(() => (wid: string) => warehouses?.find((w) => w.id === wid)?.name ?? "—", [warehouses]);
  /**
   * سطور الطابور (فاتورة أو تحويل لسه ما اترفعش): بتيجي جاهزة من `pending.ts` — الشاشة ما
   * بتقراش هوكس الطابور بنفسها. من غيرها الكمية بتتغيّر والسطر اللي بيشرحها مش موجود.
   */
  const pendingRows = usePendingMovementRows(id ?? "", whName);
  const [movesGaveUp, setMovesGaveUp] = useState(false);
  useEffect(() => {
    if (itemInvoices !== undefined) return undefined;
    const timer = setTimeout(() => setMovesGaveUp(true), 3000);
    return () => clearTimeout(timer);
  }, [itemInvoices, id]);
  const [visible, setVisible] = useState(LIST_PAGE);

  if (selected) {
    // A request that failed leaves the list undefined forever; that is not a loading state.
    // **مفيش لودنج أبدي** (٢٣ ديسمبر ٢٠٢٦، ٢٧٠): أي قراءة بتعدّي ٣ ثواني بتسيب الجدول يظهر فاضي
    // برسالته، بدل سبينر ما بيخلصش. الحارس على الشاشة نفسها، مش على الاستعلام الواحد.
    const loadingMoves = itemInvoices === undefined && !movesFailed && !movesGaveUp;
    /**
     * **الرقم من القايمة نفسها، مش حساب تاني فوقها** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت بتعيد تطبيق حركة
     * المستندات على رقم القايمة (اللي بقى ١٨) → ١٦، والافتتاحي يتلفّق ١٨. الرقم بقى اللي القايمة
     * بتعرضه بالحرف، والافتتاحي في السلسلة بيتحسب منه (٢٠).
     */
    /**
     * **الرصيد اللي على الشاشة هو الرصيد المخزّن** (٢٨ ديسمبر ٢٠٢٦، قرار مينا: «الصح رقم المخزون» —
     * ١٢٤ للاصيل تشكيلة ٢ج، مش ١٬٩٥٤). قبل كده `selected.qty` كان جاي من حساب بيجمع كل المستندات
     * فوق رقم مخزّن شايلها خلاص، فالرقم يتضخّم والافتتاحي يطلع ٧٧٬٤٠٨.
     */
    const storedQty = Number((rawProducts.find((p) => p.id === selected.id)?.qty ?? selected.qty) || 0);
    const liveQty = storedQty;
    // **الحركات من نفس مصدر القايمة** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): بعد الاسترجاع الفواتير على الجهاز مش على
    // السيرفر، فقراءة السيرفر كانت بتطلع «مفيش حركات» وصنف ١٠ بلا حركة.
    /**
     * **المستندات المستوردة مش حركات لما فيه جرد** (٣٠ ديسمبر ٢٠٢٦، قرار الوالد).
     *
     * الـ١٠٬٧٣١ فاتورة المستوردة رصيدها داخل `products.qty` خلاص (الاستيراد دخّل الكمية كرصيد
     * والمستندات كمستندات)، فعدّها فوق الجرد عدّ مزدوج لنفس البضاعة. اللي بيتحسب بعد الجرد:
     * **المستندات اللي اتكتبت على البرنامج** (`local: true`) + الطابور.
     *
     * **`stock_applied` مش هو الفاصل** (مقيس ٣٠ ديسمبر): `true` عنده ١٠١ فاتورة من ٥–١٩ ديسمبر بس،
     * وفواتير ٢٥–٢٨ ديسمبر كلها `false` — الفلتر على `true` كان بيرمي أحدث حركاته ويحتفظ بالقديمة.
     * و`local` بيعيش بعد النسخة والاسترجاع (مقيس: ٨٨ قبل و٨٨ بعد على ملفه).
     */
    const anchor = lastCountAnchor(log);
    const sourceInvoices = isLocalOnly() ? (allDeviceInvoices as Invoice[]) : (itemInvoices ?? []);
    const chainInvoices = anchor
      ? sourceInvoices.filter((i) => (i as { local?: boolean | null }).local === true)
      : sourceInvoices;
    const all = productMovements(selected.id, chainInvoices, isLocalOnly());
    const win = periodWindow(period);
    // **الكارت بيمشي على نفس سلسلة القايمة**، مش على الفواتير لوحدها: `movementWindow` مش بتعرف
    // صفوف السجل (جرد/تعديل/رصيد أول المدة)، فكان «رصيد أول الفترة» يطلع مساوي للرصيد الحالي
    // وأول سطر في القايمة تحته يقول رقم تاني (٩٥ فوق و«٨٥ ← ٩٥» تحت — ١٨ ديسمبر ٢٠٢٦).
    const { moves: invMoves, closing, totalIn: _in, totalOut: _out } = movementWindow(all, liveQty, win);
    // نفس حدود `movementWindow` بالظبط (أيام القاهرة): التحويلات وصفوف الطابور كانت بتتفلتر بنص
    // ليل الموبايل، فكانت تختلف عن سطور الفواتير في نفس القايمة ونفس الفترة.
    const inWin = (iso: string) => inDayWindow(iso, win);
    const transferRows = transferMovements(selected.id, transfers ?? [], whName).filter((m) => inWin(m.date));
    // **صف واحد لكل فاتورة** (٢٣ ديسمبر ٢٠٢٦، ٣٠٥): فواتير الجهاز بقت جاية من `readAll` (وفيها اللي
    // في الطابور)، وصفوف الطابور كانت بتتضاف كمان — كل فاتورة كانت بتظهر مرتين والأرقام تتضاعف.
    const seenInvoices = new Set(
      (isLocalOnly() ? (allDeviceInvoices as Invoice[]) : (itemInvoices ?? [])).map((i) => String(i.id)),
    );
    const pendingInWin = isLocalOnly()
      ? pendingRows.filter((m) => inWin(m.date) && !seenInvoices.has(String((m as { invoiceId?: string }).invoiceId ?? "")))
      : pendingRows.filter((m) => inWin(m.date));
    const moves = [...invMoves, ...transferRows, ...pendingInWin].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    /**
     * **«داخل/خارج» من نفس القايمة** (٢٩٣): العدّادين كانوا بيتحسبوا من فواتير السيرفر لوحدها، واللي في
     * الطابور مش منها — فكانوا صفر والسطور موجودة. بقوا مجموع نفس `moves` المعروضة.
     */
    const totalIn = moves.reduce((sum, m) => sum + (Number(m.inQty) || 0) * (Number(m.unitFactor) || 1), 0);
    const totalOut = moves.reduce((sum, m) => sum + (Number(m.outQty) || 0) * (Number(m.unitFactor) || 1), 0);
    const logKind = (k: string) =>
      k === "count"
        ? t("جرد")
        : k === "manual"
          ? t("تعديل كمية")
          : k === "opening"
            ? t("رصيد أول المدة")
            : k === "adjustment"
              ? t("فرق قبل الترحيل — بضاعة خرجت من غير فاتورة")
              : t("استيراد");
    // Only the owner/manager sees the whole company's quantity, so only they can see what it holds beyond the lines.
    // سطر «رصيد أول المدة» مش حركة: لما بنبدأ منه، ما بيتعدّش تاني في السلسلة (كان بيتحسب مرتين
    // فالسلسلة تفصل والرصيد النهائي يطلع غلط — ٢٠ ديسمبر ٢٠٢٦).
    /**
     * **حركة الفاتورة بتتعرض من الفاتورة، مش من السجل** (٢٩ ديسمبر ٢٠٢٦): من ما بقى ملف النسخة
     * بيحمل حركات الفواتير المشتقة، والجهاز المستعيد بيكتبها في جدول الحركات — الصف بيدخل هنا كمان،
     * والسطر بيتعرض **مرتين** (مرة من المستند في `moves` ومرة من السجل) والسلسلة تحسبه مرتين.
     * الفلتر بيرجّعها للمستند بس.
     */
    const logRows = log.filter((r) => inWin(r.created_at) && r.kind !== "opening" && r.kind !== "invoice");
    // قائمة واحدة بسلسلة مظبوطة: كل سطر بيبدأ من الرصيد اللي اللي فوقه خلّفه، والجرد الأوفلاين
    // بياخد مكانه وقت ما اتطبق مش وقت ما اتكتب.
    // الافتتاحي المسجّل في السجل (نفس اللي «فحص الأرصدة» بيقراه) — مش رقم مشتق من الحركات.
    const openingRow = [...log]
      .filter((r) => r.kind === "opening")
      .sort((a, b) => new Date(a.applied_at || a.created_at).getTime() - new Date(b.applied_at || b.created_at).getTime())
      .pop();
    /**
     * السلسلة بتقفل على الرصيد المخزّن. الافتتاحي المسجّل في السجل بيتاخد لو موجود؛ وغيره الافتتاحي
     * = المخزّن − الحركات، والفرق اللي مش متفسّر بيتقال في سطر (مش رقم مخترع).
     */
    /**
     * **السلسلة بتبدأ من آخر جرد** (٣٠ ديسمبر ٢٠٢٦، قرار الوالد): سطور الجرد في قاعدة مينا ٣٥٣ سطر من
     * غير `qty_before`/`qty_after`، فـ`movementChain` بتتخطاها كلها والافتتاحي يطلع رقم مخترع على ٣٣١
     * صنف. رقم الجرد بقى الافتتاحي، واللي بعده بس بيتحسب — والقاعدة نفسها في `stock-chain-anchor.ts`.
     */
    const afterAnchor = (at: string | null | undefined) => (anchor ? new Date(at ?? "").getTime() > anchor.at : true);
    const chainRows = anchor ? logRows.filter((r) => afterAnchor(r.applied_at || r.created_at)) : logRows;
    const chainMoves = anchor ? moves.filter((m) => afterAnchor(m.date)) : moves;
    const chain = movementChain(liveQty, chainRows, chainMoves, anchor ? anchor.qty : openingRow ? Number(openingRow.qty_after) : null);
    const opening = chain.opening;
    const timeline = chain.rows;
    // What the log explains comes off the vague line: a counted 100→95 is its own line now, not an
    // unexplained five.
    // **السجل كله مش صفوف الفترة**: `unexplainedStock` بتحسب من كل حركات الفواتير، فلو الطرف
    // التاني اتغذّى بصفوف الفترة بس، الجرد اللي قبل الفترة كان بيتحسب «مفسّر» ويتغيّر الرقم بمجرد
    // تغيير الفترة — وهو مطبوع تحت عنوان «قبل أي فاتورة أو تحويل» (١٨ ديسمبر ٢٠٢٦).
    const adjustment = isAdmin && !loadingMoves ? adjustmentAfterLog(unexplainedStock(liveQty, all), log) : 0;
    /**
     * **الافتتاحي المخترع ما بيتطبعش كرقم** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على ١٩٦ad21e: «+٧٥٬٧١٢٫٧٨
     * قطعة» على صنف رصيده ١٢٤، وقبلها ٧٧٬٤٠٨٫٧٨). لو الحركات المسجّلة مش كافية تقفل السلسلة على الرصيد
     * المخزّن، الفرق بيتقال في سطر «ناقصه حركة في السجل» — والكارت اللي فوقه ما بيعرضش رقم افتتاحي
     * متلفّق، ولا السلسلة بتبدأ منه فكل سطر يقول رصيد مش من الرصيد المخزّن.
     */
    const inventedOpening = !Number.isFinite(chain.opening) || Math.abs(chain.opening) > Math.max(1000, Math.abs(storedQty) * 10);
    /**
     * سجل التشخيص: نفس المدخلات اللي السلسلة اتبنت منها، تتقرا من الجهاز (٢٨ ديسمبر ٢٠٢٦).
     */
    useEffect(() => {
      const uid = storedUserId();
      if (!uid || loadingMoves) return;
      noteMovementTrace(uid, {
        at: Date.now(),
        productId: selected.id,
        stored: storedQty,
        opening: chain.opening,
        closing: chain.closing,
        netAll: unexplainedStock(liveQty, all),
        totalIn,
        totalOut,
        recordedOpening: openingRow ? Number(openingRow.qty_after) : null,
        logRows: logRows.length,
        moveRows: moves.length,
        chainRows: chain.rows.length,
        firstAfter: chain.rows.length ? Number(chain.rows[0]!.after) : null,
        lastAfter: chain.rows.length ? Number(chain.rows[chain.rows.length - 1]!.after) : null,
        broken: chain.broken,
        moveSample: moves.slice(-6).map((m) => ({
          date: m.date,
          inQty: Number(m.inQty) || 0,
          outQty: Number(m.outQty) || 0,
          factor: Number(m.unitFactor) || 1,
        })),
        logSample: chain.rows
          .filter((r) => r.kind === "log")
          .slice(-6)
          .map((r) => ({
            kind: String(r.log.kind),
            before: Number.isFinite(Number(r.log.qty_before)) ? Number(r.log.qty_before) : null,
            after: Number.isFinite(Number(r.log.qty_after)) ? Number(r.log.qty_after) : null,
            at: r.date,
          })),
      });
    }, [selected.id, storedQty, chain, liveQty, all, totalIn, totalOut, openingRow, logRows.length, moves.length, loadingMoves]);
    const moveLabel = (m: (typeof moves)[number]) => (m.kind === "transfer" ? `${t("تحويل بين المخازن")} • ${m.transferNote}` : `${INVOICE_TYPE_LABELS[m.type]}${m.number ? ` — ${invoiceNo(m.number)}` : ""} • ${m.party || "—"}`);
    // السطر بيقول الكمية بالوحدة اللي اتباعت بيها، ومعاها أثرها على الرصيد بالوحدة الأساسية.
    const moveQty = (m: (typeof moves)[number]) => {
      // **التحويل بيكتب كميته**: كان بيرجع «0» في الورق وفي الواتساب — السطر بيقول «تحويل بين
      // المخازن» واللي تحته «0 كرتونة»، مع إن التحويل مالوش أثر على رصيد الصنف الكلي مش لأنه صفر
      // كمية (١٩ ديسمبر ٢٠٢٦).
      if (m.kind === "transfer") return `${formatQty(m.transferQty ?? 0)} ${selected.unit}`;
      const qty = m.inQty > 0 ? m.inQty : m.outQty;
      const factor = Number(m.unitFactor) || 1;
      const own = `${m.inQty > 0 ? "+" : "-"}${formatQty(qty)} ${m.unit ?? selected.unit}`;
      if (factor === 1) return own;
      return `${own} × ${formatQty(factor)} = ${formatQty(baseQtyOf(m, qty))} ${selected.unit}`;
    };
    /**
     * **القيمة على الورق زي الشاشة** (٢٩ ديسمبر ٢٠٢٦، قرار مينا: «أي رقم على الشاشة لازم يبقى على
     * الورق»). الورق والواتساب كانوا بيعرضوا الكميات بس، والفلوس على الشاشة لوحدها — فالمندوب مش
     * قادر يطابق بالفلوس. نفس `movementMoney` اللي الشاشة بتقرا منها، فالرقم واحد بالبناء.
     */
    const moveDelta = (m: (typeof moves)[number]) => {
      if (m.kind === "transfer") return 0; // التحويل بين مخازن ما بيغيّرش رصيد الصنف الكلي
      const qty = m.inQty > 0 ? m.inQty : m.outQty;
      return (m.inQty > 0 ? 1 : -1) * baseQtyOf(m, qty);
    };
    const valueText = (delta: number) => {
      const value = movementMoney(delta, itemCost);
      return value === 0 ? "" : ` — ${moneyWithCurrency(value, settings)}`;
    };
    const moveValueText = (m: (typeof moves)[number]) => valueText(moveDelta(m));
    const moveText = () =>
      `${t("حركة الصنف")}: ${selected.name}\n${t("الفترة")}: ${periodLabelOf(period)}\n------------------------\n` +
      moves.map((m) => `${moveLabel(m)} • ${formatDateTime(m.date)}: ${moveQty(m)}${moveValueText(m)}`).join("\n") +
      // **الورق ما يطبعش رقم الشاشة رفضت تعرضه** (٢٩ ديسمبر ٢٠٢٦): الشاشة بتمنع «الافتتاحي المخترع»
      // (`inventedOpening`)، ونص الواتساب والورق كانوا بيطبعوه — نفس الصنف، رقم في الرسالة ومش على الشاشة.
      (adjustment && !inventedOpening ? `\n${t("رصيد افتتاحي")}: ${adjustment > 0 ? "+" : ""}${formatQty(adjustment)}${valueText(adjustment)}` : "") +
      `\n------------------------\n${t("داخل")}: ${formatQty(totalIn)}  ${t("خارج")}: ${formatQty(totalOut)}\n${t("الرصيد الحالي")}: ${formatQty(liveQty)} ${selected.unit}`;
    const moveDoc = () =>
      reportHtml(
        shopName(settings),
        `${t("حركة الصنف")} — ${selected.name} — ${periodLabelOf(period)}`,
        ([
          [t("داخل"), `${formatQty(totalIn)} ${selected.unit}`],
          [t("خارج"), `${formatQty(totalOut)} ${selected.unit}`],
          [t("الرصيد الحالي"), `${formatQty(liveQty)} ${selected.unit}`],
        ] as Array<[string, string]>)
          .concat(moves.map((m) => [`${moveLabel(m)} • ${formatDateTime(m.date)}`, `${moveQty(m)}${moveValueText(m)}`] as [string, string]))
          .concat(adjustment && !inventedOpening ? [[t("رصيد افتتاحي"), `${adjustment > 0 ? "+" : ""}${formatQty(adjustment)}${valueText(adjustment)}`] as [string, string]] : []),
        currencyOf(settings),
        logoSrc(settings.logo_path),
        [settings.phone, settings.address].filter(Boolean).join(" — "),
        [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "),
      );
    return (
      <div>
        <PageHeader back title={selected.name} subtitle={t("حركة الصنف")} />
        <PeriodPicker value={period} onChange={setPeriod} />
        <div className={`mt-2 grid gap-2 ${win ? "grid-cols-2" : "grid-cols-3"}`}>
          {win && <Mini label={t("رصيد أول الفترة")} value={`${formatQty(opening)} ${selected.unit}`} cls="text-muted-foreground" />}
          <Mini label={t("داخل (فواتير)")} value={`${formatQty(totalIn)} ${selected.unit}`} cls="text-success" />
          <Mini label={t("خارج (فواتير)")} value={`${formatQty(totalOut)} ${selected.unit}`} cls="text-destructive-deep" />
          <Mini label={win ? t("رصيد آخر الفترة") : t("الرصيد الحالي")} value={`${formatQty(win ? closing : liveQty)} ${selected.unit}`} cls="text-primary" />
        </div>
        {(() => {
          // الرقم بالسالب أو الافتتاحي بالسالب مش خطأ عرض: بنفسّره ونقول يعمل إيه، من غير تغيير الحساب.
          /**
           * **الافتتاحي اللي مش متفسّر بيتقال، مش بيتطبع كرقم** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة:
           * «+٧٧٬٤٠٨٫٧٨ قطعة» على صنف رصيده ١٢٤). لو الحركات المسجّلة مش كافية تقفل السلسلة على
           * الرصيد المخزّن، الفرق يتقال كنقص في الحركة — مش رصيد افتتاحي مخترع.
           */
          const unexplained = !Number.isFinite(chain.opening)
            ? t("الحركات المسجّلة مش كافية لتفسير الرصيد: المخزّن {stored}، وفيه سطور في السجل بلا رصيد قبل/بعد فمش عارفين نحسب الافتتاحي. السلسلة مش هتتقفل غير لما الحركة الناقصة تتسجل.", {
                stored: formatQty(storedQty),
              })
            : inventedOpening
              ? t("الحركات المسجّلة مش كافية لتفسير الرصيد: المخزّن {stored} والحركات بتفسّر {explained}. الفرق {gap} ناقصه حركة في السجل.", {
                  stored: formatQty(storedQty),
                  explained: formatQty(Math.round((storedQty - chain.opening) * 1000) / 1000),
                  gap: formatQty(Math.round(Math.abs(chain.opening) * 1000) / 1000),
                })
              : null;
          const notes = [negativeStockNote(liveQty, selected.unit), unexplained ?? openingNote(chain.opening, selected.unit)].filter(
            (n): n is string => !!n,
          );
          if (notes.length === 0) return null;
          return (
            <div className="mt-2 space-y-1 rounded-xl border border-warning/60 bg-warning/10 p-2.5">
              {notes.map((n) => (
                <p key={n} className="text-xs font-semibold text-warning-deep">
                  {n}
                </p>
              ))}
            </div>
          );
        })()}
        <div className="mt-2 flex gap-2">
          <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => void printDoc(moveDoc())}><Printer className="size-4" /> {t("طباعة")}</Button>
          <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => openWhatsapp(moveText())}><MessageCircle className="size-4" /> {t("مشاركة")}</Button>
        </div>
        <div className="mt-3 space-y-2">
          {adjustment !== 0 && !inventedOpening && (
            <div className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-card p-3.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">{t("رصيد افتتاحي")}</p>
                <p className="text-xs text-muted-foreground">
                  {t("كمية موجودة في الصنف قبل أي فاتورة أو تحويل")}
                </p>
              </div>
              <p className={`font-bold ${adjustment > 0 ? "text-success" : "text-destructive-deep"}`}>{adjustment > 0 ? "+" : ""}{formatQty(adjustment)} {selected.unit}</p>
            </div>
          )}
          {timeline.map((row, i) => row.kind === "log" ? (
            <div key={`l${i}`} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{logKind(row.log.kind)}</p>
                <p className="text-xs text-muted-foreground">
                  {formatQty(row.log.qty_before)} ← {formatQty(row.log.qty_after)} {selected.unit}
                  {row.log.note ? ` • ${row.log.note}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">{formatDateTime(row.date)}</p>
                {wroteOffline(row.log) && (
                  <p className="text-xs text-muted-foreground">
                    {t("اتكتب أوفلاين {t}", { t: formatDateTime(row.log.created_at) })}
                  </p>
                )}
              </div>
              <div className="text-end">
                <p className={`font-bold ${Number(row.log.delta) > 0 ? "text-success" : "text-destructive-deep"}`}>
                  <SignedQty value={Number(row.log.delta)} />
                </p>
                {/* **الفرق بالفلوس**: سطر الجرد كان بيقول الكمية بس، والواحد مش عارف ٦ قطع ناقصة
                    معناهم كام من رأس المال (مينا، ١٩ ديسمبر ٢٠٢٦). */}
                {itemCost > 0 && Number(row.log.delta) !== 0 && (
                  <p className="text-xs text-muted-foreground">
                    {moneyWithCurrency(movementMoney(Number(row.log.delta), itemCost), settings)}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t("الرصيد بعد:")} {formatQty(row.after)} {selected.unit}
                </p>
              </div>
            </div>
          ) : row.move.kind === "transfer" ? (
            <div key={`t${i}`} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{t("تحويل بين المخازن")}</p>
                <p className="truncate text-xs text-muted-foreground">{row.move.transferNote} • {formatDateTime(row.move.date)}</p>
              </div>
              <div className="text-end">
                <p className="font-bold text-muted-foreground">
                  {/* نفس الوحدة اللي كل شاشة بتعرض بيها: «٣ كرتونة» مش «٣٦ قطعة». */}
                  {formatStockQty({ ...selected, qty: Number(row.move.transferQty ?? 0) })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("الرصيد بعد:")} {formatQty(row.after)} {selected.unit}
                </p>
              </div>
            </div>
          ) : (
            <Link key={i} to="/invoice/$id" params={{ id: row.move.invoiceId }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{INVOICE_TYPE_LABELS[row.move.type]} {row.move.number ? `— ${invoiceNo(row.move.number)}` : ""}</p>
                <p className="truncate text-xs text-muted-foreground">{row.move.party || "—"}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(row.move.date)}</p>
              </div>
              <div className="text-end">
                {row.move.inQty > 0 && (
                  <p className="font-bold text-success">
                    <SignedQty value={Number(row.move.inQty)} />{" "}
                    <span className="text-xs font-normal">{row.move.unit ?? selected.unit}</span>
                  </p>
                )}
                {row.move.outQty > 0 && (
                  <p className="font-bold text-destructive-deep">
                    <SignedQty value={-Number(row.move.outQty)} />{" "}
                    <span className="text-xs font-normal">{row.move.unit ?? selected.unit}</span>
                  </p>
                )}
                {(Number(row.move.unitFactor) || 1) !== 1 && (
                  <p className="text-xs text-muted-foreground" style={{ direction: "rtl" }}>
                    × {formatQty(Number(row.move.unitFactor))} = {formatQty(baseQtyOf(row.move, row.move.inQty > 0 ? row.move.inQty : row.move.outQty))} {selected.unit}
                  </p>
                )}
                <p className="text-xs text-muted-foreground"><Money value={row.move.total} settings={settings} /></p>
                <p className="text-xs text-muted-foreground">
                  {t("الرصيد بعد:")} {formatQty(row.after)} {selected.unit}
                </p>
              </div>
            </Link>
          ))}
          {chain.broken && (
            <p className="rounded-xl border border-dashed border-warning/60 bg-warning/10 p-3 text-xs text-warning-deep">
              {t("السلسلة مش مظبوطة: فيه حركة على الصنف مش مسجلة في السجل — الأرقام تحت مش ماشية ورا بعضها.")}
            </p>
          )}
          {/*
            **الرأس والسلسلة ما يختلفوش في صمت** (٢٨ ديسمبر ٢٠٢٦). الرأس بيعرض الرصيد المخزّن، والسلسلة
            بتنتهي على الرصيد اللي الحركات بتوصّل له. لو الاتنين مختلفين، الشاشة تقول الفرق بالرقم —
            لأن رقمين على نفس الشاشة من غير كلمة هو أسوأ من رقم غلط.
          */}
          {!win && Math.abs(Math.round((chain.closing - storedQty) * 1000) / 1000) > 0.0005 && (
            <p className="rounded-xl border border-dashed border-warning/60 bg-warning/10 p-3 text-xs text-warning-deep">
              {t("الرصيد المخزّن {stored} والسلسلة بتنتهي على {closing} — الفرق {diff}. الفرق ده حركة على الصنف لسه ما نزلتش على الرصيد المخزّن.", {
                stored: formatQty(storedQty),
                closing: formatQty(chain.closing),
                diff: formatQty(Math.abs(Math.round((chain.closing - storedQty) * 1000) / 1000)),
              })}
            </p>
          )}
          {/* **«جارٍ تحميل الحركات» ما تفضلش بعد ما الحركة تظهر** (٢٤ ديسمبر ٢٠٢٦): كانت مربوطة
              بحالة الاستعلام بس، فلو الاستعلام ما رجعش (وضع محلي) السطر بيفضل تحت الحركات المعروضة.
              بقى بيظهر بس لما مفيش أي حاجة تتكتب على الشاشة. */}
          {loadingMoves && timeline.length === 0 && <EmptyState>{t("جارٍ تحميل الحركات...")}</EmptyState>}
          {/* **الجهاز هو المصدر** (٢٣ ديسمبر ٢٠٢٦، ٢٨٢): `NotLoadedState` بترجع null في الوضع
              المحلي، فالشاشة كانت بتسيب مساحة فاضية بلا أي كلام. في وضع الجهاز مفيش «لسه ما نزلتش»:
              الجدول فاضي معناها «مفيش حركات»، وبتتقال. */}
          {!loadingMoves && timeline.length === 0 && ((movesFailed || transfersMissing) && !isLocalOnly() ? (
            <NotLoadedState what={t("حركات الصنف")} queryKey={["product_movements", selected.id]} />
          ) : (
            <EmptyState hint={t("أول ما تبيع أو تشتري الصنف ده، حركته هتظهر هنا بسلسلة رصيد.")}>
              {t("مفيش حركات للصنف ده")}
            </EmptyState>
          ))}
        </div>
      </div>
    );
  }

  const s = search.trim().toLowerCase();
  // البحث بالعربي بيتوحّد زي شاشة الأصناف: «شاى» بيلاقي «شاي»، «باميه» بيلاقي «بامية».
  const ns = normalizeArabicName(s);
  const list = products.filter((p) => !s || normalizeArabicName(`${p.name} ${p.code ?? ""}`).includes(ns));
  return (
    <div>
      <PageHeader back title={t("حركة الصنف")} />
      <BranchLine view={branchView} scope="company" companyNote="حركة الصنف دي لكل الشركة. الرصيد اللي فوق إجمالي كل الفروع." />
      <SearchBox value={search} onChange={setSearch} placeholder={t("ابحث عن صنف...")} />
      <div className="mt-3 space-y-2">
        {windowOf(list, visible).map((p) => (
          <button key={p.id} type="button" onClick={() => navigate({ search: { id: p.id }, replace: true })} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3.5 text-start shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{p.name}</p>
              <p className="text-xs text-muted-foreground">{t("الرصيد:")} {formatQty(p.qty)} {p.unit}</p>
            </div>
            <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
          </button>
        ))}
        {hasMore(list.length, visible) && (
          <Button variant="outline" className="w-full" onClick={() => setVisible((n) => nextWindow(n, list.length))}>
            {t("اعرض {n} كمان", { n: String(Math.min(LIST_PAGE, list.length - visible)) })}
          </Button>
        )}
        {list.length === 0 && (productsMissing ? <NotLoadedState what={t("الأصناف")} queryKey={["products"]} /> : <EmptyState>{t("مفيش أصناف")}</EmptyState>)}
      </div>
    </div>
  );
}

function Mini({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-sm font-bold ${cls}`}>{value}</p>
    </div>
  );
}
