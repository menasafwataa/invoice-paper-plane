import { createFileRoute, Link } from "@tanstack/react-router";
import { shopName } from "@/lib/share";
import { PermissionGate } from "@/components/app/NotAllowed";
import { cairoDay } from "@/lib/cairo-time";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronLeft, FileDown, MessageCircle, Printer, TrendingUp, Users } from "lucide-react";
import { toast } from "sonner";
import { invoicesByIdsQuery, invoicesWithLinesSinceQuery, productsQuery, settingsQuery } from "@/lib/data";
import { rowsWithQueue, usePendingInvoices } from "@/lib/pending";
import { buildReport, inRange, documentProfit, reportFromIso, type ReportRange,
} from "@/lib/accounting";
import { AllPeriodsNote } from "@/components/app/AllPeriodsNote";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";
import { moneyWithCurrency, currencyOf, formatQty, round2, formatPct, arabicCount } from "@/lib/format";
import { Money, ProfitMoney, moneyTone } from "@/components/app/Money";
import { marginPct, profitIsUnknown } from "@/lib/profit-rank";
import type { Invoice } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";
import { logoSrc, openWhatsapp, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ExportXlsx } from "@/components/app/ExportXlsx";

import { t } from "@/lib/i18n";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { featureUnlocked } from "@/lib/license";
import { LockedFeature } from "@/components/app/LockedFeature";
import { settleWithin } from "@/lib/prefetch";
import { isLocalOnly } from "@/lib/local-only";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";

