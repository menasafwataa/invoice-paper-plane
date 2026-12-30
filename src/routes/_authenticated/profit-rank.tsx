import { createFileRoute, Link } from "@tanstack/react-router";
import { PermissionGate } from "@/components/app/NotAllowed";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { ChevronLeft, Trophy } from "lucide-react";
import { invoicesByIdsQuery, invoicesWithLinesSinceQuery, productsQuery, settingsQuery } from "@/lib/data";
import { usePendingInvoices } from "@/lib/pending";
import { reportFromIso, type ReportRange } from "@/lib/accounting";
import { emptyRankText, profitRanking, profitRankingByCustomer } from "@/lib/profit-rank";
import { Money, ProfitMoney, moneyTone } from "@/components/app/Money";
import { formatDate, formatDayKey, currencyOf, formatPct, arabicCount } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/app/PageHeader";
import { BranchLine } from "@/components/app/BranchScope";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { useNotLoaded } from "@/lib/offline-status";

import { moneyWithCurrency } from "@/lib/format";
import { t } from "@/lib/i18n";
import { featureUnlocked } from "@/lib/license";
import { LockedFeature } from "@/components/app/LockedFeature";
import { settleWithin } from "@/lib/prefetch";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";

const RANGE_LABELS: Array<[ReportRange, string]> = [["today", "اليوم"], ["month", "الشهر"], ["all", "الكل"]];

