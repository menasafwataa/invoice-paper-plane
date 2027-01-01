import { unitOf, unitSuffix } from "@/lib/units";
import { useEffect } from "react";
import { stagnantState } from "@/lib/stagnant-gate";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { figuresState } from "@/lib/report-figures-gate";
import { shopName } from "@/lib/share";
import { memberLabel } from "@/lib/member-name";
import { noteMemorySample } from "@/lib/memory-trim";
import { countsAsDocument, totalSideWord } from "@/lib/accounting";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Banknote, ChevronLeft, Copy, FileDown, FileText, HandCoins, Hourglass, Landmark, Lock, MessageCircle, PackageX, Printer, Share2, TrendingDown, TrendingUp, Trophy, Truck, Undo2, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { expensesQuery, invoicesByIdsQuery, invoicesQuery, invoicesWithLinesSinceQuery, partiesQuery, paymentsQuery, productsQuery, settingsQuery, stockQuery, targetsQuery, teamQuery, warehousesQuery, withLinesFromHeaders } from "@/lib/data";
import { Money, ProfitMoney, moneyTone, profitTone } from "@/components/app/Money";
import { supabase } from "@/integrations/supabase/client";
import { applyQueuedInvoiceWrites, applyQueuedPaymentWrites, useExpensesWithPending, useLocalPendingPayments, usePendingPayments, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { useNotLoaded } from "@/lib/offline-status";
import { readLinesMirror } from "@/lib/offline-cache";
import { moneyListsOnDevice } from "@/lib/paper-account";
import { agingBuckets, buildReport, directionOf, inRange, invoiceDiscountOf, purchasesInRange, reportFromIso, type ReportRange,
  salesInMonth,
  salesOnDay, balanceTone } from "@/lib/accounting";
import { cairoDay, cairoMonth, firstOfMonth } from "@/lib/cairo-time";
import { profitIsUnknown, profitRanking, unknownProfitLines } from "@/lib/profit-rank";
import { rateText, repPerformance, type RepPerformance } from "@/lib/rep-performance";
import { capabilities, roleOf } from "@/lib/permissions";
import { formatMoney, moneyWithCurrency, currencyOf, formatDate, formatQty, round2, arabicCount } from "@/lib/format";
import { EMPTY_SETTINGS, type Invoice, type Payment } from "@/lib/types";
import { copyToClipboard, logoSrc, openWhatsapp, reportHtml, reportShareAction, sharePdf, shareText } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ExportXlsx } from "@/components/app/ExportXlsx";
import { PageHeader } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";
import { LockedFeature } from "@/components/app/LockedFeature";
import { useBranchView } from "@/lib/branch-view";
import { branchScopeText, filterByBranch, stockByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { AllPeriodsNote } from "@/components/app/AllPeriodsNote";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";
import { useDenied } from "@/components/app/NotAllowed";
import { isLocalOnly } from "@/lib/local-only";
import { openingForPaper } from "@/lib/paper-account";
import { pendingOpeningsNow } from "@/lib/pending-opening";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "التقارير — المندوب" },
      { name: "description", content: "تقارير المبيعات والمرتجعات والمشتريات والمصروفات والأرباح لليوم والشهر." },
      { property: "og:title", content: "التقارير — المندوب" },
      { property: "og:description", content: "تقارير المبيعات والأرباح والمصروفات." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // مينا (١٧ ديسمبر): «شاشة التقارير واقفة على سبينر ومش بتفتح».
  // الـloader ده كان بيستنى ٥ قراءات قبل ما الشاشة ترسم أي حاجة، وكل واحدة ليها مهلة الشبكة —
  // يعني التنقل نفسه كان بيتقفل. دلوقتي التنقل بيفتح فورًا، والقراءات بتبدأ في الخلفية والشاشة
  // بترسم من النسخة اللي على الجهاز، واللي مش موجود بيبان في مكانه «لسه ما نزلش».
  loader: ({ context: { queryClient: qc } }) => {
    // الخمس قراءات أنواعها مختلفة، و`ensureQueryData` جنريك فمش بيقبل قايمة مختلطة زي ما هي.
    // التحويل هنا شكلي بحت: كل واحدة بتتنفّذ زي ما هي، والفرق إن الشاشة ما بتستناش.
    const warm = [
      invoicesWithLinesSinceQuery(reportFromIso("month")),
      expensesQuery(),
      productsQuery(),
      settingsQuery(),
      paymentsQuery(),
    ];
    for (const q of warm) {
      void qc.ensureQueryData(q as never).catch(() => undefined);
    }
  },
  component: Reports,
});

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * التقارير: صلاحية «التقارير».
 */
function Reports() {
  const denied = useDenied("reports", "التقارير");
  if (denied) return denied;
  return <ReportsBody />;
}