export const Route = createFileRoute("/_authenticated/profits")({
  head: () => ({
    meta: [
      { title: "الأرباح — المندوب" },
      { name: "description", content: "تقرير الربح لكل صنف ولكل عميل." },
      { property: "og:title", content: "الأرباح — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso("month"))),
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
    ]),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="profits">
      <ProfitsPage />
    </PermissionGate>
  ),
});

function ProfitsPage() {
  // الأرباح لكل صنف ولكل عميل هي «التقارير المتقدمة» — ميزة مدفوعة. الشاشة نفسها بتفضل موجودة
  // ومكتوب فيها إيه اللي جواها، مش بتختفي.
  if (!featureUnlocked("advancedReports")) {
    return (
      <div>
        <PageHeader title={t("الأرباح")} back />
        <LockedFeature feature="advancedReports" />
      </div>
    );
  }
  return <ProfitsLoaded />;
}

function ProfitsLoaded() {
  // The same period control every other report screen uses: a day, a week, a month, two dates or
  // everything. One way of deciding which period a figure belongs to, not a second one.
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("month"));
  const win = periodWindow(period);
  const range: ReportRange = win ? "custom" : "all";
  // Only the period on screen, with its lines: no more downloading every line ever written.
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(range, new Date(), win)));
  // Unsent sales count here too, so the profit he reads on the phone matches what he sold.
  const pending = usePendingInvoices();
  // The queue is part of the profits, the same way it is part of the reports.
  const branchView = useBranchView();
  const invoices = useMemo(() => filterByBranch(rowsWithQueue(savedInvoices, pending), branchView), [savedInvoices, pending, branchView]);
  const { data: products } = useSuspenseQuery(productsQuery());
  // الصفر مش قيمة افتراضية: لو الأصناف مش على الجهاز، الأرباح تحت ناقصة ومش أصفار حقيقية.
  const productsMissing = useNotLoaded("products");
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const [tab, setTab] = useState<"items" | "customers">("items");

  // The same discount figures the sales report shows, computed by the same function, so a discount
  // has one number on both screens. The profit below is already after them: a discount lowers what
  // the line earned, so this card explains the profit, it does not subtract from it again.
  /**
   * **التكلفة من نفس مصدر الكروت** (٣٠ ديسمبر ٢٠٢٦): الأرقام هنا كانت بتتحسب على `cost_price` الخام،
   * فالصنف اللي كارتِه صفر وسعره في فاتورة شراء (٢٦٥ صنف عند مينا) كان بيتحسب بصفر — والكارت جنبه
   * بيقيّمه بسعر الفاتورة. باراميتر `costOf` اختياري، فمفيش رقم بيتغيّر غير اللي الشاشة دي بتمرّره.
   */
  const invoiceCosts = useInvoicePurchaseCosts(products.some((p) => !(Number(p.cost_price) > 0)));
  const costOf = (p: { id: string; cost_price?: number | string | null }) => shownPurchaseCost(p, invoiceCosts.data).value;
  const disc = useMemo(
    () => buildReport(invoices, [], products, range, new Date(), [], win, [], [], costOf),
    [invoices, products, range, win, invoiceCosts.data],
  );
  const discountRows: Array<[string, number]> = (
    [
      [t("خصم البنود"), disc.lineDiscounts],
      [t("منه: عروض الكميات"), disc.promoDiscounts],
      [t("بونص مجاني (بقيمة البيع)"), disc.bonusValue],
      [t("خصم الفاتورة"), disc.discounts],
    ] as Array<[string, number]>
  ).filter(([, value]) => Math.abs(value) > 0.004);

  // A return dated in this period can point at a sale dated before it: that sale is fetched so the
  // discount share the return earns back is the same one the reports use.
  const refIds = useMemo(() => {
    const have = new Set(invoices.map((i) => i.id));
    const ids = new Set<string>();
    for (const i of invoices) {
      if (i.invoice_type === "sale_return" && i.ref_invoice_id && !have.has(i.ref_invoice_id)) ids.add(i.ref_invoice_id);
    }
    return [...ids].sort();
  }, [invoices]);
  const { data: refInvoices = [] } = useQuery(invoicesByIdsQuery(refIds));

  const { byItem, byCustomer, uncosted } = useMemo(() => {
    const byItem = new Map<string, { sold: number; profit: number; sales: number }>();
    const byCustomer = new Map<string, { name: string; sales: number; profit: number }>();
    let uncosted = 0;
    for (const inv of invoices) {
      if (!inRange(inv.created_at, range, new Date(), win)) continue;
      const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
      if (!sign) continue;
      const orig = sign < 0 && inv.ref_invoice_id ? (invoices.find((x) => x.id === inv.ref_invoice_id) ?? refInvoices.find((x) => x.id === inv.ref_invoice_id)) : undefined;
      // The same rule the reports use: discount shared by line value, its share back on a return.
      const pr = documentProfit(inv, orig);
      uncosted += pr.uncostedLines;
      for (const l of pr.lines) {
        // المفتاح `product_id` مش الاسم — نفس سبب `profit-rank`: صنفين بنفس الاسم ما يتجمّعوش، وصنف
        // اتغيّر اسمه ما يتقسمش.
        const itemKey = l.item.product_id ?? `name:${l.item.product_name}`;
        const cur = byItem.get(itemKey) ?? { sold: 0, profit: 0, sales: 0 };
        cur.sold += l.qty;
        cur.profit += l.profit;
        // المبيعات هي أساس الهامش: ربح البند ÷ اللي اتباع بيه (بعد خصم السطر).
        cur.sales += sign * Number(l.item.total);
        byItem.set(itemKey, cur);
      }
      // Two customers with one name are two customers: the id decides, the name is only shown.
      const key = inv.party_id ? `id:${inv.party_id}` : `name:${inv.party_name || ""}`;
      const c = byCustomer.get(key) ?? { name: inv.party_name || t("نقدي"), sales: 0, profit: 0 };
      c.sales += sign * Number(inv.total);
      c.profit += pr.total;
      byCustomer.set(key, c);
    }
    return { byItem, byCustomer, uncosted };
  }, [invoices, range, win, refInvoices]);

  const items = [...byItem.entries()].sort((a, b) => b[1].profit - a[1].profit);
  const customers: Array<[string, { sales: number; profit: number }]> = [...byCustomer.values()]
    .sort((a, b) => b.profit - a.profit)
    .map((c) => [c.name, c]);
  // الإجمالي = مجموع الصفوف زي ما بتتعرض (كل صف بيتقرّب لقرشين). قبل كده كان بيتجمع خام ويتقرّب
  // مرة واحدة، فلو الربح الخام فيه كسور أقل من قرش الصفوف ما بتجمعش على الإجمالي:
  // 100.004 + 66.664 + 122.224 = 288.892 → الصفوف 288.88 والإجمالي 288.89.
  const totalProfit = round2((tab === "items" ? items : customers).reduce((s, [, v]) => s + round2(v.profit), 0));
  const rangeLabel = periodLabelOf(period);
  const shown = tab === "items" ? items : customers;
  const reportDoc = () =>
    reportHtml(
      shopName(settings),
      `${t("تقرير الأرباح")} — ${rangeLabel}`,
      ([
        [
          tab === "items" ? t("ربح الأصناف") : t("ربح العميل"),
          profitIsUnknown(totalProfit, uncosted) ? `${t("مش معروف")} — ${t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)")}` : `${moneyWithCurrency(totalProfit, settings)}`,
        ],
        [t("عدد البنود"), String(shown.length)],
      ] as Array<[string, string]>)
        .concat(discountRows.map(([label, value]) => [label, `${moneyWithCurrency(value, settings)}`] as [string, string]))
        .concat(uncosted > 0 ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), String(uncosted)] as [string, string]] : [])
        .concat(shown.map(([name, v]) => [name, `${moneyWithCurrency(v.profit, settings)}`] as [string, string])),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
      [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "),
    );
  const reportText = () =>
    `${t("تقرير الأرباح")} — ${rangeLabel}\n------------------------\n` +
    shown.map(([name, v]) => `${name}: ${moneyWithCurrency(v.profit, settings)}`).join("\n") +
    `\n------------------------\n${t("الإجمالي")}: ${moneyWithCurrency(totalProfit, settings)}` +
    discountRows.map(([label, value]) => `\n${label}: ${moneyWithCurrency(value, settings)}`).join("") +
    (uncosted > 0 ? `\n${t("{n} من غير تكلفة مسجلة — مش محسوب في الربح.", { n: arabicCount(uncosted, "بند", "بندين", "بنود") })}` : "");
  const pdf = async () => {
    try {
      const { result } = await sharePdf(reportDoc(), `${t("تقرير الأرباح")}-${cairoDay(new Date())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  return (
    <div>
      <PageHeader back title={t("تقرير الأرباح")} />
      {productsMissing && !isLocalOnly() && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("بيانات الأصناف لسه ما نزلتش على الجهاز — الأرقام تحت ناقصة، مش صفر.")}
        </p>
      )}
      <BranchLine view={branchView} />
      <PeriodPicker value={period} onChange={setPeriod} />
      <AllPeriodsNote shown={!win} />
      <div className="mt-2 flex gap-1.5">
        <Button size="chip" variant={tab === "items" ? "chipActive" : "chip"} className="flex-1" onClick={() => setTab("items")}>
          <TrendingUp className="size-4" /> {t("حسب الصنف")}
        </Button>
        <Button size="chip" variant={tab === "customers" ? "chipActive" : "chip"} className="flex-1" onClick={() => setTab("customers")}>
          <Users className="size-4" /> {t("حسب العميل")}
        </Button>
      </div>
      {uncosted > 0 && (
        <Link
          to="/uncosted"
          search={win ? { from: win.from, to: win.to } : { range: "all" }}
          className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep"
        >
          <span>{t("{n} من غير تكلفة مسجلة — مش محسوب في الربح. اضغط تشوف الأصناف وتسجّل سعر الشراء.", { n: arabicCount(uncosted, "بند", "بندين", "بنود") })}</span>
          <ChevronLeft className="size-4 shrink-0 ltr:rotate-180" />
        </Link>
      )}
      <div className="mt-3 rounded-2xl bg-primary-fill p-4 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{tab === "items" ? t("ربح الأصناف") : t("ربح العميل")}{uncosted > 0 ? ` — ${t("ناقص: {n} من غير تكلفة", { n: arabicCount(uncosted, "بند", "بندين", "بنود") })}` : ""}</p>
        <p className="mt-1 font-display text-2xl font-extrabold">
          {profitIsUnknown(totalProfit, uncosted) ? t("مش معروف") : <Money value={totalProfit} settings={settings} />}
        </p>
      </div>
      {discountRows.length > 0 && (
        <div className="mt-2 rounded-xl border border-border bg-card p-3 shadow-card">
          <p className="text-xs font-semibold text-muted-foreground">{t("الخصومات في الفترة — الربح فوق محسوب بعدها")}</p>
          {discountRows.map(([label, value]) => (
            <div key={label} className="mt-1 flex items-center justify-between gap-2 text-sm">
              <span className="truncate text-muted-foreground">{label}</span>
              <span className={`shrink-0 font-bold ${moneyTone(value, "text-warning-deep")}`}><Money value={value} settings={settings} /></span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 flex gap-2">
        <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => void printDoc(reportDoc())} disabled={shown.length === 0}>
          <Printer className="size-4" /> {t("طباعة")}
        </Button>
        <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => void pdf()} disabled={shown.length === 0}>
          <FileDown className="size-4" /> {t("مشاركة PDF")}
        </Button>
        <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => openWhatsapp(reportText())} disabled={shown.length === 0}>
          <MessageCircle className="size-4" /> {t("مشاركة")}
        </Button>
        <ExportXlsx
          filename={`${t("تقرير الأرباح")}-${cairoDay(new Date())}`}
          sheetName={t("الأرباح")}
          // الملف بيحمل نفس اللي على الشاشة: الفترة، سطر لكل صنف/عميل، وبعده الإجمالي والخصومات
          // وعدد البنود اللي من غير تكلفة. قبل كده كان بيطلع الصفوف بس، فالإجمالي اللي على الشاشة
          // والـPDF مكانش موجود في الملف.
          rows={() => [
            [t("الفترة"), rangeLabel],
            [tab === "items" ? t("الصنف") : t("العميل"), t("الربح"), t("المبيعات"), t("الهامش %")],
            ...shown.map(([name, v]) => [name, v.profit, v.sales, marginPct(v.profit, v.sales) ?? ""]),
            [],
            [
              tab === "items" ? t("إجمالي ربح الأصناف") : t("إجمالي ربح العملاء"),
              profitIsUnknown(totalProfit, uncosted) ? t("مش معروف") : totalProfit,
            ],
            ...discountRows.map(([label, value]) => [label, value] as Array<string | number>),
            ...(uncosted > 0
              ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), uncosted] as Array<string | number>]
              : []),
          ]}
        />
      </div>
      <Link
        to="/profit-rank"
        // الفترة تمشي مع اللينك: كان بياخد `range` وبس، و`custom` مش قيمة معروفة على الشاشة
        // التانية، فالقايمة كانت تفتح على الشهر أو «كل الفترات» بينما الشاشة على فترة تانية
        // (مراجعة ١٩ ديسمبر ٢٠٢٦). دلوقتي التواريخ نفسها هي اللي بتسافر.
        search={win ? { kind: tab === "customers" ? "customer" : "item", from: win.from, to: win.to } : { kind: tab === "customers" ? "customer" : "item", range: "all" }}
        className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 shadow-card"
      >
        <span className="text-sm font-semibold">
          {tab === "customers" ? t("قايمة العملاء مرتبة بالربح") : t("قايمة الأصناف مرتبة بالربح")}
        </span>
        <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
      </Link>
      <div className="mt-3 space-y-2">
        {tab === "items" &&
          items.map(([name, v]) => (
            <div key={name} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{name}</p>
                <p className="text-xs text-muted-foreground">
                  {t("المباع (وحدة أساسية):")} {formatQty(v.sold)}
                  {" · "}
                  {marginPct(v.profit, v.sales) === null ? t("الهامش: مش معروف") : t("الهامش: {p}٪", { p: formatPct(marginPct(v.profit, v.sales)!) })}
                </p>
              </div>
              <span className={`font-bold ${moneyTone(v.profit, v.profit >= 0 ? "text-success" : "text-destructive-deep")}`}><ProfitMoney value={v.profit} settings={settings} /></span>
            </div>
          ))}
        {tab === "customers" &&
          customers.map(([name, v]) => (
            <div key={name} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{name}</p>
                <p className="text-xs text-muted-foreground">
                  {t("بيع:")} <Money value={v.sales} settings={settings} />
                  {" · "}
                  {marginPct(v.profit, v.sales) === null ? t("الهامش: مش معروف") : t("الهامش: {p}٪", { p: formatPct(marginPct(v.profit, v.sales)!) })}
                </p>
              </div>
              <span className={`font-bold ${moneyTone(v.profit, v.profit >= 0 ? "text-success" : "text-destructive-deep")}`}><ProfitMoney value={v.profit} settings={settings} /></span>
            </div>
          ))}
        {(tab === "items" ? items : customers).length === 0 && <EmptyState>{t("مفيش مبيعات في الفترة دي")}</EmptyState>}
      </div>
    </div>
  );
}