export const Route = createFileRoute("/_authenticated/profit-rank")({
  // from/to (YYYY-MM-DD) carry the exact period picked on the reports screen, so this list
  // adds up to the number on the card that opened it — the same window, not a second rule.
  validateSearch: (
    s: Record<string, unknown>,
  ): { kind?: "item" | "invoice" | "customer" | undefined; range?: ReportRange | undefined; from?: string | undefined; to?: string | undefined } => {
    const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const from = day(s["from"]);
    const to = day(s["to"]);
    const kind =
      s["kind"] === "invoice"
        ? ("invoice" as const)
        : s["kind"] === "item"
          ? ("item" as const)
          : s["kind"] === "customer"
            ? ("customer" as const)
            : undefined;
    if (from && to) return { kind, range: "custom", from, to };
    const r = s["range"];
    return { kind, range: r === "today" || r === "month" || r === "all" ? r : undefined };
  },
  head: () => ({
    meta: [
      { title: "الأعلى ربحاً — المندوب" },
      { name: "description", content: "كل الأصناف أو كل الفواتير مرتبة من الأعلى ربحاً، لنفس الفترة اللي على كارت التقارير." },
      { property: "og:title", content: "الأعلى ربحاً — المندوب" },
      { property: "og:description", content: "الأصناف والفواتير مرتبة من الأعلى ربحاً." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({ range: search.range ?? "month", from: search.from, to: search.to }),
  loader: ({ context: { queryClient: qc }, deps }) =>
    settleWithin([
      qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso(deps.range, new Date(), deps.from && deps.to ? { from: deps.from, to: deps.to } : null))),
      qc.ensureQueryData(productsQuery()),
    ]),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="profits">
      <ProfitRankPage />
    </PermissionGate>
  ),
});

function ProfitRankPage() {
  // ربح الصنف وربح العميل من التقارير المتقدمة (مدفوعة). الشاشة بتفضل ظاهرة ومقفولة،
  // ومفيش قايمة أرقام بتتفتح من غير تفعيل.
  if (!featureUnlocked("advancedReports")) {
    return (
      <div>
        <PageHeader back title={t("الأرباح")} />
        <LockedFeature feature="advancedReports" />
      </div>
    );
  }
  return <ProfitRankLoaded />;
}

function ProfitRankLoaded() {
  const branchView = useBranchView();
  const { kind, range, from, to } = Route.useSearch();
  const which = kind ?? "item";
  const rangeKey: ReportRange = range ?? "month";
  const win = rangeKey === "custom" && from && to ? { from, to } : null;
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(rangeKey, new Date(), win)));
  // Unsent sales count here too, so the list adds up to the number on the card.
  const pending = usePendingInvoices();
  const withPending = useMemo(() => (pending.length ? [...pending, ...savedInvoices] : savedInvoices), [pending, savedInvoices]);
  // A return dated in this period can point at a sale dated before it. The profits screen fetches
  // that sale so the discount share the return earns back is not lost; without it here the two
  // screens would count the same return differently. Same fetch, same window, same number.
  const refIds = useMemo(() => {
    const have = new Set(withPending.map((i) => i.id));
    const ids = new Set<string>();
    for (const i of withPending) {
      if (i.invoice_type === "sale_return" && i.ref_invoice_id && !have.has(i.ref_invoice_id)) ids.add(i.ref_invoice_id);
    }
    return [...ids].sort();
  }, [withPending]);
  const { data: refInvoices = [] } = useQuery(invoicesByIdsQuery(refIds));
  // The ranking is about the branch on screen: an owner or manager working in one branch must not
  // find another branch's item at the top of his list. A rep's rows already come back as his own.
  const invoices = useMemo(
    () => filterByBranch(refInvoices.length ? [...withPending, ...refInvoices] : withPending, branchView),
    [withPending, refInvoices, branchView],
  );
  const { data: products } = useSuspenseQuery(productsQuery());
  // الصفر مش قيمة افتراضية: من غير الأصناف الأرباح ناقصة، والسطر بيقول كده.
  const productsMissing = useNotLoaded("products");
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const currency = currencyOf(settings);

  // نفس سبب `uncosted.tsx`: الدالة بتمشي على كل الفواتير وبنودها، ومن غير `useMemo` كانت بتتعاد
  // في كل رندر (كل حرف بحث، كل تبديل تبويب). الحساب مرة لكل تغيير في مدخلاته.
  /**
   * **التكلفة من نفس مصدر الكروت** (٣٠ ديسمبر ٢٠٢٦): الأرقام هنا كانت بتتحسب على `cost_price` الخام،
   * فالصنف اللي كارتِه صفر وسعره في فاتورة شراء (٢٦٥ صنف عند مينا) كان بيتحسب بصفر — والكارت جنبه
   * بيقيّمه بسعر الفاتورة. باراميتر `costOf` اختياري، فمفيش رقم بيتغيّر غير اللي الشاشة دي بتمرّره.
   */
  const invoiceCosts = useInvoicePurchaseCosts(products.some((p) => !(Number(p.cost_price) > 0)));
  const costOf = (p: { id: string; cost_price?: number | string | null }) => shownPurchaseCost(p, invoiceCosts.data).value;
  const rank = useMemo(
    () => profitRanking(invoices, products, rangeKey, win, undefined, costOf),
    [invoices, products, rangeKey, win, invoiceCosts.data],
  );
  const byCustomer = useMemo(
    () => (which === "customer" ? profitRankingByCustomer(invoices, products, rangeKey, win, undefined, costOf) : null),
    [which, invoices, products, rangeKey, win, invoiceCosts.data],
  );
  // حزام تاني: لو الدالة رجعت null (مستخدم مجاني) الشاشة بتقفل بدل ما تقرأ أرقام مش موجودة.
  if (!rank || (which === "customer" && !byCustomer)) {
    return (
      <div>
        <PageHeader back title={t("الأرباح")} />
        <LockedFeature feature="advancedReports" />
      </div>
    );
  }
  const rows = byCustomer ? byCustomer.customers : which === "item" ? rank.items : rank.invoices;
  // مفتاح اليوم بيتطبع بـ`formatDayKey`، مش `formatDate(`${day}T00:00:00`)`: التاني بيتقري
  // بتوقيت الموبايل، فموبايل بتوقيت شرق القاهرة كان بيعرض الفترة من يوم قبل بدايتها.
  const rangeLabel = win
    ? win.from === win.to
      ? t(formatDayKey(win.from))
      : `${formatDayKey(win.from)} → ${formatDayKey(win.to)}`
    : t(RANGE_LABELS.find(([k]) => k === rangeKey)?.[1] ?? "الكل");

  return (
    <div>
      <PageHeader
        back
        title={t(
          which === "item" ? "الصنف الأكثر ربحاً" : which === "customer" ? "العميل الأكثر ربحاً" : "الفاتورة الأكثر ربحاً",
        )}
      />
      {productsMissing && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("بيانات الأصناف لسه ما نزلتش على الجهاز — الأرقام تحت ناقصة، مش صفر.")}
        </p>
      )}
      <BranchLine view={branchView} />
      <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5 text-xs font-semibold text-muted-foreground">
        <Trophy className="size-4 shrink-0 text-success" />
        <span>{t("مرتبة من الأعلى ربحاً — {p} ({n})", { p: rangeLabel, n: String(rows.length) })}</span>
      </p>
      {/**
        * **الفاتورة بلا بنود بتتقال** (٢٨ ديسمبر ٢٠٢٦): ٢١٠ فاتورة على جهاز مينا مالهاش بنود، وكل
        * واحدة فيهم مش داخلة ترتيب الأصناف ولا التكلفة — الرقم أقل من الحقيقة، والشاشة كانت ساكتة.
        */}
      {/**
        * **البيع تحت التكلفة بيتقال** (٢٨ ديسمبر ٢٠٢٦): تقرير الربح كان بيطلع رقم أحمر بلا تفسير.
        * البند اللي سعره أقل من تكلفته بيتعدّ هنا، فيبان إن السالب جاي من قرار بيع مش من حساب غلط.
        */}
      {rank.belowCostLines > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-semibold leading-relaxed text-accent-foreground">
          <span>
            {t("{n} بند اتباع تحت التكلفة — الفرق {v} تحت سعر الشراء.", {
              n: String(rank.belowCostLines),
              v: String(Math.abs(rank.belowCostValue)),
            })}
          </span>
        </div>
      )}
      {rank.withoutLines > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-semibold leading-relaxed text-accent-foreground">
          <span>
            {t("{n} فاتورة في الفترة مالهاش بنود — مش داخلة في ترتيب الأصناف ولا التكلفة.", {
              n: String(rank.withoutLines),
            })}
          </span>
        </div>
      )}
      {rank.skippedLines > 0 && (
        <Link
          to="/uncosted"
          search={win ? { from: win.from, to: win.to } : { range: rangeKey === "custom" ? "all" : rangeKey }}
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep"
        >
          <span>{t("{n} من غير تكلفة مسجلة — مش محسوب في الترتيب. اضغط تشوف الأصناف وتسجّل سعر الشراء.", { n: arabicCount(rank.skippedLines, "بند", "بندين", "بنود") })}</span>
          <ChevronLeft className="size-4 shrink-0 ltr:rotate-180" />
        </Link>
      )}
      <div className="mt-3 space-y-2">
        {rows.length === 0 && <EmptyState>{byCustomer ? t("مفيش مبيعات في الفترة دي — مفيش عميل يتحسب.") : emptyRankText(rank, which === "customer" ? "item" : which)}</EmptyState>}
        {which === "item"
          ? rank.items.map((r, i) => (
              <Link
                key={`${r.productId ?? r.name}-${i}`}
                to="/products"
                search={{ id: r.productId ?? undefined }}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
              >
                <span className="w-6 shrink-0 text-center text-xs font-bold text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">{t("{n} وحدة", { n: String(r.units) })}</span>
                  {r.uncosted && (
                    <span className="mt-1 inline-block rounded-md bg-warning-soft px-1.5 py-0.5 text-xs font-bold text-accent-foreground">
                      {t("بلا تكلفة — مبيع بـ{v}، مش داخل في رقم الربح", { v: moneyWithCurrency(Number(r.uncostedSales) || 0, settings) })}
                    </span>
                  )}
                </span>
                <span className={`shrink-0 text-sm font-bold ${moneyTone(r.profit, r.profit >= 0 ? "text-success" : "text-destructive-deep")}`}><ProfitMoney value={r.profit} settings={settings} /></span>
              </Link>
            ))
          : byCustomer
          ? byCustomer.customers.map((r, i) => (
              <div key={`${r.partyId ?? r.name}-${i}`} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
                <span className="w-6 shrink-0 text-center text-xs font-bold text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t("باع لنا:")} <Money value={r.sales} settings={settings} /> · {t("{n} فاتورة", { n: String(r.invoices) })}
                    {" · "}
                    {r.margin === null ? t("الهامش: مش معروف") : t("الهامش: {p}٪", { p: formatPct(r.margin) })}
                  </span>
                </span>
                <span className={`shrink-0 text-sm font-bold ${moneyTone(r.profit, r.profit >= 0 ? "text-success" : "text-destructive-deep")}`}><ProfitMoney value={r.profit} settings={settings} /></span>
              </div>
            ))
          : rank.invoices.map((r, i) => (
              <Link
                key={r.id}
                to="/invoice/$id"
                params={{ id: r.id }}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
              >
                <span className="w-6 shrink-0 text-center text-xs font-bold text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{r.label}</span>
                  <span className="block text-xs text-muted-foreground">{formatDate(r.day)}</span>
                </span>
                <span className={`shrink-0 text-sm font-bold ${moneyTone(r.profit, r.profit >= 0 ? "text-success" : "text-destructive-deep")}`}><ProfitMoney value={r.profit} settings={settings} /></span>
                <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
              </Link>
            ))}
      </div>
    </div>
  );
}
