import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Banknote, Hourglass, MessageCircle, Share2, TrendingDown, TrendingUp, Truck, Wallet } from "lucide-react";
import { expensesQuery, invoicesQuery, productsQuery, settingsQuery } from "@/lib/data";
import { buildReport, type ReportRange } from "@/lib/accounting";
import { formatMoney } from "@/lib/format";
import { openWhatsapp, shareText } from "@/lib/share";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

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
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([qc.ensureQueryData(invoicesQuery()), qc.ensureQueryData(expensesQuery()), qc.ensureQueryData(productsQuery()), qc.ensureQueryData(settingsQuery())]),
  component: Reports,
});

const RANGES: Array<[ReportRange, string]> = [["today", "اليوم"], ["month", "الشهر"], ["all", "الكل"]];

function Reports() {
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const { data: expenses } = useSuspenseQuery(expensesQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const [range, setRange] = useState<ReportRange>("month");
  const r = buildReport(invoices, expenses, products, range);
  const netSales = r.sales - r.returns;

  const text = () => {
    const period = range === "today" ? t("اليوم") : range === "month" ? t("هذا الشهر") : t("الكل");
    return (
      t("تقرير {period} — {store_name}\n------------------------\n", { period: period, store_name: settings.store_name }) +
      t("المبيعات: {v0}\nالمرتجعات: {v1}\nصافي المبيعات: {v2}\n", { v0: formatMoney(r.sales), v1: formatMoney(r.returns), v2: formatMoney(netSales) }) +
      t("المشتريات: {v0}\nالمصروفات: {v1}\n", { v0: formatMoney(r.purchases), v1: formatMoney(r.expenses) }) +
      t("الربح الإجمالي: {v0}\nصافي الربح: {v1} {currency}\nعدد الفواتير: {count}", { v0: formatMoney(r.grossProfit), v1: formatMoney(r.netProfit), currency: settings.currency, count: r.count })
    );
  };

  const metrics = [
    { label: t("المبيعات"), value: r.sales, icon: TrendingUp, cls: "text-success" },
    { label: t("المرتجعات"), value: r.returns, icon: TrendingDown, cls: "text-destructive" },
    { label: t("المشتريات"), value: r.purchases, icon: Truck, cls: "text-warning" },
    { label: t("المصروفات"), value: r.expenses, icon: Wallet, cls: "text-info" },
    { label: t("نقدي محصّل"), value: r.cashIn, icon: Banknote, cls: "text-success" },
    { label: t("آجل مستحق"), value: r.creditOut, icon: Hourglass, cls: "text-warning" },
  ];

  return (
    <div>
      <PageHeader title={t("التقارير")} />
      <div className="flex gap-1.5">
        {RANGES.map(([k, l]) => (
          <Button key={k} size="chip" variant={range === k ? "chipActive" : "chip"} className="flex-1" onClick={() => setRange(k)}>
            {t(l)}
          </Button>
        ))}
      </div>
      <div className="mt-3 rounded-2xl bg-primary p-5 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{t("صافي المبيعات")}</p>
        <p className="mt-1 font-display text-3xl font-extrabold">{formatMoney(netSales)} <span className="text-base">{settings.currency}</span></p>
        <p className="mt-1 text-xs opacity-80">{r.count}  {t("فاتورة بيع")}</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {metrics.map((m) => (
          <div key={m.label} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <m.icon className={`size-5 ${m.cls}`} />
            <p className="mt-1.5 text-xs text-muted-foreground">{m.label}</p>
            <p className={`text-lg font-bold ${m.cls}`}>{formatMoney(m.value)}</p>
          </div>
        ))}
        <div className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("الربح الإجمالي")}</p>
          <p className="text-lg font-bold text-primary">{formatMoney(r.grossProfit)}</p>
        </div>
        <div className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("صافي الربح (بعد المصروفات)")}</p>
          <p className="text-lg font-bold text-primary">{formatMoney(r.netProfit)}</p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="whatsapp" className="flex-1" onClick={() => openWhatsapp(text())}>
          <MessageCircle />  {t("إرسال واتساب")}
        </Button>
        <Button variant="info" className="flex-1" onClick={async () => (await shareText(text())) === "copied" && toast.success(t("تم نسخ التقرير"))}>
          <Share2 />  {t("مشاركة")}
        </Button>
      </div>
    </div>
  );
}
