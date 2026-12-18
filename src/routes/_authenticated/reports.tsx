import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, ChevronLeft, FileDown, FileText, HandCoins, Hourglass, Landmark, Lock, MessageCircle, PackageX, Printer, Share2, TrendingDown, TrendingUp, Trophy, Truck, Undo2, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { expensesQuery, invoicesByIdsQuery, invoicesQuery, invoicesWithLinesSinceQuery, partiesQuery, partyAgingQuery, paymentsQuery, productsQuery, settingsQuery, targetsQuery, teamQuery } from "@/lib/data";
import { Money, ProfitMoney, moneyTone, profitTone } from "@/components/app/Money";
import { supabase } from "@/integrations/supabase/client";
import { applyQueuedInvoiceWrites, usePendingPayments, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { useNotLoaded } from "@/lib/offline-status";
import { moneyListsOnDevice } from "@/lib/paper-account";
import { buildReport, inRange, owedTotal, reportFromIso, type ReportRange,
  salesInMonth,
  salesOnDay, balanceTone } from "@/lib/accounting";
import { cairoDay, cairoMonth, firstOfMonth } from "@/lib/cairo-time";
import { profitIsUnknown, profitRanking, unknownProfitLines } from "@/lib/profit-rank";
import { formatMoney, moneyWithCurrency, currencyOf, formatDate, formatQty } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { logoSrc, openWhatsapp, reportHtml, sharePdf, shareText } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ExportXlsx } from "@/components/app/ExportXlsx";
import { PageHeader } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";
import { useBranchView } from "@/lib/branch-view";
import { branchScopeText, filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { AllPeriodsNote } from "@/components/app/AllPeriodsNote";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";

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

function Reports() {
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("month"));
  // Sales and purchases are two reports, not one mixed sheet: he asked for them apart.
  const [reportKind, setReportKind] = useState<"sales" | "purchases">("sales");
  // The report that was copied to the clipboard, shown when the device cannot open a share sheet.
  const [sharePreview, setSharePreview] = useState<string | null>(null);
  const win = periodWindow(period);
  // Everything but «الكل» is a chosen window; the report reads the window, not a preset name.
  const range: ReportRange = win ? "custom" : "all";
  const periodLabel = periodLabelOf(period);
  // Only the period on screen, with its lines: this used to download every invoice and every
  // line ever written (67k rows) and then filter it down to one month on the phone.
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(range, new Date(), win)));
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
  const { data: allExpenses } = useSuspenseQuery(expensesQuery());
  const expenses = useMemo(() => filterByBranch(allExpenses, branchView), [allExpenses, branchView]);
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: allPayments } = useSuspenseQuery(paymentsQuery());
  const payments = useMemo(() => filterByBranch(allPayments, branchView), [allPayments, branchView]);
  // «آجل مستحق» على الكارت لازم يقول نفس رقم شاشة التحصيلات، والكارت بيفتح الشاشة دي. الرقم القديم
  // (آجل الفترة من غير رصيد افتتاحي ومن غير مرتجعات) كان بيطلع ٧٠٠ والشاشة بتقول ٩٠٠.
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: aging } = useSuspenseQuery(partyAgingQuery());
  // الهوك بيتنداه كل رندر، والشرط بعده. نداءه جوه `||` بيخلي عدد الهوكس يتغيّر بين رندر ورندر،
  // وReact بيرمي «Rendered fewer hooks than expected» والشاشة تقع.
  const agingNotLoaded = useNotLoaded("party_aging");
  const agingUnavailable = aging.unavailable || agingNotLoaded;
  // طرف مالوش صف في إجابة السيرفر (اتضاف بعد آخر حساب): التحصيلات بتحسب كل حاجة على الجهاز في
  // الحالة دي، والكارت بيعمل زيها بالحرف — وإلا يقول رقم والشاشة اللي بيفتحها تقول غيره.
  const agingCoversAll = customers.every((p) => aging.rows.some((r) => r.party_type === "customer" && r.party_id === p.id));
  // فرع مختار: صفوف `party_aging` مجمّعة على الشركة كلها ومفيش فيها فرع، فالكارت كان بيعرض رقم
  // الشركة تحت اسم الفرع — كل كارت تاني على الشاشة بيمر على `filterByBranch` إلا هو.
  // (شركة بفرعين، بيع ١٠٠٠ في أ وسند ٥٠٠ في ب: الكارت كان يقول ١٥٠٠ لأ وأيضًا لب.)
  const owedOnDevicePath = agingUnavailable || !agingCoversAll || branchView.filtering;
  // القوائم الكاملة بتتقرا بس في الحالة دي — نفس اللي شاشة التحصيلات بتعمله.
  const owedInvoices = useQuery({ ...invoicesQuery(), enabled: owedOnDevicePath });
  const owedPayments = useQuery({ ...paymentsQuery(), enabled: owedOnDevicePath });
  const pendingPayments = usePendingPayments();
  const owedNow = useMemo(
    () =>
      owedTotal({
        parties: customers,
        // صفوف السيرفر مابتتقسمش على الفروع، فمع فرع مختار الحساب من مستندات الفرع.
        rows: branchView.filtering ? [] : aging.rows,
        invoices: filterByBranch(applyQueuedInvoiceWrites(owedInvoices.data ?? [], queue, writes), branchView),
        payments: filterByBranch([...pendingPayments, ...(owedPayments.data ?? [])], branchView),
        partyType: "customer",
        serverAvailable: !agingUnavailable && !branchView.filtering,
      }),
    [agingUnavailable, branchView, customers, queue, writes, pendingPayments, owedInvoices.data, owedPayments.data, aging.rows],
  );
  // الأرباح لكل صنف ولكل عميل ميزة مدفوعة، والكروت بتفضل في مكانها مقفولة — مش مخفية.
  const profitUnlocked = featureUnlocked("advancedReports");
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: targets } = useSuspenseQuery(targetsQuery());
  // A list the phone never downloaded answers with nothing, and nothing reads as a zero on this
  // screen: «التحصيلات» and «المصروفات» showed 0 in a busy month beside invoice figures that were
  // right. The two lists that feed those tiles say when they are missing.
  const expensesMissing = useNotLoaded("expenses");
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
    (owedOnDevicePath &&
      !moneyListsOnDevice({
        invoicesLoaded: !invoicesMissing,
        paymentsLoaded: !paymentsMissing,
        invoicesData: owedInvoices.data,
        paymentsData: owedPayments.data,
      }));
  const figuresIncomplete = expensesMissing || paymentsMissing || productsMissing || partiesMissing;
  const incompleteNote = figuresIncomplete ? t("المدفوعات أو المصروفات مش محمّلة على الجهاز — الأرقام ناقصة") : "";
  // The month the target is measured on is the Cairo month, the same one the database counts in.
  const monthKey = cairoMonth(new Date());
  const monthFrom = firstOfMonth(monthKey);
  // The same rule as the home screen and the sales card: net of returns, Cairo month, one helper.
  const salesOf = (uid: string) => salesInMonth(invoices, monthKey, uid);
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
   * memo كل ضغطة على فلتر أو تاب كانت بتعيد الحساب كله. «دلوقتي» بتتقري مرة عند فتح الشاشة،
   * وده كمان بيخلي الحدود (اليوم/الشهر) ثابتة والشاشة مفتوحة.
   */
  const now = useMemo(() => new Date(), []);
  const r = useMemo(
    () => buildReport(invoices, isPurchaseReport ? [] : expenses, products, range, now, payments, win, refInvoices),
    [invoices, isPurchaseReport, expenses, products, range, now, payments, win, refInvoices],
  );
  const netSales = r.sales - r.returns;
  // المشتريات بتتحسب من كل الفواتير، مش من المفلتر: تاب المبيعات بيعرض البلاطة، ولازم تقول الرقم
  // الحقيقي بدل صفر دايمًا (فاتورة الشراء مش من عالم تاب المبيعات).
  const allPurchases = useMemo(
    () =>
      allInvoices.reduce((sum, i) => {
        // The chosen period, not everything since its first day: the query has no upper bound.
        if (!inRange(i.created_at, range, now, win)) return sum;
        if (i.invoice_type === "purchase") return sum + (Number(i.total) || 0);
        if (i.invoice_type === "purchase_return") return sum - (Number(i.total) || 0);
        return sum;
      }, 0),
    [allInvoices, range, now, win],
  );
  const purchasesShown = isPurchaseReport ? r.purchases : allPurchases;
  const purchaseCount = invoices.filter((i) => i.invoice_type === "purchase").length;
  const purchaseReturns = invoices.filter((i) => i.invoice_type === "purchase_return").reduce((sum, i) => sum + Number(i.total), 0);

  // Most profitable product and invoice in the chosen period. The ranking lives in one place
  // (profitRanking): the same window and the same line math the lists behind these cards use,
  // so a card can never disagree with the list it opens.
  const rank = useMemo(() => profitRanking(invoices, products, range, win), [invoices, products, range, win]);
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
        [t("عدد فواتير الشراء"), String(purchaseCount)],
        [t("مدفوعات للموردين"), `${moneyWithCurrency(r.supplierPaid, settings)}`],
      ]
    : [];
  const reportDoc = () =>
    reportHtml(settings.store_name || t("مبيعاتي"), periodLabel,
      (isPurchaseReport ? docRows : metrics.map((m) => [m.label, m.value === null ? t("غير متاح") : `${moneyWithCurrency(m.value, settings)}`] as [string, string]).concat([
        [t("صافي البيع"), `${moneyWithCurrency(netSales, settings)}`],
        [
          r.uncostedLines > 0 ? `${t("الربح الإجمالي")} — ${t("ناقص")}` : t("الربح الإجمالي"),
          profitIsUnknown(r.grossProfit, r.uncostedLines)
            ? `${t("مش معروف")} — ${t("{n} بند من غير تكلفة", { n: String(r.uncostedLines) })}`
            : `${moneyWithCurrency(r.grossProfit, settings)}`,
        ],
        [t("صافي الربح (بعد المصروفات)"), `${moneyWithCurrency(r.netProfit, settings)}`],
        [t(isPurchaseReport ? "عدد فواتير الشراء" : "عدد فواتير البيع"), String(r.count)],
      ])).concat(r.uncostedLines > 0 ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), `${r.uncostedLines} — ${moneyWithCurrency(r.uncostedSales, settings)}`] as [string, string]] : []).concat(scopeLine ? [[t("الفرع"), scopeLine.replace(/^الفرع: /, "")] as [string, string]] : []).concat(incompleteNote ? [[t("تحذير"), incompleteNote] as [string, string]] : []).concat(note.trim() ? [[t("ملاحظة"), note.trim()] as [string, string]] : []), currencyOf(settings), logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
      [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "));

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
        t("المشتريات: {v0}\nمرتجع الشراء: {v1}\nصافي المشتريات: {v2}\n", { v0: moneyWithCurrency(r.purchases + purchaseReturns, settings), v1: moneyWithCurrency(purchaseReturns, settings), v2: moneyWithCurrency(r.purchases, settings) }) +
        t("عدد فواتير الشراء: {n}\nمدفوعات للموردين: {v0}", { n: purchaseCount, v0: moneyWithCurrency(r.supplierPaid, settings) }) +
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
      t("المشتريات: {v0}\nالمصروفات: {v1}\n", { v0: moneyWithCurrency(r.purchases, settings), v1: moneyWithCurrency(r.expenses, settings) }) +
      t("سندات قبض من العملاء: {v0}\nمدفوعات للموردين: {v1}\n", { v0: moneyWithCurrency(r.collections, settings), v1: moneyWithCurrency(r.supplierPaid, settings) }) +
      t("الربح الإجمالي: {v0}\nصافي الربح: {v1}\nعدد فواتير البيع: {count}", {
        v0: profitIsUnknown(r.grossProfit, r.uncostedLines)
          ? t("مش معروف — {n} بند من غير تكلفة", { n: String(r.uncostedLines) })
          : moneyWithCurrency(r.grossProfit, settings),
        v1: moneyWithCurrency(r.netProfit, settings),
        count: r.count,
      }) +
      (r.uncostedLines > 0 ? t("\n{n} بند من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0})", { n: r.uncostedLines, v0: moneyWithCurrency(r.uncostedSales, settings) }) : "") +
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
  const metrics: Array<{ label: string; value: number | null; icon: LucideIcon; cls: string; link: MetricLink; hint?: string | undefined }> = [
    { label: t("بيع"), value: r.sales, icon: TrendingUp, cls: "text-success", link: sales },
    { label: t("قبل الخصم (بأسعار الأصناف)"), value: r.grossSales, icon: TrendingUp, cls: "text-info", link: sales },
    { label: t("خصم البنود"), value: r.lineDiscounts, icon: TrendingDown, cls: "text-warning", link: sales },
    { label: t("منه: عروض الكميات"), value: r.promoDiscounts, icon: TrendingDown, cls: "text-warning", link: sales },
    { label: t("بونص مجاني (بقيمة البيع)"), value: r.bonusValue, icon: TrendingDown, cls: "text-warning", link: sales },
    { label: t("خصم الفاتورة"), value: r.discounts, icon: TrendingDown, cls: "text-warning", link: sales },
    { label: t("مصاريف إضافية (دخل)"), value: r.extras, icon: Banknote, cls: "text-info", link: sales },
    { label: t("مرتجع"), value: r.returns, icon: TrendingDown, cls: "text-destructive", link: inv("sale_return,purchase_return") },
    { label: t("المشتريات"), value: purchasesShown, icon: Truck, cls: "text-warning", link: inv("purchase,purchase_return") },
    { label: t("المصروفات"), value: r.expenses, icon: Wallet, cls: "text-info", link: { to: "/expenses" } },
    // Customer money, in the order it happens: what was sold for cash, what was sold on credit,
    // what is still owed, and what actually came in. Each card says which of those it is.
    { label: t("البيع النقدي"), value: r.cashSales, icon: Banknote, cls: "text-success", link: inv("cash_sale"), hint: t("فواتير البيع النقدي") },
    { label: t("إجمالي الآجل"), value: r.creditSales, icon: FileText, cls: "text-info", link: inv("credit_sale"), hint: t("اللي اتباع آجل — مش اللي اتحصّل") },
    {
      label: t("آجل مستحق"),
      value: owedListsMissing ? null : owedNow,
      icon: Hourglass,
      cls: "text-warning",
      link: { to: "/collections" },
      hint: owedListsMissing ? t("الفواتير أو السندات مش محمّلة على الجهاز — الرقم غير متاح") : t("كل اللي على العملاء دلوقتي — زي شاشة التحصيلات"),
    },
    { label: t("إجمالي المحصّل من العملاء"), value: r.cashIn, icon: Banknote, cls: "text-success", link: { to: "/payments", search: { side: "in" } }, hint: t("نقدي + المدفوع من الآجل + السندات") },
    { label: t("سندات قبض من العملاء"), value: r.collections, icon: HandCoins, cls: "text-success", link: { to: "/payments", search: { side: "in" } }, hint: t("السندات لوحدها") },
    { label: t("مدفوعات للموردين"), value: r.supplierPaid, icon: Landmark, cls: "text-info", link: { to: "/payments", search: { side: "out" } } },
  ];

  return (
    <div>
      <PageHeader title={t("التقارير")} />
      <BranchLine view={branchView} />
      {incompleteNote && (
        <div className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning">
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
      {!isPurchaseReport && <TargetsBlock team={team} targets={targets ?? []} monthKey={monthKey} salesOf={salesOf} invoices={invoices} currency={currencyOf(settings)} monthFrom={monthFrom} />}
      <PeriodPicker value={period} onChange={setPeriod} />
      <AllPeriodsNote shown={!win} />
      {!isPurchaseReport && (
        <Link to="/profits" className="mt-2 block rounded-xl border border-primary/40 bg-primary-soft p-3 text-center text-sm font-bold text-primary shadow-card">
          {t("تقرير الأرباح لكل صنف ولكل عميل")}
        </Link>
      )}
      {!isPurchaseReport && !profitUnlocked && (
        // الميزة ظاهرة ومقفولة، مش مخفية ومش مستبدلة بكارت واحد: نفس الكارتين اللي بيشوفهم المدفوع،
        // وعليهم قفل، والدوس بيودي على شاشة التفعيل.
        <div className="mt-2 grid grid-cols-2 gap-2.5">
          <Link to="/settings" search={{ sec: "general" }} className="block rounded-xl border border-dashed border-border bg-card p-3.5 shadow-card">
            <Lock className="size-5 text-muted-foreground" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("المنتج الأكثر ربحاً")}</p>
            <p className="text-sm font-bold text-muted-foreground">{t("اتفتح بالتفعيل")}</p>
            <p className="mt-0.5 text-[11px] text-primary">{t("50 جنيه في الشهر")}</p>
          </Link>
          <Link to="/settings" search={{ sec: "general" }} className="block rounded-xl border border-dashed border-border bg-card p-3.5 shadow-card">
            <Lock className="size-5 text-muted-foreground" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الفاتورة الأكثر ربحاً")}</p>
            <p className="text-sm font-bold text-muted-foreground">{t("اتفتح بالتفعيل")}</p>
            <p className="mt-0.5 text-[11px] text-primary">{t("50 جنيه في الشهر")}</p>
          </Link>
        </div>
      )}
      {!isPurchaseReport && profitUnlocked && (
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        {unknownItems > 0 ? (
          <UnknownProfitCard label={t("المنتج الأكثر ربحاً")} lines={unknownItems} search={uncostedSearch} />
        ) : (
          <Link to="/profit-rank" search={{ kind: "item", ...rankSearch }} className="block rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Trophy className="size-5 text-success" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("المنتج الأكثر ربحاً")}</p>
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
      {!isPurchaseReport && <DeadStockBlock invoices={invoices} products={products} currency={currencyOf(settings)} />}
      {isPurchaseReport ? (
        <Link to="/invoices" search={purchases.search} className="mt-3 block rounded-2xl bg-primary p-5 text-primary-foreground shadow-card">
          <p className="text-sm opacity-90">{t("صافي المشتريات (بعد مرتجع الشراء)")}</p>
          <p className="mt-1 font-display text-3xl font-extrabold"><Money value={r.purchases} settings={settings} /></p>
          <p className="mt-1 text-xs opacity-80">{purchaseCount} {t("فاتورة شراء")} — {t("اضغط تشوفهم")}</p>
        </Link>
      ) : (
      <Link to="/invoices" search={sales.search} className="mt-3 block rounded-2xl bg-primary p-5 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{t("صافي البيع")}</p>
        <p className="mt-1 font-display text-3xl font-extrabold"><Money value={netSales} settings={settings} /></p>
        <p className="mt-1 text-xs opacity-80">{r.count}  {t("فاتورة بيع")} — {t("اضغط تشوفهم")}</p>
      </Link>
      )}
      {isPurchaseReport ? (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <MetricCard label={t("مرتجع الشراء")} value={purchaseReturns} icon={Undo2} cls="text-destructive" link={purchases} currency={currencyOf(settings)} />
          <MetricCard label={t("عدد فواتير الشراء")} value={purchaseCount} icon={FileText} cls="text-info" link={purchases} currency={currencyOf(settings)} />
          <MetricCard label={t("مدفوعات للموردين")} value={r.supplierPaid} icon={HandCoins} cls="text-success" link={inv("purchase")} currency={currencyOf(settings)} />
        </div>
      ) : (
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {metrics.map((m) => (
          <MetricCard key={m.label} label={m.label} value={m.value} icon={m.icon} cls={m.cls} link={m.link} hint={m.hint} currency={currencyOf(settings)} />
        ))}
        <Link to="/profits" className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("الربح الإجمالي")}{r.uncostedLines > 0 ? ` — ${t("ناقص")}` : ""}</p>
          <p className="text-lg font-bold text-primary">
            {profitIsUnknown(r.grossProfit, r.uncostedLines) ? t("مش معروف") : <Money value={r.grossProfit} settings={settings} />}
          </p>
          {profitIsUnknown(r.grossProfit, r.uncostedLines) && (
            <p className="text-[10px] text-muted-foreground">{t("{n} بند من غير تكلفة مسجلة — مش محسوب", { n: String(r.uncostedLines) })}</p>
          )}
        </Link>
        <Link to="/profits" className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("صافي الربح (بعد المصروفات)")}{r.uncostedLines > 0 ? ` — ${t("ناقص")}` : ""}</p>
          <p className="text-lg font-bold text-primary"><Money value={r.netProfit} settings={settings} /></p>
        </Link>
      </div>
      )}
      {r.uncostedLines > 0 && (
        <Link
          to="/uncosted"
          search={win ? { from: win.from, to: win.to } : { range: "all" }}
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning"
        >
          <span>{t("{n} بند من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0}). اضغط تشوف الأصناف وتسجّل سعر الشراء.", { n: r.uncostedLines, v0: moneyWithCurrency(r.uncostedSales, settings) })}</span>
          <ChevronLeft className="size-4 shrink-0" />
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
          rows={() => [
            [t("البند"), t("القيمة")],
            ...(isPurchaseReport ? docRows : metrics.map((m) => [m.label, m.value === null ? t("غير متاح") : moneyWithCurrency(m.value, settings)] as [string, string])),
          ]}
        />
        <Button variant="whatsapp" className="flex-1" onClick={() => openWhatsapp(text())}>
          <MessageCircle />  {t("إرسال واتساب")}
        </Button>
        <Button
          variant="info"
          className="flex-1"
          onClick={async () => {
            const r = await shareText(text());
            // Copied is not shared: say which one happened and show what is on the clipboard.
            if (r === "copied") setSharePreview(text());
            else if (r === "failed") toast.error(t("الجهاز ده مش بيفتح المشاركة ولا النسخ — علّم التقرير من الشاشة وانسخه بنفسك"));
          }}
        >
          <Share2 />  {t("مشاركة")}
        </Button>
      </div>
      <Dialog open={!!sharePreview} onOpenChange={(o) => !o && setSharePreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("اتنسخ التقرير")}</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("الجهاز ده مش بيفتح نافذة المشاركة، فالتقرير اتنسخ بالكامل — الصقه في واتساب أو أي تطبيق.")}
          </p>
          <textarea
            readOnly
            value={sharePreview ?? ""}
            aria-label={t("التقرير المنسوخ")}
            className="h-64 w-full rounded-xl border border-border bg-muted p-2 text-xs leading-relaxed"
          />
          <Button onClick={() => setSharePreview(null)}>{t("تمام")}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}


/** Items with stock on hand that have not sold for the chosen period. */
function DeadStockBlock({ invoices, products, currency }: { invoices: import("@/lib/types").Invoice[]; products: import("@/lib/types").Product[]; currency: string }) {
  const [days, setDays] = useState(30);
  const cutoff = Date.now() - days * 86_400_000;
  const lastSale = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") continue;
    const ts = new Date(inv.created_at).getTime();
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      if ((lastSale.get(it.product_id) ?? 0) < ts) lastSale.set(it.product_id, ts);
    }
  }
  const dead = products
    .filter((p) => Number(p.qty) > 0 && (lastSale.get(p.id) ?? 0) < cutoff)
    .sort((a, b) => (lastSale.get(a.id) ?? 0) - (lastSale.get(b.id) ?? 0))
    .slice(0, 20);
  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold"><PackageX className="size-4 text-warning" /> {t("أصناف راكدة")}</p>
        <span className="flex gap-1">
          {[30, 60, 90].map((d) => (
            <Button key={d} size="chip" variant={days === d ? "chipActive" : "chip"} onClick={() => setDays(d)}>{d} {t("يوم")}</Button>
          ))}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("لها رصيد ولم تُبع منذ أكثر من {n} يوم", { n: days })}</p>
      {dead.length > 0 ? (
        <ul className="mt-2 divide-y divide-border text-sm">
          {dead.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-1.5">
              <span className="truncate">{p.name}</span>
              <span className="text-xs text-muted-foreground">
                {lastSale.get(p.id) ? `${t("آخر بيع")} ${formatDate(new Date(lastSale.get(p.id) as number).toISOString())}` : t("لم تُبع أبداً")} — {formatQty(p.qty)} {p.unit} (<Money value={Number(p.qty) * Number(p.cost_price)} settings={{ currency }} />)
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-success">{t("ممتاز — لا توجد أصناف راكدة في هذه الفترة")}</p>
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
  const nameOf = (id: string) => team.members.find((m) => m.user_id === id)?.display_name || team.members.find((m) => m.user_id === id)?.rep_code || id.slice(0, 6);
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
  const itemTotals = new Map<string, number>();
  for (const i of invoices) {
    if (cairoDay(i.created_at) < monthFrom || (i.invoice_type !== "cash_sale" && i.invoice_type !== "credit_sale")) continue;
    for (const it of i.invoice_items ?? []) itemTotals.set(it.product_name, (itemTotals.get(it.product_name) ?? 0) + Number(it.total));
  }
  const topItem = [...itemTotals.entries()].sort((a, b) => b[1] - a[1])[0];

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
  | { to: "/payments"; search: { side?: "in" | "out" | undefined } }
  | { to: "/expenses" }
  | { to: "/collections" }
  | { to: "/profits" };

/** One figure of the report: a card that opens the list it was built from. */
function MetricCard({ label, value, icon: Icon, cls, link, hint, currency }: { label: string; value: number | null; icon: LucideIcon; cls: string; link: MetricLink; hint?: string | undefined; currency: string }) {
  const card = "rounded-xl border border-border bg-card p-3.5 shadow-card";
  const body = (
    <>
      <Icon className={`size-5 ${cls}`} />
      <p className="mt-1.5 text-xs text-muted-foreground">{label}</p>
      {value === null ? (
        <p className="text-lg font-bold text-muted-foreground">{t("غير متاح")}</p>
      ) : (
        <p className={`text-lg font-bold ${moneyTone(value, cls)}`}><Money value={value} settings={{ currency }} /></p>
      )}
      {hint ? <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
    </>
  );
  switch (link.to) {
    case "/invoices":
      return <Link to="/invoices" search={link.search} className={card}>{body}</Link>;
    case "/payments":
      return <Link to="/payments" search={link.search} className={card}>{body}</Link>;
    case "/expenses":
      return <Link to="/expenses" className={card}>{body}</Link>;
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
      <Trophy className="size-5 text-warning" />
      <p className="mt-1.5 text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-bold leading-snug text-warning">
        {t("الربح مش معروف — {n} بنود من غير تكلفة", { n: String(lines) })}
      </p>
      <Link to="/uncosted" search={search} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-warning px-2 py-1 text-[11px] font-bold text-primary-foreground">
        {t("سجّل سعر الشراء")}
        <ChevronLeft className="size-3.5" />
      </Link>
    </div>
  );
}