function ReportsBody() {
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("month"));
  // Sales and purchases are two reports, not one mixed sheet: he asked for them apart.
  const [reportKind, setReportKind] = useState<"sales" | "purchases">("sales");
  // The report that was copied to the clipboard, shown when the device cannot open a share sheet.
  const [sharePreview, setSharePreview] = useState<string | null>(null);
  /** النص ده اتنسخ فعلًا؟ الفرق بين «اتنسخ» و«النسخ مرفوض» هو كلام الحوار. */
  const [shareCopied, setShareCopied] = useState(false);
  const shareTextRef = useRef<HTMLTextAreaElement | null>(null);
  const win = periodWindow(period);
  // Everything but «الكل» is a chosen window; the report reads the window, not a preset name.
  const range: ReportRange = win ? "custom" : "all";
  const periodLabel = periodLabelOf(period);
  // Only the period on screen, with its lines: this used to download every invoice and every
  // line ever written (67k rows) and then filter it down to one month on the phone.
  /**
   * **قمة الذاكرة على شاشة التقارير** (٢٠ ديسمبر ٢٠٢٦، مينا: «بقلب في أي حاجة… وخاصة في التقارير»).
   * التقارير بتجمع فواتير وبنود كتير مرة واحدة، والقفلة بتحصل عند **قمة** لحظية مش عند المتوسط.
   * بنسجّل القمة كل ثانيتين طول ما الشاشة مفتوحة، وبتظهر في سجل التشغيل مع أي «بداية» بعدها.
   */
  useEffect(() => {
    noteMemorySample();
    const timer = setInterval(() => noteMemorySample(), 2_000);
    return () => clearInterval(timer);
  }, []);

  /**
   * **مصدر واحد لـ«مين الفواتير الموجودة»** (٢٧ ديسمبر ٢٠٢٧، قراءة الفرق بين القايمتين).
   *
   * الرؤوس من نفس قايمة الرئيسية وشاشة الفواتير (`invoicesQuery`: اتحاد مخازن الجهاز + صفوف
   * المستندات + الطابور)، والمرآة/السيرفر للبنود بس. قبل كده العضوية كانت من المرآة وحدها — وهي
   * بتتكتب من رد السيرفر — فصف على الجهاز ما رجعش من السيرفر (المستورد) كان يغيب عن التقرير
   * ويظهر في الفواتير، ورد مقصوص كان يتخزن كأنه مغطّي الفترة.
   */
  const reportFrom = reportFromIso(range, new Date(), win);
  const { data: headerInvoices = [] } = useQuery(invoicesQuery());
  const { data: linesRows = [] } = useQuery(invoicesWithLinesSinceQuery(reportFrom));
  const savedInvoices = useMemo(
    () => withLinesFromHeaders(headerInvoices, linesRows, reportFrom),
    [headerInvoices, linesRows, reportFrom],
  );
  // A sale made with no signal is still today's sale: the report counts it before it is sent,
  // exactly as the invoices list already shows it.
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  // The queue is part of the report, the same way it is part of the profits screen.
  // An owner or manager in one branch sees that branch's report: invoices, vouchers and expenses are
  // narrowed the same way, so the figures on the screen cannot be about two different scopes.
  const branchView = useBranchView();
  // التعديل اللي على الجهاز بيدخل التقرير زي الفاتورة الجديدة: الرقم اللي على الشاشة هو اللي
  // هيتطبع واللي هيتحاسب عليه.
  const allInvoices = useMemo(
    () => filterByBranch(applyQueuedInvoiceWrites(savedInvoices, queue, writes), branchView),
    [savedInvoices, queue, writes, branchView],
  );
  const scopeLine = branchScopeText(branchView);
  const isPurchaseReport = reportKind === "purchases";
  // Each report sees only its own side of the ledger, so no figure on it is mixed with the other.
  const invoices = useMemo(
    () =>
      allInvoices.filter((i) =>
        isPurchaseReport
          ? i.invoice_type === "purchase" || i.invoice_type === "purchase_return"
          : i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale" || i.invoice_type === "sale_return",
      ),
    [allInvoices, isPurchaseReport],
  );
  // **المصروفات من نفس مصدر شاشة المصروفات** (٢٣ ديسمبر ٢٠٢٦، ٣٢٣): القراءة الخام بتشوف اللي نزل من
  // السيرفر بس، فمصروف اتسجل على الجهاز كان بيدي ٠ هنا ورقمه على شاشته — و«صافي الربح» بيتحسب عليه.
  const allExpenses = useExpensesWithPending();
  const expenses = useMemo(() => filterByBranch(allExpenses, branchView), [allExpenses, branchView]);
  const { data: products = [] } = useQuery(productsQuery());
  const { data: settings = EMPTY_SETTINGS } = useQuery(settingsQuery());
  const { data: allPayments = [] } = useQuery(paymentsQuery());
  /**
   * **كل سند على الجهاز يدخل في الحساب** (٢٤ ديسمبر ٢٠٢٦، ٣٤٥): «إجمالي المحصّل من العملاء» فضل ٣٠
   * بعد مرتجع كاش ١٥، لأن التقرير كان بيقرا قايمة السندات العامة بس — وسند الصرف اللي رجّع الفلوس
   * مكتوب على الجهاز. نفس مصدر كشف الحساب: القايمة + سندات الطابور + سندات الجهاز، بمعرّف واحد.
   */
  const queuedPayments = usePendingPayments();
  const localPayments = useLocalPendingPayments();
  /**
   * **السند المحذوف مش في التقرير** (٢٥ ديسمبر ٢٠٢٦، vc284): «مدفوعات للموردين ٢,٢٠٠» والصح ٢٬٠٠٠ —
   * ٤ سندات صرف تجربة (٤ × ٥٠) اتحذفوا وفضلوا محسوبين. الحذف بيتم في الطابور، والتقرير كان بيجمع
   * القايمة + سندات الطابور من غير ما يطبّق الحذف. الطابور هو الحقيقة، والحذف بيتطبّق على كل قارئ.
   */
  // `writes` فوق في نفس الكومبوننت — بنعيد استخدامه، مش تعريف تاني.
  const deletedPaymentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of writes) {
      if (w.op !== "payment_delete") continue;
      const id = String((w.args as { id?: unknown }).id ?? "");
      if (id) ids.add(id);
    }
    return ids;
  }, [writes]);
  const payments = useMemo(() => {
    const all = [...allPayments, ...queuedPayments, ...localPayments]
      .filter((p, i, rows) => rows.findIndex((x) => x.id === p.id) === i)
      .filter((p) => !deletedPaymentIds.has(String(p.id)));
    return filterByBranch(all, branchView);
  }, [allPayments, queuedPayments, localPayments, branchView, deletedPaymentIds]);
  /**
   * «دلوقتي» بتتقري مرة عند فتح الشاشة، وده كمان بيخلي الحدود (اليوم/الشهر) ثابتة والشاشة مفتوحة.
   */
  const now = useMemo(() => new Date(), []);
  /**
   * «مدفوعات للموردين» = **الفلوس اللي خرجت للموردين**، والمرتجع من مورد ليه سطره.
   *
   * `r.supplierPaid` صافي (١٠٠٠ مدفوع − ٢٠٠ مرتجع = ٨٠٠)، وشاشة السندات اللي الكارت بيفتحها
   * بتقول «صرف ١٠٠٠» و«مرتجع من موردين ٢٠٠» — رقمين لنفس الحاجة على شاشتين (مراجعة ١٩ ديسمبر
   * ٢٠٢٦). الحساب هنا بنفس قاعدة الشاشة: بالاتجاه (`directionOf`)، والطرف مورد.
   */
  const supplierMoney = useMemo(() => {
    let paid = 0;
    let back = 0;
    // **المدفوع مع فاتورة الشراء نفسه** (٢٠ ديسمبر ٢٠٢٦): كان سندات الصرف بس، فشراء نقدي مدفوع كامل
    // كان يطلع «مدفوعات للموردين ٠». نفس قاعدة جانب العملاء (paid_amount + السندات).
    for (const inv of invoices) {
      if (inv.invoice_type !== "purchase" && inv.invoice_type !== "purchase_return") continue;
      if (!inRange(inv.created_at, range, now, win)) continue;
      const amount = Number(inv.paid_amount) || 0;
      if (inv.invoice_type === "purchase") paid += amount;
      // المرتجع: المدفوع عليه صفر دايمًا، والكاش اللي رجع من المورد في `refund_cash`.
      else back += amount + (Number(inv.refund_cash) || 0);
    }
    for (const p of payments) {
      if (p.party_type !== "supplier") continue;
      if (!inRange(p.created_at, range, now, win)) continue;
      const amount = Number(p.amount) || 0;
      if (directionOf(p) === "out") paid += amount;
      else back += amount;
    }
    return { paid: Math.round(paid * 100) / 100, back: Math.round(back * 100) / 100 };
  }, [payments, invoices, range, now, win]);
  // «آجل مستحق» على الكارت لازم يقول نفس رقم شاشة التحصيلات، والكارت بيفتح الشاشة دي. الرقم القديم
  // (آجل الفترة من غير رصيد افتتاحي ومن غير مرتجعات) كان بيطلع ٧٠٠ والشاشة بتقول ٩٠٠.
  const { data: customers = [] } = useQuery(partiesQuery("customers"));
  // «آجل مستحق» بيتحسب على الجهاز من الفواتير والسندات، زي شاشة التحصيلات بالحرف. كان بياخد رقم
  // السيرفر (`party_aging`) لما يكون كامل، وده كان بيفتح باب رقمين لنفس الحاجة: صف قديم على السيرفر
  // ضد مستندات على الجهاز. دلوقتي المستندات هي المصدر، والسيرفر فضل نسخة احتياطية لباقي العملاء.
  const owedInvoices = useQuery(invoicesQuery());
  const owedPayments = useQuery(paymentsQuery());
  /**
   * «آجل مستحق» **لكل الشركة، مش للفرع المختار**.
   *
   * الشاشة اللي الكارت بيفتحها (التحصيلات) شركة كلها بقرار: رصيد العميل واحد في كل فرع. الكارت
   * كان بيفلتر بالفرع، فشركة بفرعين كانت تقرا ٨٩١ على الكارت و٩٩١ على الشاشة اللي بيفتحها —
   * رقمين لنفس الحاجة. دلوقتي الكارت والشاشة من نفس المستندات ونفس النطاق (١٩ ديسمبر ٢٠٢٦).
   */
  /**
   * **الرصيد الافتتاحي المعدّل على الجهاز داخل في أعمار الديون** (٣٠ ديسمبر ٢٠٢٦): الحلقة كانت
   * بتمرّر `p.opening_balance` الخام، وكل شاشة تانية (`index.tsx:468`, `invoice.$id`) بتمرّر
   * `displayedBalance`/`openingForPaper` مع `pendingOpeningsNow()`. يعني رصيد افتتاحي صحّحه المستخدم
   * ولسه في الطابور ما كانش يوصل للتقرير — وده رقم فلوس بيتصرف عليه.
   */
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  const owedNow = useMemo(() => {
    const inv = applyQueuedInvoiceWrites(owedInvoices.data ?? [], queue, writes);
    // السند اللي على الجهاز مرة واحدة بالـid (كان بيتحسب مرتين: نسخة الجهاز + الطابور).
    const pay = applyQueuedPaymentWrites(owedPayments.data ?? [], writes);
    /**
     * **فهرسة مرة واحدة، زي شاشة التحصيلات بالحرف.**
     *
     * `owedTotal` كانت بتنادي `agingBuckets` لكل عميل على **كل** مستندات الشركة: ١٠٠٠ عميل ×
     * ٢٤٠٠ مستند = لفّة كاملة لكل عميل، والكارت كان بياخد ٧٨ مللي مقابل ٤ للباقي (مراجعة ١٩
     * ديسمبر ٢٠٢٦). نفس الدالة، نفس الرقم، بس كل عميل بيشوف مستنداته هو.
     */
    const invByParty = new Map<string, Invoice[]>();
    for (const i of inv) {
      if (!i.party_id) continue;
      const list = invByParty.get(i.party_id);
      if (list) list.push(i);
      else invByParty.set(i.party_id, [i]);
    }
    const payByParty = new Map<string, Payment[]>();
    for (const p of pay) {
      if (!p.party_id) continue;
      const list = payByParty.get(p.party_id);
      if (list) list.push(p);
      else payByParty.set(p.party_id, [p]);
    }
    // **التفصيل بدل رقم واحد** (٢٠ ديسمبر ٢٠٢٦): عميل دفع زيادة بيطلع «دائن»، ورقم واحد صافي
    // بيخلّي التقارير والرئيسية يقولوا رقمين مختلفين لنفس السؤال. بنعرض إجمالي الآجل · أرصدة دائنة ·
    // الصافي، فمفيش رقم يخالف رقم ومينا يشوف المعنى بنفسه.
    let owed = 0;
    let credit = 0;
    for (const p of customers) {
      const b = agingBuckets(p.id, openingForPaper(p.opening_balance, pendingOpenings.get(p.id)), invByParty.get(p.id) ?? [], payByParty.get(p.id) ?? [], "customer");
      owed += Math.max(b.owed, 0);
      credit += Math.max(b.credit, 0);
    }
    return { owed: round2(owed), credit: round2(credit), net: round2(owed - credit) };
  }, [customers, queue, writes, owedInvoices.data, owedPayments.data, pendingOpenings]);
  // الأرباح لكل صنف ولكل عميل ميزة مدفوعة، والكروت بتفضل في مكانها مقفولة — مش مخفية.
  const profitUnlocked = featureUnlocked("advancedReports");
  const { data: teamData } = useQuery(teamQuery());
  const team = teamData ?? null;
  const { data: targets } = useQuery(targetsQuery());
  // A list the phone never downloaded answers with nothing, and nothing reads as a zero on this
  // screen: «التحصيلات» and «المصروفات» showed 0 in a busy month beside invoice figures that were
  // right. The two lists that feed those tiles say when they are missing.
  // نفس قاعدة شاشة المصروفات: «ناقصة» معناها مفيش حاجة على الجهاز خالص، مش إن النسخة المنزّلة فاضية.
  const expensesMissing = useNotLoaded("expenses") && allExpenses.length === 0;
  // الأصناف كمان: من غيرها أرقام الأرباح والكميات ناقصة — والسطر بيقول كده بدل ما تبقى أصفار.
  const productsMissing = useNotLoaded("products");
  // وقايمة العملاء: «آجل مستحق» بيتحسب على الأطراف، فمن غيرها الرقم ناقص.
  const partiesMissing = useNotLoaded("customers");
  const paymentsMissing = useNotLoaded("payments");
  // «آجل مستحق» بيتحسب على الجهاز لما السيرفر ما يغطيش كل الأطراف: لو الفواتير أو السندات نفسها
  // مش محمّلة، `owedTotal` بيجمع من [] ويطلع رقم أقل من الحقيقي. الرقم بيبقى «غير متاح».
  const invoicesMissing = useNotLoaded("invoices");
  // والأطراف كمان: «آجل مستحق» بيتجمع على العملاء، فمن غيرهم الرقم ناقص حتى لو الفواتير والسندات موجودة.
  const owedListsMissing =
    partiesMissing ||
    !moneyListsOnDevice({
      invoicesLoaded: !invoicesMissing,
      paymentsLoaded: !paymentsMissing,
      invoicesData: owedInvoices.data,
      paymentsData: owedPayments.data,
    });
  // **الفواتير جزء من الشرط**: من غيرها المبيعات والمرتجعات وصافي البيع والأرباح كلهم أصفار —
  // والشاشة كانت بتعرضهم كده بلا تحذير، والورق والواتساب كمان. أي قايمة ناقصة اسمها بيتقال.
  /**
   * **في الوضع المحلي مفيش «قايمة ناقصة»** (٢٥ ديسمبر ٢٠٢٦، مينا: «في برنامج محلي بالكامل ده مش صح»).
   * البرنامج المحلي كل حاجة فيه على الجهاز، فالشاشة كانت بتقول «المصروفات مش محمّلة — الأرقام ناقصة»
   * على أرقام هي أصح أرقام عنده. التحذير بيفضل بس في وضع المزامنة، اللي فيه فعلاً قراءة من السيرفر.
   */
  const missingLists = isLocalOnly() ? [] : [
    invoicesMissing ? t("الفواتير") : "",
    paymentsMissing ? t("المدفوعات") : "",
    expensesMissing ? t("المصروفات") : "",
    productsMissing ? t("الأصناف") : "",
    partiesMissing ? t("العملاء") : "",
  ].filter(Boolean) as string[];
  /**
   * **مفيش صفر قبل البيانات** (٢٧ ديسمبر ٢٠٢٦): التقرير كان بيفتح على «0 — 0 فاتورة» ٨ ثواني.
   * `figuresState` بتفرّق بين «ناقصة» و«بيتحمّل» و«جاهز».
   */
  /**
   * **١٢ فاتورة بإجمالي صفر أو سالب مش مستندات** (٢٨ ديسمبر ٢٠٢٦، قياس المراجع: ق-57674 −4,352 ·
   * ق-53789 −3,455). أثرها على الرصيد صفر، لكن التقارير كانت بتعدّها وتفتحها في القوايم. القاعدة
   * واحدة ومكتوبة في `countsAsDocument` — والتقارير بتستعملها بدل عدّ خام.
   */
  const documents = useMemo(() => invoices.filter((i) => countsAsDocument(i as { total?: number | null })), [invoices]);
  const zeroDocsCount = invoices.length - documents.length;
  const figures = figuresState({
    invoiceRows: documents.length,
    invoicesMissing,
    localOnly: isLocalOnly(),
    settled: savedInvoices.length > 0,
  });
  const figuresIncomplete = missingLists.length > 0 || figures === "pending";
  /**
   * **الفاتورة اللي بنودها مش على الجهاز ما تسقطش من الرقم، وبتتقال** (٢٧ ديسمبر ٢٠٢٦): الإجمالي
   * بيتجمع من رأس الفاتورة (`invoice.total`)، والسطر ده بيقول للمستخدم إن فيه فواتير بنودها ناقصة
   * بدل ما يشوف رقم أقل من الرئيسية ويسكت.
   */
  const noLinesCount = documents.filter((i) => (i.invoice_items ?? []).length === 0).length;
  /**
   * **البنود مش على الجهاز = الأرقام المبنية على البنود ناقصة** (٢٨ ديسمبر ٢٠٢٦): ٢١٠ فاتورة بلا
   * بنود، فالأرباح وترتيب الأصناف بيحسبوا من جزء من الدفتر ورأس الفاتورة بيحسب من كله. السطر ده
   * بيقول التغطية صريحة، وبيفرّق بين الرقمين.
   */
  const linesCoverage =
    documents.length > 0
      ? t("الأرقام المبنية على البنود: {n} فاتورة من {all}", {
          n: String(documents.length - noLinesCount),
          all: String(documents.length),
        })
      : "";
  const noLinesNote =
    noLinesCount > 0 ? t("{n} فاتورة بنودها مش على الجهاز — الإجمالي محسوب من رأس الفاتورة", { n: String(noLinesCount) }) : "";
  const zeroDocsNote =
    zeroDocsCount > 0 ? t("{n} فاتورة بإجمالي صفر أو أقل — مش بتتعدّ مستند", { n: String(zeroDocsCount) }) : "";
  const incompleteNote = [figuresIncomplete ? t("{v0} مش محمّلة على الجهاز — الأرقام ناقصة", { v0: missingLists.join("، ") }) : "", noLinesNote, zeroDocsNote, linesCoverage]
    .filter(Boolean)
    .join(" · ");
  // The month the target is measured on is the Cairo month, the same one the database counts in.
  const monthKey = cairoMonth(now);
  /**
   * هدف الشهر والعمولة وأفضل مندوب وأفضل صنف **بتاعة الشهر**، مش بتاعة الفترة اللي على الشاشة.
   *
   * كانوا بيتحسبوا من `invoices`، وهي مفلترة على الفترة المختارة: اختيار «يوم» كان بيخلّي مبيعات
   * الشهر ٣٠ ج بدل ٤٨٤ ج، والعمولة وأفضل مندوب وأفضل صنف بيتحسبوا من نفس اليوم. الشهر بيتقرا من
   * قايمة الشهر نفسها (نفس استعلام الشاشة، بنفس فلتر الفرع والطابور)، والفترة تفضل للتقارير بس.
   */
  // نفس القاعدة على قايمة الشهر: العضوية من `invoicesQuery`، والبنود من استعلام الشهر.
  const monthFrom = reportFromIso("month", now);
  const { data: monthLines = [] } = useQuery(invoicesWithLinesSinceQuery(monthFrom));
  const monthSavedInvoices = useMemo(
    () => withLinesFromHeaders(headerInvoices, monthLines, monthFrom),
    [headerInvoices, monthLines, monthFrom],
  );

  const monthInvoices = useMemo(
    () => filterByBranch(applyQueuedInvoiceWrites(monthSavedInvoices, queue, writes), branchView),
    [monthSavedInvoices, queue, writes, branchView],
  );
  // The same rule as the home screen and the sales card: net of returns, Cairo month, one helper.
  const salesOf = (uid: string) => salesInMonth(monthInvoices, monthKey, uid);
  const [note, setNote] = useState("");
  // Expenses are the shop's costs, not part of what he bought from suppliers: the purchases report
  // counts only the invoices themselves.
  // A return dated in this period can point at a sale dated before it; that sale is fetched so the
  // discount share the return earns back is not lost.
  const refIds = useMemo(() => {
    const have = new Set(allInvoices.map((i) => i.id));
    const ids = new Set<string>();
    for (const i of allInvoices) {
      const ref = i.ref_invoice_id;
      if (i.invoice_type === "sale_return" && ref && !have.has(ref)) ids.add(ref);
    }
    return [...ids].sort();
  }, [allInvoices]);
  const { data: refInvoices = [] } = useQuery(invoicesByIdsQuery(refIds));
  /**
   * التقرير بيتحسب مرة لكل تغيير في مدخلاته، مش في كل رندر.
   *
   * `buildReport` بتمشي على كل الفواتير وبنودها (١٠ آلاف فاتورة و٦٠ ألف بند عند مينا): من غير
   * memo كل ضغطة على فلتر أو تاب كانت بتعيد الحساب كله.
   */
  const r = useMemo(
    () => buildReport(invoices, isPurchaseReport ? [] : expenses, products, range, now, payments, win, refInvoices, allInvoices),
    // **`allInvoices` في الاعتماديات** (٣٠ ديسمبر ٢٠٢٦): كانت ناقصة، فلو قايمة كل المستندات وصلت بعد
    // أول رسم، `supplierPaid` يفضل على رقمه الأول. نفس الميمو، نفس الإصلاح.
    // `invoiceCosts.data` كانت في القايمة قبل تعريف `invoiceCosts` (سطر ٩٦٧) — tsc رفضها.
    [invoices, isPurchaseReport, expenses, products, range, now, payments, win, refInvoices, allInvoices],
  );
  const netSales = r.sales - r.returns;
  // المشتريات بتتحسب من كل الفواتير، مش من المفلتر: تاب المبيعات بيعرض البلاطة، ولازم تقول الرقم
  // الحقيقي بدل صفر دايمًا (فاتورة الشراء مش من عالم تاب المبيعات).
  // نفس `buildReport` اللي بيحسب المشتريات، بدل صيغة تانية مكتوبة هنا: الصيغة المكرّرة بتتفرّق
  // عن الأصل أول ما القاعدة تتغيّر في مكان واحد. الفواتير كلها بتتمرّر (مش المفلترة على المبيعات)
  // لأن تاب المبيعات لازم يقول رقم المشتريات الحقيقي، والفلتر بتاع التاب مش بيشملها.
  const allPurchases = useMemo(
    () => purchasesInRange(allInvoices, range, now, win),
    [allInvoices, range, now, win],
  );
  const purchasesShown = isPurchaseReport ? r.purchases : allPurchases;
  // The count has to be the documents its own link opens: شراء + مرتجع شراء. It used to count the
  // purchase invoices alone while the link opened both, so «٧ فواتير» opened a list of ٩.
  // **مفلتر بنفس الفترة** زي `r.count`: كان بيعد كل مستندات الشراء من أول يوم والمبلغ جنبه مفلتر،
  // واللينك تحته بيفتح القايمة مفلترة (٢٥ مستند مقابل ٣ في المبلغ) — والرقم بيتكتب في ملخص
  // الواتساب كمان (١٨ ديسمبر ٢٠٢٦).
  const purchaseCount = documents.filter(
    (i) => (i.invoice_type === "purchase" || i.invoice_type === "purchase_return") && inRange(i.created_at, range, now, win),
  ).length;
  // مرتجع الشراء من نفس دالة التقرير (نفس فلتر الفترة) — مش حساب تاني في الشاشة.
  const purchaseReturns = r.purchaseReturns;

  // Most profitable product and invoice in the chosen period. The ranking lives in one place
  // (profitRanking): the same window and the same line math the lists behind these cards use,
  // so a card can never disagree with the list it opens.
  // The card ranks the same documents the list behind it ranks: the period's invoices plus the
  // sales a return points at, so a return's discount share is not lost between the two screens.
  const rank = useMemo(() => profitRanking([...invoices, ...refInvoices], products, range, win), [invoices, products, range, win, refInvoices]);
  // `profitRanking` بترجع null للمستخدم المجاني (القفل جوه الدالة نفسها)، فالكروت بتقرا بأمان.
  const top = { item: rank?.items[0], invoice: rank?.invoices[0] };
  // The card carries its own period to the list, so the list adds up to the number on the card.
  const rankSearch = win ? { from: win.from, to: win.to } : { range: "all" as const };
  // A period with sales but no costs has no profit to rank: the cards say so and open the list of
  // the items whose price is missing, instead of showing a zero that looks like a real answer.
  const unknownItems = rank ? unknownProfitLines(rank, "item") : 0;
  const unknownInvoices = rank ? unknownProfitLines(rank, "invoice") : 0;
  const uncostedSearch = win ? { from: win.from, to: win.to } : { range: "all" as const };

  // The printed sheet says what the screen says: one side of the ledger, never both.
  const docRows: Array<[string, string]> = isPurchaseReport
    ? [
        [t("المشتريات (بعد مرتجع الشراء)"), `${moneyWithCurrency(r.purchases, settings)}`],
        [t("مرتجع الشراء"), `${moneyWithCurrency(purchaseReturns, settings)}`],
        [t("عدد مستندات الشراء"), String(purchaseCount)],
        [t("مدفوعات للموردين"), `${moneyWithCurrency(r.supplierPaid, settings)}`],
        ...(supplierMoney.back > 0 ? [[t("مرتجع من موردين"), `${moneyWithCurrency(supplierMoney.back, settings)}`] as [string, string]] : []),
      ]
    : [];
  const reportDoc = () =>
    reportHtml(shopName(settings), periodLabel, figuresOf(), currencyOf(settings), logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
      [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "));

  /**
   * **زرار «مشاركة» ما يقفش ساكت** (٢٧ ديسمبر ٢٠٢٦، عيب #١٤: على متصفح مفيهوش `navigator.share` الزرار
   * ما كانش بيعمل حاجة — لا نافذة ولا توست والحافظة فاضية).
   *
   * المسار بقى واحد ومفهوم: مشاركة نظام لو موجودة، وإلا نسخ، وإلا الحوار بيفتح بالنص نفسه مع «نسخ»
   * و«تنزيل PDF». ولو بناء النص نفسه وقع (حاجة في البيانات)، الشاشة بتنزّل PDF وتقول إن ده اللي حصل —
   * مش تسكت.
   */
  const shareReport = async () => {
    let body: string;
    try {
      body = text();
    } catch {
      toast.error(t("تعذر تجهيز نص التقرير — بننزّل الـPDF بدلًا منه"));
      await pdf();
      return;
    }
    let result: Awaited<ReturnType<typeof shareText>>;
    try {
      result = await shareText(body);
    } catch {
      result = "failed";
    }
    const action = reportShareAction(result);
    if (action === "shared") return;
    if (action === "cancelled") {
      toast.info(t("اتقفلت نافذة المشاركة — التقرير زي ما هو، تقدر تنزّله PDF أو تبعته واتساب"));
      return;
    }
    setShareCopied(result === "copied");
    setSharePreview(body);
  };

  const pdf = async () => {
    try {
      const { result } = await sharePdf(reportDoc(), `${t("تقرير")}-${cairoDay(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  const text = () => {
    const period = periodLabel;
    if (isPurchaseReport) {
      return (
        t("تقرير مشتريات {period} — {store_name}\n------------------------\n", { period, store_name: settings.store_name }) +
        // Same words and same numbers as the printed sheet: «المشتريات (بعد مرتجع الشراء)» is the net
        // one. The text used to call the gross figure «المشتريات» while the PDF called the net one
        // that, so the two exports of one report named two different numbers the same thing.
        t("المشتريات (بعد مرتجع الشراء): {v0}\nمرتجع الشراء: {v1}\n", { v0: moneyWithCurrency(r.purchases, settings), v1: moneyWithCurrency(purchaseReturns, settings) }) +
        t("عدد مستندات الشراء: {n}\nمدفوعات للموردين: {v0}", { n: purchaseCount, v0: moneyWithCurrency(r.supplierPaid, settings) }) +
        (supplierMoney.back > 0 ? t("\nمرتجع من موردين: {v0}", { v0: moneyWithCurrency(supplierMoney.back, settings) }) : "") +
        (scopeLine ? `\n${scopeLine}` : "") +
        (incompleteNote ? `\n${incompleteNote}` : "") +
        (note.trim() ? `\n${t("ملاحظة:")} ${note.trim()}` : "")
      );
    }
    return (
      t("تقرير {period} — {store_name}\n------------------------\n", { period: period, store_name: settings.store_name }) +
      t("المبيعات قبل الخصم: {v0}\nخصم البنود: {v1}\nمنها عروض الكميات: {v2}\nخصم الفاتورة: {v3}\nمصاريف إضافية: {v4}\n", { v0: moneyWithCurrency(r.grossSales, settings), v1: moneyWithCurrency(r.lineDiscounts, settings), v2: moneyWithCurrency(r.promoDiscounts, settings), v3: moneyWithCurrency(r.discounts, settings), v4: moneyWithCurrency(r.extras, settings) }) +
      (r.bonusValue > 0 ? t("بونص مجاني (بقيمة البيع): {v0}\n", { v0: moneyWithCurrency(r.bonusValue, settings) }) : "") +
      t("بيع: {v0}\nمرتجع: {v1}\nصافي البيع: {v2}\n", { v0: moneyWithCurrency(r.sales, settings), v1: moneyWithCurrency(r.returns, settings), v2: moneyWithCurrency(netSales, settings) }) +
      // **الضريبة جزء من اللي اتحصّل مش دخل** (٢٠ ديسمبر ٢٠٢٦): السطر ده تحت صافي البيع بيقولها صريح.
      (Math.abs(r.tax) > 0.005 ? t("منها ضريبة: {v0}\n", { v0: moneyWithCurrency(r.tax, settings) }) : "") +
      t("صافي المشتريات: {v0}\nالمصروفات: {v1}\n", { v0: moneyWithCurrency(r.purchases, settings), v1: moneyWithCurrency(r.expenses, settings) }) +
      t("سندات قبض من العملاء: {v0}\nمدفوعات للموردين: {v1}\n", { v0: moneyWithCurrency(r.collections, settings), v1: moneyWithCurrency(r.supplierPaid, settings) }) +
      t("الربح الإجمالي: {v0}\nصافي الربح: {v1}\nعدد فواتير البيع: {count}", {
        v0: profitIsUnknown(r.grossProfit, r.uncostedLines)
          ? t("مش معروف — {n} من غير تكلفة", { n: arabicCount(r.uncostedLines, "بند", "بندين", "بنود") })
          : moneyWithCurrency(r.grossProfit, settings),
        v1: profitIsUnknown(r.netProfit, r.uncostedLines)
          ? t("مش معروف — {n} من غير تكلفة", { n: arabicCount(r.uncostedLines, "بند", "بندين", "بنود") })
          : moneyWithCurrency(r.netProfit, settings),
        count: r.count,
      }) +
      (r.uncostedLines > 0 ? t("\n{n} من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0})", { n: arabicCount(r.uncostedLines, "بند", "بندين", "بنود"), v0: moneyWithCurrency(r.uncostedSales, settings) }) : "") +
      (scopeLine ? `\n${scopeLine}` : "") +
        (incompleteNote ? `\n${incompleteNote}` : "") +
      (note.trim() ? `\n${t("ملاحظة:")} ${note.trim()}` : "")
    );
  };

  // Every number here opens the list it was built from, on the same days.
  const inv = (types: string): { to: "/invoices"; search: { types?: string | undefined; from?: string | undefined; to?: string | undefined } } => ({
    to: "/invoices",
    search: { types, ...(win ? { from: win.from, to: win.to } : {}) },
  });
  const sales = inv("cash_sale,credit_sale");
  const purchases = inv("purchase,purchase_return");
  /**
   * كارت السندات بيفتح الشاشة **بنفس الفترة اللي عدّها**: كان بيفتحها على الشهر الحالي مهما كانت
   * الفترة المختارة، فالرقم اللي على الكارت ما كانش رقم القايمة اللي فتحها (١٩ ديسمبر ٢٠٢٦).
   */
  const vouchers = (side: "in" | "out"): MetricLink => ({ to: "/payments", search: { side, ...(win ? { from: win.from, to: win.to } : {}) } });
  const metrics: Array<{ label: string; value: number | null; icon: LucideIcon; cls: string; link: MetricLink; hint?: string | undefined }> = [
    { label: t("بيع"), value: r.sales, icon: TrendingUp, cls: "text-success", link: sales },
    { label: t("قبل الخصم (بأسعار الأصناف)"), value: r.grossSales, icon: TrendingUp, cls: "text-info", link: sales },
    { label: t("خصم البنود"), value: r.lineDiscounts, icon: TrendingDown, cls: "text-warning-deep", link: sales },
    { label: t("منه: عروض الكميات"), value: r.promoDiscounts, icon: TrendingDown, cls: "text-warning-deep", link: sales },
    { label: t("بونص مجاني (بقيمة البيع)"), value: r.bonusValue, icon: TrendingDown, cls: "text-warning-deep", link: sales },
    { label: t("خصم الفاتورة"), value: r.discounts, icon: TrendingDown, cls: "text-warning-deep", link: sales },
    { label: t("مصاريف إضافية"), value: r.extras, icon: Banknote, cls: "text-info", link: sales },
    // كل كارت بيفتح نوعه: «مرتجع» (بيع) كان بيفتح بيع + شراء، و«مرتجع الشراء» بيفتح مشتريات + مرتجع
    // شراء — الرقم في الكارت والقايمة اللي بيفتحها كانوا رقمين.
    { label: t("مرتجع"), value: r.returns, icon: TrendingDown, cls: "text-destructive-deep", link: inv("sale_return") },
    // البلاطة دي بتعرض صافي المشتريات (شراء − مرتجع شراء)، فالاسم بيقول كده. «المشتريات» لوحدها
    // كانت بتقرا كأنها إجمالي الشراء، والرقم اللي جنبها ناقص منه المرتجع.
    { label: t("صافي المشتريات (بعد مرتجع الشراء)"), value: purchasesShown, icon: Truck, cls: "text-warning-deep", link: inv("purchase,purchase_return") },
    { label: t("المصروفات"), value: r.expenses, icon: Wallet, cls: "text-info", link: { to: "/expenses", search: win ? { from: win.from, to: win.to } : {} } },
    // Customer money, in the order it happens: what was sold for cash, what was sold on credit,
    // what is still owed, and what actually came in. Each card says which of those it is.
    { label: t("البيع النقدي"), value: r.cashSales, icon: Banknote, cls: "text-success", link: inv("cash_sale"), hint: t("فواتير البيع النقدي") },
    { label: t("إجمالي الآجل"), value: r.creditSales, icon: FileText, cls: "text-info", link: inv("credit_sale"), hint: t("اللي اتباع آجل — مش اللي اتحصّل") },
    {
      label: t("آجل مستحق"),
      // **مفيش بوابة بتمنع رقم**: الرقم بيتحسب من اللي على الموبايل وبيتعرض دايمًا، والناقص
      // بيتقال في السطر تحته. «غير متاح» على شاشة كلها أرقام كانت بتخلي التقرير يبان معطّل.
      // **الصافي بموجب وكلمة، مش سالب** (٢٠ ديسمبر ٢٠٢٦): «−١٠» بيتقرا «يعني إيه سالب». الرقم
      // بيتعرض موجب ومعاه «لهم/علينا/لنا» زي كارت الرئيسية بالحرف.
      value: Math.abs(owedNow.net),
      icon: Hourglass,
      cls: "text-warning-deep",
      link: { to: "/collections" },
      hint: owedListsMissing && !isLocalOnly()
        ? t("الرقم من اللي على الموبايل — قايمة العملاء أو الفواتير لسه ما نزلتش كاملة")
        : t("{side} · إجمالي {owed} · أرصدة دائنة {credit} — كل الفروع، زي شاشة التحصيلات", {
            side: totalSideWord(owedNow.net, "customer"),
            owed: owedNow.owed.toLocaleString("en-US"),
            credit: owedNow.credit.toLocaleString("en-US"),
          }),
    },
    { label: t("إجمالي المحصّل من العملاء"), value: r.cashIn, icon: Banknote, cls: "text-success", link: vouchers("in"), hint: t("نقدي + المدفوع من الآجل + السندات") },
    { label: t("سندات قبض من العملاء"), value: r.collections, icon: HandCoins, cls: "text-success", link: vouchers("in"), hint: t("السندات لوحدها") },
    // كاش رجع للعملاء في الفترة — سطر لوحده، والمحصّل فوق ناقصه.
    { label: t("رد كاش لعميل"), value: r.refundCash, icon: Undo2, cls: "text-warning-deep", link: inv("sale_return"), hint: t("مرتجعات اتردّ كاشها — مخصومة من المحصّل") },
    { label: t("مدفوعات للموردين"), value: r.supplierPaid, icon: Landmark, cls: "text-info", link: vouchers("out") },
  ];

  /**
   * أرقام التقرير كلها، من مكان واحد: الـPDF والطباعة وملف الإكسل بيقروا القايمة دي نفسها.
   *
   * ملف الإكسل كان بيطلع بلاطات المبيعات بس: «صافي البيع» و«الربح الإجمالي» و«صافي الربح»
   * وعدد الفواتير كانوا على الشاشة وفي الـPDF ومافيش في الملف — فالملف كان يقول رقم غير اللي
   * على الشاشة. دلوقتي مفيش رقم على الشاشة إلا وله سطر في الملف، والعكس.
   *
   * الدالة بتتنفّذ عند الضغط، مش عند الرسم: `metrics` معرّفة تحت `reportDoc` في نفس الشاشة.
   */
  const figuresOf = (): Array<[string, string]> =>
    (isPurchaseReport
      ? docRows
      : metrics
          .map((m) => [m.label, m.value === null ? t("غير متاح") : moneyWithCurrency(m.value, settings)] as [string, string])
          .concat([
            [t("صافي البيع"), moneyWithCurrency(netSales, settings)] as [string, string],
            [
              r.uncostedLines > 0 ? `${t("الربح الإجمالي")} — ${t("ناقص")}` : t("الربح الإجمالي"),
              profitIsUnknown(r.grossProfit, r.uncostedLines)
                ? `${t("مش معروف")} — ${t("{n} بند من غير تكلفة", { n: String(r.uncostedLines) })}`
                : moneyWithCurrency(r.grossProfit, settings),
            ] as [string, string],
            [
              t("صافي الربح (بعد المصروفات)"),
              profitIsUnknown(r.netProfit, r.uncostedLines)
                ? `${t("مش معروف")} — ${t("{n} بند من غير تكلفة", { n: String(r.uncostedLines) })}`
                : moneyWithCurrency(r.netProfit, settings),
            ] as [string, string],
            [t(isPurchaseReport ? "عدد مستندات الشراء" : "عدد فواتير البيع"), String(r.count)] as [string, string],
          ])
          // **الضريبة المحصّلة سطر لوحدها، مش دخل** (١٩ ديسمبر ٢٠٢٦): نفس الرقم كان بيدخل في
          // «صافي البيع» ومستبعد من الربح — معنيين لرقم واحد. السطر ده بيقولها صريح.
          .concat(Math.abs(r.tax) > 0.005 ? [[t("ضريبة محصّلة (مش دخل)"), moneyWithCurrency(r.tax, settings)] as [string, string]] : []))
      .concat(r.uncostedLines > 0 ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), `${r.uncostedLines} — ${moneyWithCurrency(r.uncostedSales, settings)}`] as [string, string]] : [])
      .concat(scopeLine ? [[t("الفرع"), scopeLine.replace(/^الفرع: /, "")] as [string, string]] : [])
      .concat(incompleteNote ? [[t("تحذير"), incompleteNote] as [string, string]] : [])
      .concat(note.trim() ? [[t("ملاحظة"), note.trim()] as [string, string]] : []);

  /**
   * صفوف ملف الإكسل: **أرقام مش نصوص**.
   *
   * `figuresOf` بتحوّل كل رقم لنص بالعملة («1,234.50 ج.م») عشان الورق والواتساب، وملف الإكسل كان
   * بياخد نفس النصوص — فعمود القيمة بيوصل للمحاسب نصًا مش بيتجمع (مراجعة ١٩ ديسمبر ٢٠٢٦). نفس
   * الأرقام اللي على الشاشة، بلا عملة، واللي مش معروف بيفضل «مش معروف» زي الشاشة.
   */
  const sheetRows = (): Array<[string, string | number]> =>
    isPurchaseReport
      ? [
          [t("البند"), t("القيمة")],
          [t("الفترة"), periodLabel],
          [t("المشتريات (بعد مرتجع الشراء)"), r.purchases],
          [t("مرتجع الشراء"), purchaseReturns],
          // العدد نص مش رقم: خلية رقمية في الإكسل بتاخد تنسيق العملة، فكانت تطلع «١ ج.م».
          [t("عدد مستندات الشراء"), String(purchaseCount)],
          [t("مدفوعات للموردين"), r.supplierPaid],
        ]
      : [
          [t("البند"), t("القيمة")],
          [t("الفترة"), periodLabel],
          ...metrics.map((m) => [m.label, m.value === null ? t("غير متاح") : m.value] as [string, string | number]),
          [t("صافي البيع"), netSales],
          ...(Math.abs(r.tax) > 0.005 ? [[t("منها ضريبة"), r.tax] as [string, string | number]] : []),
          [t("الربح الإجمالي"), profitIsUnknown(r.grossProfit, r.uncostedLines) ? t("مش معروف") : r.grossProfit],
          [t("صافي الربح (بعد المصروفات)"), profitIsUnknown(r.netProfit, r.uncostedLines) ? t("مش معروف") : r.netProfit],
          [t("عدد فواتير البيع"), r.count],
          ...(r.uncostedLines > 0 ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), r.uncostedLines] as [string, string | number]] : []),
        ];

  return (
    <div>
      <PageHeader title={t("التقارير")} />
      <BranchLine view={branchView} />
      {incompleteNote && (
        <div className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {incompleteNote}
        </div>
      )}
      <div className="mb-2 flex gap-1.5">
        <Button size="chip" variant={reportKind === "sales" ? "chipActive" : "chip"} className="flex-1" onClick={() => setReportKind("sales")}>
          {t("تقرير مبيعات")}
        </Button>
        <Button size="chip" variant={reportKind === "purchases" ? "chipActive" : "chip"} className="flex-1" onClick={() => setReportKind("purchases")}>
          {t("تقرير مشتريات")}
        </Button>
      </div>
      {!isPurchaseReport && <TargetsBlock team={team} targets={targets ?? []} monthKey={monthKey} salesOf={salesOf} invoices={monthInvoices} currency={currencyOf(settings)} monthFrom={monthFrom} />}
      {!isPurchaseReport && team?.me && capabilities(roleOf(team.me.role)).seeRepReports && team.members.length > 1 && (
        <RepPerformanceBlock
          members={team.members}
          invoices={invoices}
          payments={payments}
          fromDay={win ? cairoDay(win.from) : null}
          toDay={win ? cairoDay(win.to) : null}
          periodLabel={periodLabel}
          currency={currencyOf(settings)}
          storeName={shopName(settings)}
          logo={logoSrc(settings.logo_path)}
          contact={[settings.phone, settings.address].filter(Boolean).join(" — ")}
          incomplete={figuresIncomplete || invoicesMissing || paymentsMissing}
          unlocked={profitUnlocked}
        />
      )}
      {/**
       * **«العملاء اللي عليهم فلوس»** (٢٩ ديسمبر ٢٠٢٦، طلب مينا): كان بيطلب من حد يحسبله مين عليه
       * فلوس، والحساب من التصدير طلع غلط (فيه مستندات معلّقة). التقرير ده بيحسب من مستندات الجهاز
       * بنفس دالة كشف الحساب، ومكانه هنا في التقارير مش شاشة مخبّية.
       */}
      <Link
        to="/receivables"
        className="mt-2 block rounded-xl border border-border bg-card p-3.5 text-center text-sm font-bold text-primary shadow-card"
      >
        {t("العملاء اللي عليهم فلوس")}
      </Link>
      <PeriodPicker value={period} onChange={setPeriod} />
      <AllPeriodsNote shown={!win} />
      {!isPurchaseReport && (
        <Link to="/profits" className="mt-2 block rounded-xl border border-primary/40 bg-primary-soft p-3 text-center text-sm font-bold text-primary-deep shadow-card">
          {t("تقرير الأرباح لكل صنف ولكل عميل")}
        </Link>
      )}
      {!isPurchaseReport && profitUnlocked && (
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        {unknownItems > 0 ? (
          <UnknownProfitCard label={t("الصنف الأكثر ربحاً")} lines={unknownItems} search={uncostedSearch} />
        ) : (
          <Link to="/profit-rank" search={{ kind: "item", ...rankSearch }} className="block rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Trophy className="size-5 text-success" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الصنف الأكثر ربحاً")}</p>
            {top.item ? (
              <>
                <p className="truncate text-sm font-bold">{top.item.name}</p>
                <p className={`text-lg font-bold ${profitTone(top.item.profit)}`}><ProfitMoney value={top.item.profit} settings={settings} /></p>
              </>
            ) : (
              <p className="mt-1 text-sm font-bold text-muted-foreground">{t("لا مبيعات")}</p>
            )}
          </Link>
        )}
        {unknownInvoices > 0 ? (
          <UnknownProfitCard label={t("الفاتورة الأكثر ربحاً")} lines={unknownInvoices} search={uncostedSearch} />
        ) : (
          <Link to="/profit-rank" search={{ kind: "invoice", ...rankSearch }} className="block rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Trophy className="size-5 text-success" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الفاتورة الأكثر ربحاً")}</p>
            {top.invoice ? (
              <>
                <p className="truncate text-sm font-bold">{top.invoice.label}</p>
                <p className={`text-lg font-bold ${profitTone(top.invoice.profit)}`}><ProfitMoney value={top.invoice.profit} settings={settings} /></p>
              </>
            ) : (
              <p className="mt-1 text-sm font-bold text-muted-foreground">{t("لا مبيعات")}</p>
            )}
          </Link>
        )}
      </div>
      )}
      {!isPurchaseReport && <DeadStockBlock invoices={invoices} products={products} currency={currencyOf(settings)} invoicesMissing={invoicesMissing} />}
      {!isPurchaseReport && !profitUnlocked && (
        // الميزة ظاهرة ومقفولة، مش مخفية ومش مستبدلة بكارت واحد: نفس الكارتين اللي بيشوفهم المدفوع،
        // وعليهم قفل، والدوس بيودي على شاشة التفعيل.
        <div className="mt-2 grid grid-cols-2 gap-2.5">
          <Link to="/settings" search={{ sec: "general" }} className="block rounded-xl border border-dashed border-border bg-card p-3.5 shadow-card">
            <Lock className="size-5 text-muted-foreground" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الصنف الأكثر ربحاً")}</p>
            <p className="text-sm font-bold text-muted-foreground">{t("تتفتح بالتفعيل")}</p>
            <p className="mt-0.5 text-xs text-primary">{t("50 ج.م في الشهر")}</p>
          </Link>
          <Link to="/settings" search={{ sec: "general" }} className="block rounded-xl border border-dashed border-border bg-card p-3.5 shadow-card">
            <Lock className="size-5 text-muted-foreground" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الفاتورة الأكثر ربحاً")}</p>
            <p className="text-sm font-bold text-muted-foreground">{t("تتفتح بالتفعيل")}</p>
            <p className="mt-0.5 text-xs text-primary">{t("50 ج.م في الشهر")}</p>
          </Link>
        </div>
      )}
      {isPurchaseReport ? (
        <Link to="/invoices" search={purchases.search} className="mt-3 block rounded-2xl bg-primary-fill p-5 text-primary-foreground shadow-card">
          <p className="text-sm opacity-90">{t("صافي المشتريات (بعد مرتجع الشراء)")}</p>
          <p className="mt-1 font-display text-3xl font-extrabold"><Money value={r.purchases} settings={settings} /></p>
          <p className="mt-1 text-xs opacity-80">{purchaseCount} {t("مستند شراء")} — {t("اضغط تشوفهم")}</p>
        </Link>
      ) : (
      <Link to="/invoices" search={sales.search} className="mt-3 block rounded-2xl bg-primary-fill p-5 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{t("صافي البيع")}</p>
        <p className="mt-1 font-display text-3xl font-extrabold"><Money value={netSales} settings={settings} /></p>
        {/* **الضريبة جزء من اللي اتحصّل مش دخل** (٢٠ ديسمبر ٢٠٢٦): كانت بتظهر كسطر «مصاريف إضافية (دخل)». */}
        {Math.abs(r.tax) > 0.005 && (
          <p className="mt-1 text-xs opacity-80">{t("منها ضريبة: {v}", { v: moneyWithCurrency(r.tax, settings) })}</p>
        )}
        {/* ٢٢٧ (٢٣ ديسمبر ٢٠٢٦): «3 فاتورة بيع» ← «3 فواتير بيع»، و«1 فاتورة بيع»، و«فاتورتين». */}
        <p className="mt-1 text-xs opacity-80">{arabicCount(r.count, t("فاتورة بيع"), t("فاتورتين بيع"), t("فواتير بيع"))} — {t("اضغط تشوفهم")}</p>
      </Link>
      )}
      {isPurchaseReport ? (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <MetricCard label={t("مرتجع الشراء")} value={purchaseReturns} icon={Undo2} cls="text-destructive-deep" link={purchases} currency={currencyOf(settings)} />
          {/* العدد مش فلوس: كان بيطلع «٢ ج.م» على الشاشة (٢٠ ديسمبر ٢٠٢٦). الإكسل والنص كانوا صح. */}
          <MetricCard label={t("عدد مستندات الشراء")} value={purchaseCount} icon={FileText} cls="text-info" link={purchases} currency={currencyOf(settings)} count unit="مستند" />
          {/* رقم واحد للسطر: صافي اللي خرج للموردين (`r.supplierPaid`)، زي الإكسل والواتساب بالحرف (٢٠ ديسمبر ٢٠٢٦). */}
          <MetricCard label={t("مدفوعات للموردين")} value={r.supplierPaid} icon={HandCoins} cls="text-success" link={vouchers("out")} hint={supplierMoney.back > 0 ? t("منها {v} رجعت من مرتجع شراء", { v: moneyWithCurrency(supplierMoney.back, settings) }) : undefined} currency={currencyOf(settings)} />
        </div>
      ) : (
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {metrics.map((m) => (
          <MetricCard key={m.label} label={m.label} value={m.value} icon={m.icon} cls={m.cls} link={m.link} hint={m.hint} currency={currencyOf(settings)} />
        ))}
        {/*
          **الخسارة مش خضراء** (٢٣ ديسمبر ٢٠٢٦): الكارتين كانوا `border-primary` و`text-primary` مهما
          كان الرقم — فكارت «الربح الإجمالي — ناقص ٧٠ ج.م» و«صافي الربح» طلعوا أخضر زي المكسب،
          ومينا بيقرا اللون قبل الرقم. الإطار والنص بياخدوا `profitTone` (أخضر للمكسب، أحمر
          للخسارة، رمادي لما يكون مش معروف)، والقيمة الغائبة تفضل رمادية.
        */}
        {(() => {
          const grossKnown = !profitIsUnknown(r.grossProfit, r.uncostedLines);
          const grossTone = grossKnown ? profitTone(r.grossProfit) : "text-muted-foreground";
          // **لون الرقم المجهول رمادي** (٢٧ ديسمبر ٢٠٢٦): رقم مبني على تكلفة ناقصة ما يلبسش أخضر/أحمر.
          const netKnown = !profitIsUnknown(r.netProfit, r.uncostedLines);
          const netTone = netKnown ? profitTone(r.netProfit) : "text-muted-foreground";
          return (
            <>
              <Link to="/profits" className={`rounded-xl border-2 bg-card p-3.5 shadow-card ${grossTone.replace("text-", "border-")}`}>
                <p className="text-xs text-muted-foreground">{t("الربح الإجمالي")}{r.uncostedLines > 0 ? ` — ${t("ناقص")}` : ""}</p>
                <p className={`text-lg font-bold ${grossTone}`}>
                  {grossKnown ? <Money value={r.grossProfit} settings={settings} /> : t("مش معروف")}
                </p>
                {!grossKnown && (
                  <p className="text-xs text-muted-foreground">{t("{n} بند من غير تكلفة مسجلة — مش محسوب", { n: String(r.uncostedLines) })}</p>
                )}
              </Link>
              <Link to="/profits" className={`rounded-xl border-2 bg-card p-3.5 shadow-card ${netTone.replace("text-", "border-")}`}>
                <p className="text-xs text-muted-foreground">{t("صافي الربح (بعد المصروفات)")}{r.uncostedLines > 0 ? ` — ${t("ناقص")}` : ""}</p>
                <p className={`text-lg font-bold ${netTone}`}>
                  {netKnown ? <Money value={r.netProfit} settings={settings} /> : t("مش معروف")}
                </p>
                {!netKnown && (
                  <p className="text-xs text-muted-foreground">{t("{n} بند من غير تكلفة مسجلة — مش محسوب", { n: String(r.uncostedLines) })}</p>
                )}
              </Link>
            </>
          );
        })()}
      </div>
      )}
      {r.uncostedLines > 0 && (
        <Link
          to="/uncosted"
          search={win ? { from: win.from, to: win.to } : { range: "all" }}
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep"
        >
          <span>{t("{n} بند من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0}). اضغط تشوف الأصناف وتسجّل سعر الشراء.", { n: r.uncostedLines, v0: moneyWithCurrency(r.uncostedSales, settings) })}</span>
          <ChevronLeft className="size-4 shrink-0 ltr:rotate-180" />
        </Link>
      )}
      <div className="mt-3">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("ملاحظة تُطبع مع التقرير (اختياري)")} aria-label={t("ملاحظة التقرير")} />
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" size="icon" aria-label={t("طباعة التقرير")} onClick={() =>
          void printDoc(reportDoc(), { text: text() })
        }>
          <Printer className="size-5" />
        </Button>
        <Button variant="outline" size="icon" aria-label={t("تصدير PDF")} onClick={pdf}>
          <FileDown className="size-5" />
        </Button>
        <ExportXlsx
          filename={`${t("تقرير")}-${cairoDay(new Date())}`}
          sheetName={t("التقرير")}
          // نفس الأرقام اللي على الشاشة والـPDF بالحرف، ومعاها الفترة: رقم من غير الفترة اللي
          // بيخصها مش رقم.
          rows={() => sheetRows()}
        />
        <Button variant="whatsapp" className="flex-1" onClick={() => openWhatsapp(text())}>
          <MessageCircle />  {t("إرسال واتساب")}
        </Button>
        <Button variant="info" className="flex-1" onClick={() => void shareReport()}>
          <Share2 /> {t("مشاركة")}
        </Button>
      </div>
      <Dialog open={!!sharePreview} onOpenChange={(o) => !o && setSharePreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("التقرير جاهز — انسخه أو نزّله")}</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {shareCopied
              ? t(
                  "الجهاز ده مش بيفتح نافذة المشاركة، فالتقرير اتنسخ بالكامل — الصقه في واتساب أو أي تطبيق.",
                )
              : t(
                  "الجهاز ده مش بيفتح المشاركة ولا النسخ. النص كله تحت — علّمه وانسخه، أو نزّل التقرير PDF.",
                )}
          </p>
          <textarea
            ref={shareTextRef}
            readOnly
            value={sharePreview ?? ""}
            aria-label={t("التقرير المنسوخ")}
            onFocus={(e) => e.currentTarget.select()}
            className="h-64 w-full rounded-xl border border-border bg-muted p-2 text-xs leading-relaxed"
          />
          {/* بديل مضمون على أي متصفح: نسخ تاني (بالطريق القديم لو Clipboard API مش موجودة) وتنزيل PDF. */}
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={async () => {
                const ok = await copyToClipboard(sharePreview ?? "");
                if (ok) toast.success(t("اتنسخ — الصقه في واتساب أو أي تطبيق"));
                else {
                  shareTextRef.current?.focus();
                  shareTextRef.current?.select();
                  toast.error(t("النسخ مرفوض من المتصفح — النص متعلّم، اضغط نسخ من لوحة المفاتيح"));
                }
              }}
            >
              <Copy className="size-4" /> {t("نسخ التقرير")}
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => void pdf()}>
              <FileDown className="size-4" /> {t("تنزيل PDF")}
            </Button>
          </div>
          <Button onClick={() => setSharePreview(null)}>{t("تمام")}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}


/** Items with stock on hand that have not sold for the chosen period. */
function DeadStockBlock({ invoices, products, currency, invoicesMissing }: { invoices: import("@/lib/types").Invoice[]; products: import("@/lib/types").Product[]; currency: string; invoicesMissing: boolean }) {
  const [days, setDays] = useState(30);
  /**
   * **الفرع المختار بيدخل في الحساب.** الكارت كان بيعرض أصناف رصيدها في فرع تاني: الكمية اللي
   * على الصنف في `products` هي كمية الشركة كلها، وآخر بيع كان من مرآة كل الفروع (مراجعة ١٩
   * ديسمبر ٢٠٢٦). دلوقتي الكمية من `product_stock` بتاعة الفرع، وآخر بيع من فواتير الفرع.
   */
  const branchView = useBranchView();
  const branchId = branchView.filtering ? branchView.branchId : null;
  const { data: stock } = useQuery(stockQuery());
  const { data: warehouses } = useQuery(warehousesQuery());
  const stockOfBranch = useMemo(
    () => (branchId && stock ? stockByBranch(stock, warehouses ?? [], branchId) : null),
    [branchId, stock, warehouses],
  );
  const qtyOf = (p: import("@/lib/types").Product) => (stockOfBranch ? (stockOfBranch.get(p.id)?.qty ?? 0) : Number(p.qty));
  /**
   * **قيمة الصنف الراكد بنفس سعر الكروت** (٣٠ ديسمبر ٢٠٢٦): السطر كان بيضرب الكمية في `cost_price`
   * الخام، فالصنف اللي سعره من آخر فاتورة شراء (٢٨٢ صنف عند مينا كارتهم صفر) بيتطبع «(٠٫٠٠)» هنا
   * وهو نفسه اللي شاشة المخزون بتقيّمه بسعر الفاتورة. نفس المصدر اللي كل الشاشات بتقرا منه.
   */
  const needsInvoiceCost = useMemo(() => products.some((p) => !(Number(p.cost_price) > 0)), [products]);
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);
  const costOf = (p: import("@/lib/types").Product) => shownPurchaseCost(p, invoiceCosts.data).value;
  const cutoff = Date.now() - days * 86_400_000;
  // آخر بيع بيتقرا من نسخة البنود المحفوظة على الجهاز، مش من فواتير الفترة المعروضة بس: الشاشة
  // بتفتح على الشهر، فصنف اتباع الشهر اللي فات كان بيطلع «لم تُبع أبداً» — وده كلام مش صحيح.
  // النسخة المحفوظة بتغطي كل اللي البرنامج شافه؛ ولو مفيش نسخة بنستخدم فواتير الفترة وبنقول
  // «مفيش بيع مسجّل على الجهاز» بدل «لم تُبع أبداً».
  const { data: mirror } = useQuery({ queryKey: ["lines-mirror"], queryFn: () => readLinesMirror(), staleTime: 60_000 });
  const savedRows = mirror?.rows ?? [];
  /**
   * **قايمة الأصناف نفسها ناقصة على الجهاز؟** (٣٠ ديسمبر ٢٠٢٦): الحكم على «راكد» بيقوم على `qty > 0`
   * من قايمة الأصناف — وقايمة ناقصة معناها «مش عارف»، مش «مفيش راكد». ودي الإشارة الوحيدة المتاحة في
   * الوضع المحلي، لأن `stockOfBranch` بترجع `null` هناك دايمًا.
   */
  const productsNotLoaded = useNotLoaded("products");
  /**
   * **الكمية نفسها موجودة لكام صنف؟** (٣٠ ديسمبر ٢٠٢٦، البوابة: الشرط القديم ما كانش بيتفعّل أبدًا
   * على بيانات فيها أصناف). الحكم على «راكد» بيقوم على `qty > 0` — ولو الكمية مش متسجّلة لأي صنف،
   * فالصفر مش «مفيش بضاعة»، هو «مش عارف». الشرط هنا بيقيس **مصدر الرقم** نفسه، مش علامة تحميل.
   */
  const qtyKnown = products.filter((p) => {
    const q = (p as { qty?: unknown }).qty;
    return q !== null && q !== undefined && Number.isFinite(Number(q));
  }).length;
  const baseHistory = savedRows.length ? savedRows : invoices;
  const history = branchView.filtering ? filterByBranch(baseHistory, branchView) : baseHistory;
  const fullHistory = savedRows.length ? mirror?.fromIso === null : false;
  const lastSale = new Map<string, number>();
  for (const inv of history) {
    if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") continue;
    const ts = new Date(inv.created_at).getTime();
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      if ((lastSale.get(it.product_id) ?? 0) < ts) lastSale.set(it.product_id, ts);
    }
  }
  /**
   * **مفيش حكم قبل البيانات** (٢٧ ديسمبر ٢٠٢٦): `history` فاضي قبل ما الميرور/القايمة توصل، وفاضي
   * معناها «مفيش بيع» ⇒ كل صنف يطلع راكد. الشاشة بتستنى مصدر بيع فعلي.
   */
  // رصيد الفرع معروف لكام صنف — الصفر هنا «مش عارف» مش «مفيش».
  const stockCoverage = products.length > 0 ? { known: qtyKnown, total: products.length } : undefined;
  const stagnant = stagnantState({
    mirrorRows: savedRows.length,
    invoiceRows: invoices.length,
    invoicesMissing,
    // **الوضع المحلي**: `stockOfBranch` بترجع null دايمًا، فالإشارة الحقيقية إن قايمة الأصناف نفسها
    // ناقصة — ووقتها «مفيش راكد» مش نتيجة، دي غياب بيانات.
    ...(productsNotLoaded ? { productsMissing: true } : {}),
    ...(stockCoverage ? { stockCoverage } : {}),
  });
  const stockUnknown = !!stockOfBranch && products.length > 0 && products.every((p) => !stockOfBranch.has(p.id));
  const dead = stagnant !== "ready" ? [] : products
    .filter((p) => qtyOf(p) > 0 && (lastSale.get(p.id) ?? 0) < cutoff)
    .sort((a, b) => (lastSale.get(a.id) ?? 0) - (lastSale.get(b.id) ?? 0))
    .slice(0, 20);
  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold"><PackageX className="size-4 text-warning-deep" /> {t("أصناف راكدة")}</p>
        <span className="flex gap-1">
          {[30, 60, 90].map((d) => (
            <Button key={d} size="chip" variant={days === d ? "chipActive" : "chip"} onClick={() => setDays(d)}>{d} {t("يوم")}</Button>
          ))}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("لها رصيد ولم تُبع منذ أكثر من {n} يوم", { n: days })}</p>
      {stagnant !== "ready" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {stagnant === "unknown"
            ? stockUnknown
              ? // «مش عارف» ≠ «مفيش»: الرصيد لكل صنف مش متكوّن، فالحكم مستحيل — نقولها بالكلام.
                t("مش قادر أحسب — رصيد المخزون لكل صنف مش متكوّن على الجهاز")
              : t("قايمة الفواتير مش محمّلة — مفيش حكم على الأصناف")
            : t("بيتحمّل…")}
        </p>
      ) : dead.length > 0 ? (
        <ul className="mt-2 divide-y divide-border text-sm">
          {dead.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-2 py-1.5">
              <span className="min-w-0 break-words">{p.name}</span>
              <span className="whitespace-normal text-end text-xs text-muted-foreground">
                {lastSale.get(p.id) ? `${t("آخر بيع")} ${formatDate(new Date(lastSale.get(p.id) as number).toISOString())}` : fullHistory ? t("لم تُبع أبداً") : t("مفيش بيع مسجّل على الجهاز")} — <bdi>{formatQty(qtyOf(p))} {unitOf(p)}</bdi>{" "}
                {/* ٢٢٦ (٢٣ ديسمبر ٢٠٢٦): القوس كان بيتقفل لوحده في سطر تاني والقيمة بتتقطع
                    «(3,000» / «ج.م )». المبلغ والقوسين وحدة واحدة ما تتكسرش. */}
                <span className="whitespace-nowrap">(<Money value={qtyOf(p) * costOf(p)} settings={{ currency }} />)</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-success">{t("تمام — مفيش أصناف راكدة في الفترة دي")}</p>
      )}
    </div>
  );
}

/** Monthly targets, commission and, for admins, the manager dashboard (today, top rep, top item). */
function TargetsBlock({ team, targets, monthKey, salesOf, invoices, currency, monthFrom }: {
  team: { me: { user_id: string; role: string } | null; members: Array<{ user_id: string; role: string; rep_code: string | null; display_name: string | null }> } | null;
  targets: Array<{ user_id: string; month: string; target: number; commission_pct: number; salary?: number }>;
  monthKey: string;
  salesOf: (uid: string) => number;
  invoices: import("@/lib/types").Invoice[];
  currency: string;
  monthFrom: string;
}) {
  if (!team?.me) return null;
  const isAdmin = team.me.role === "owner" || team.me.role === "manager";
  const nameOf = (id: string) => memberLabel(team.members.find((m) => m.user_id === id));
  const myTarget = targets.find((tg) => tg.user_id === team.me!.user_id && tg.month === monthKey);
  const mySales = salesOf(team.me.user_id);
  const today = cairoDay(new Date());
  // Today is net of returns too, like the month beside it.
  const todaySales = salesOnDay(invoices, today);
  let topRep: { name: string; sales: number } | null = null;
  for (const m of team.members) {
    const v = salesOf(m.user_id);
    if (v > 0 && (!topRep || v > topRep.sales)) topRep = { name: nameOf(m.user_id), sales: v };
  }
  // المفتاح `product_id` مش الاسم: صنفين بنفس الاسم كانوا بيتجمّعوا في رقم واحد، وصنف اتغيّر اسمه
  // بيتقسم لصنفين. الاسم للعرض بس، وأول اسم شفناه هو اللي بيتعرض.
  /**
   * «أفضل صنف هذا الشهر» = **صافي البيع** للصنف: بنود البيع ناقص بنود مرتجع البيع، وخصم الفاتورة
   * موزّع على بنودها بنسبة قيمتها.
   *
   * كان بيجمع `it.total` للبيع بس: مرتجع صنف ما كانش بينقصه، وخصم الفاتورة ما كانش بيتخصم منه،
   * فالصنف اللي اترجع كله كان يفضل «أفضل صنف» (مراجعة ١٩ ديسمبر ٢٠٢٦). نفس قاعدة صافي البيع في
   * `buildReport`، بس لكل صنف.
   */
  const itemTotals = new Map<string, { name: string; total: number }>();
  const addItem = (key: string, name: string, amount: number) => {
    const row = itemTotals.get(key) ?? { name, total: 0 };
    row.total += amount;
    itemTotals.set(key, row);
  };
  for (const i of invoices) {
    if (cairoDay(i.created_at) < monthFrom) continue;
    const sale = i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale";
    const back = i.invoice_type === "sale_return";
    if (!sale && !back) continue;
    const lines = i.invoice_items ?? [];
    const gross = lines.reduce((sum, it) => sum + (Number(it.total) || 0), 0);
    const share = gross > 0 ? invoiceDiscountOf(i) / gross : 0;
    for (const it of lines) {
      const line = Number(it.total) || 0;
      addItem(it.product_id ?? `name:${it.product_name}`, it.product_name, (sale ? 1 : -1) * (line - line * share));
    }
  }
  const topItem = [...itemTotals.values()].map((r) => [r.name, r.total] as [string, number]).sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="mt-3 space-y-2">
      {myTarget && Number(myTarget.target) > 0 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between text-sm">
            <span className="font-bold">{t("هدف الشهر — صافي البيع")}</span>
            <span><Money value={mySales} settings={{ currency }} /> / <Money value={Number(myTarget.target)} settings={{ currency }} /></span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (mySales / Number(myTarget.target)) * 100)}%` }} />
          </div>
          {Number(myTarget.commission_pct) > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">{t("عمولتك هذا الشهر ({pct}٪):")} <b className={moneyTone((mySales * Number(myTarget.commission_pct)) / 100, "text-success")}><Money value={(mySales * Number(myTarget.commission_pct)) / 100} settings={{ currency }} /></b></p>
          )}
        </div>
      )}
      {isAdmin && team.members.length > 1 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <p className="mb-2 text-sm font-bold">{t("لوحة المدير")}</p>
          <p className="text-xs text-muted-foreground">{t("مبيعات اليوم (الشركة):")} <b className="text-foreground"><Money value={todaySales} settings={{ currency }} /></b></p>
          {topRep && <p className="text-xs text-muted-foreground">{t("أفضل مندوب هذا الشهر (صافي البيع):")} <b className="text-foreground">{topRep.name} (<Money value={topRep.sales} settings={{ currency }} />)</b></p>}
          {topItem && <p className="text-xs text-muted-foreground">{t("أفضل صنف هذا الشهر:")} <b className="text-foreground">{topItem[0]} (<Money value={topItem[1]} settings={{ currency }} />)</b></p>}
          <div className="mt-2 space-y-1 border-t border-border pt-2">
            {team.members.filter((m) => m.role === "rep").map((m) => {
              const tg = targets.find((x) => x.user_id === m.user_id && x.month === monthKey);
              return (
                <p key={m.user_id} className="text-xs">
                  <b>{nameOf(m.user_id)}</b>: <Money value={salesOf(m.user_id)} settings={{ currency }} />
                  {tg && Number(tg.target) > 0 ? ` ${t("من هدف")} ${moneyWithCurrency(Number(tg.target), { currency })}` : ""}
                  {tg && Number(tg.commission_pct) > 0 ? ` — ${t("عمولة")} ${moneyWithCurrency((salesOf(m.user_id) * Number(tg.commission_pct)) / 100, { currency })}` : ""}
                  {tg && Number(tg.salary) > 0 ? ` — ${t("مرتب")} ${moneyWithCurrency(Number(tg.salary), { currency })} = ${t("مستحقات")} ${moneyWithCurrency(Number(tg.salary) + (salesOf(m.user_id) * Number(tg.commission_pct || 0)) / 100, { currency })}` : ""}
                </p>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

type MetricLink =
  | { to: "/invoices"; search: { types?: string | undefined; from?: string | undefined; to?: string | undefined } }
  | { to: "/payments"; search: { side?: "in" | "out" | undefined; from?: string | undefined; to?: string | undefined } }
  | { to: "/expenses"; search: { from?: string | undefined; to?: string | undefined } }
  | { to: "/collections" }
  | { to: "/profits" };

/** One figure of the report: a card that opens the list it was built from. */
/**
 * **العدّاد بيتقال بالوحدة بتاعته** (٢٣ ديسمبر ٢٠٢٦): «عدد مستندات الشراء» كان بيطلع رقم مجرّد
 * جنب كروت الفلوس، والمراجع قراه «0 ج.م» — وحدة فلوس على عدّاد مستندات. العدّاد بيقول وحدته.
 */
function MetricCard({ label, value, icon: Icon, cls, link, hint, currency, count = false, unit }: { label: string; value: number | null; icon: LucideIcon; cls: string; link: MetricLink; hint?: string | undefined; currency: string; count?: boolean; unit?: string }) {
  const card = "rounded-xl border border-border bg-card p-3.5 shadow-card";
  const body = (
    <>
      <Icon className={`size-5 ${cls}`} />
      <p className="mt-1.5 text-xs text-muted-foreground">{label}</p>
      {value === null ? (
        <p className="text-lg font-bold text-muted-foreground">{t("غير متاح")}</p>
      ) : (
        count ? (
          <p className={`text-lg font-bold ${cls}`}>
            {Math.round(value)}
            {unit ? ` ${t(unit)}` : ""}
          </p>
        ) : (
          <p className={`text-lg font-bold ${moneyTone(value, cls)}`}><Money value={value} settings={{ currency }} /></p>
        )
      )}
      {hint ? <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{hint}</p> : null}
    </>
  );
  switch (link.to) {
    case "/invoices":
      return <Link to="/invoices" search={link.search} className={card}>{body}</Link>;
    case "/payments":
      return <Link to="/payments" search={link.search} className={card}>{body}</Link>;
    case "/expenses":
      return <Link to="/expenses" search={link.search} className={card}>{body}</Link>;
    case "/collections":
      return <Link to="/collections" className={card}>{body}</Link>;
    default:
      return <Link to="/profits" className={card}>{body}</Link>;
  }
}

/**
 * A profit card for a period that has sales but no costs: it says what is missing and opens the
 * list of the items whose purchase price is not recorded yet, which is the one action that makes
 * the figure real. Not a link to the ranking: a ranking of unknown profits is a list of zeros.
 */
function UnknownProfitCard({ label, lines, search }: { label: string; lines: number; search: { from: string; to: string } | { range: ReportRange } }) {
  return (
    <div className="rounded-xl border border-warning/50 bg-warning/10 p-3.5 shadow-card">
      <Trophy className="size-5 text-warning-deep" />
      <p className="mt-1.5 text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-bold leading-snug text-warning-deep">
        {t("الربح مش معروف — {n} بنود من غير تكلفة", { n: String(lines) })}
      </p>
      <Link to="/uncosted" search={search} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-warning px-2 py-1 text-xs font-bold text-primary-foreground">
        {t("سجّل سعر الشراء")}
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
      </Link>
    </div>
  );
}

/**
 * أداء المناديب: مبيعات كل مندوب وتحصيله وعملاؤه ومتوسط فاتورته ونسبة تحصيله، على الفترة اللي
 * على الشاشة. كل رقم من مستندات الجهاز (src/lib/rep-performance.ts)، فالتقرير بيفتح في الشارع.
 * تقرير متقدم: مقفول في المجاني وبيبان مقفول، زي باقي التقارير المدفوعة.
 */
function RepPerformanceBlock({ members, invoices, payments, fromDay, toDay, periodLabel, currency, storeName, logo, contact, incomplete, unlocked }: {
  members: Array<{ user_id: string; role: string; rep_code: string | null; display_name: string | null }>;
  invoices: Invoice[];
  payments: Array<{ party_type: "customer" | "supplier"; amount: number; created_at: string; created_by?: string; direction?: "in" | "out" }>;
  fromDay: string | null;
  toDay: string | null;
  periodLabel: string;
  currency: string;
  storeName: string;
  logo: string | null;
  contact: string;
  incomplete: boolean;
  unlocked: boolean;
}) {
  const rows = useMemo(
    () => repPerformance({ memberIds: members.map((m) => m.user_id), invoices, payments, fromDay, toDay }),
    [members, invoices, payments, fromDay, toDay],
  );
  const nameOf = (id: string) => memberLabel(members.find((m) => m.user_id === id));
  const money = (n: number) => moneyWithCurrency(n, { currency });
  // الورق عمودين (بيان / قيمة) زي كل تقرير تاني: كل مندوب سطر، والتفاصيل في عمود القيمة.
  const sheet = () =>
    rows.map(
      (r) =>
        [
          nameOf(r.memberId),
          `${t("صافي البيع")} ${money(r.netSales)} · ${t("تحصيل")} ${money(r.collected)} · ${t("عملاء")} ${r.customers} · ${t("متوسط الفاتورة")} ${money(r.avgInvoice)} · ${t("نسبة التحصيل")} ${rateText(r.collectionRate)}`,
        ] as [string, string],
    );

  if (!unlocked) {
    return (
      <div className="mt-3">
        <LockedFeature feature="advancedReports" />
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">{t("أداء المناديب")}</p>
        <span className="flex gap-1">
          <Button size="icon" variant="ghost" aria-label={t("طباعة أداء المناديب")} onClick={() => void printDoc(reportHtml(storeName, `${t("أداء المناديب")} — ${periodLabel}`, sheet(), currency, logo, contact))}>
            <Printer className="size-4" />
          </Button>
          <Button size="icon" variant="ghost" aria-label={t("مشاركة أداء المناديب PDF")} onClick={() => void sharePdf(reportHtml(storeName, `${t("أداء المناديب")} — ${periodLabel}`, sheet(), currency, logo, contact), `${t("أداء المناديب")}-${cairoDay(new Date())}.pdf`)}>
            <FileDown className="size-4" />
          </Button>
        </span>
      </div>
      {incomplete && <p className="mt-1 text-xs font-semibold text-warning-deep">{t("المدفوعات أو المصروفات مش محمّلة على الجهاز — الأرقام ناقصة")}</p>}
      <div className="mt-2 space-y-2">
        {rows.map((r: RepPerformance) => (
          <div key={r.memberId} className="rounded-lg bg-secondary p-2.5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">{nameOf(r.memberId)}</p>
              <p className="text-sm font-bold">{money(r.netSales)}</p>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t("تحصيل {c} · عملاء {n} · متوسط الفاتورة {a} · نسبة التحصيل {p}", {
                c: money(r.collected),
                n: String(r.customers),
                a: money(r.avgInvoice),
                p: rateText(r.collectionRate),
              })}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
