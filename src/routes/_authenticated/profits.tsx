import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { TrendingUp, Users } from "lucide-react";
import { invoicesWithLinesSinceQuery, productsQuery, settingsQuery } from "@/lib/data";
import { usePendingInvoices } from "@/lib/pending";
import { inRange, lineCost, lineHasCost, reportFromIso, type ReportRange } from "@/lib/accounting";
import { formatMoney } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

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
    Promise.all([
      qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso("month"))),
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
    ]),
  component: ProfitsPage,
});

const RANGES: Array<[ReportRange, string]> = [["today", "اليوم"], ["month", "الشهر"], ["all", "الكل"]];

function ProfitsPage() {
  const [range, setRange] = useState<ReportRange>("month");
  // Only the period on screen, with its lines: no more downloading every line ever written.
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(range)));
  // Unsent sales count here too, so the profit he reads on the phone matches what he sold.
  const pending = usePendingInvoices();
  const invoices = pending.length ? [...pending, ...savedInvoices] : savedInvoices;
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const [tab, setTab] = useState<"items" | "customers">("items");

  const { byItem, byCustomer, uncosted } = useMemo(() => {
    const costMap = new Map<string, number>();
    for (const p of products) costMap.set(p.id, Number(p.cost_price) || 0);
    const byItem = new Map<string, { sold: number; profit: number }>();
    const byCustomer = new Map<string, { sales: number; profit: number }>();
    let uncosted = 0;
    for (const inv of invoices) {
      if (!inRange(inv.created_at, range)) continue;
      const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
      if (!sign) continue;
      let invProfit = 0;
      for (const it of inv.invoice_items ?? []) {
        // No recorded cost: the sale is not profit, so the line is left out and counted.
        if (!lineHasCost(it, costMap)) { uncosted++; continue; }
        const cost = lineCost(it, costMap);
        const lineProfit = Number(it.total) - Number(it.qty) * cost;
        invProfit += lineProfit;
        const cur = byItem.get(it.product_name) ?? { sold: 0, profit: 0 };
        cur.sold += sign * Number(it.qty) * (Number(it.unit_factor) || 1);
        cur.profit += sign * lineProfit;
        byItem.set(it.product_name, cur);
      }
      // Invoice-level discount reduces the customer's profit; extra charges raise it.
      invProfit = invProfit - sign * (Number(inv.discount) || 0) + sign * (Number(inv.extra_total) || 0);
      const key = inv.party_name || t("نقدي");
      const c = byCustomer.get(key) ?? { sales: 0, profit: 0 };
      c.sales += sign * Number(inv.total);
      c.profit += sign * invProfit;
      byCustomer.set(key, c);
    }
    return { byItem, byCustomer, uncosted };
  }, [invoices, products, range]);

  const items = [...byItem.entries()].sort((a, b) => b[1].profit - a[1].profit);
  const customers = [...byCustomer.entries()].sort((a, b) => b[1].profit - a[1].profit);
  const totalProfit = (tab === "items" ? items : customers).reduce((s, [, v]) => s + v.profit, 0);

  return (
    <div>
      <PageHeader back title={t("تقرير الأرباح")} />
      <div className="flex gap-1.5">
        {RANGES.map(([k, l]) => (
          <Button key={k} size="chip" variant={range === k ? "chipActive" : "chip"} className="flex-1" onClick={() => setRange(k)}>{t(l)}</Button>
        ))}
      </div>
      <div className="mt-2 flex gap-1.5">
        <Button size="chip" variant={tab === "items" ? "chipActive" : "chip"} className="flex-1" onClick={() => setTab("items")}>
          <TrendingUp className="size-4" /> {t("حسب الصنف")}
        </Button>
        <Button size="chip" variant={tab === "customers" ? "chipActive" : "chip"} className="flex-1" onClick={() => setTab("customers")}>
          <Users className="size-4" /> {t("حسب العميل")}
        </Button>
      </div>
      {uncosted > 0 && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning">
          {t("{n} بند من غير تكلفة مسجلة — مش محسوب في الربح. سجّل سعر الشراء للصنف عشان الربح يبقى صح.", { n: uncosted })}
        </p>
      )}
      <div className="mt-3 rounded-2xl bg-primary p-4 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{tab === "items" ? t("ربح الأصناف") : t("ربح العميل")}</p>
        <p className="mt-1 font-display text-2xl font-extrabold">{formatMoney(totalProfit)} <span className="text-base">{settings.currency}</span></p>
      </div>
      <div className="mt-3 space-y-2">
        {tab === "items" &&
          items.map(([name, v]) => (
            <div key={name} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{name}</p>
                <p className="text-xs text-muted-foreground">{t("المباع (وحدة أساسية):")} {formatMoney(v.sold)}</p>
              </div>
              <span className={`font-bold ${v.profit >= 0 ? "text-success" : "text-destructive"}`}>{formatMoney(v.profit)}</span>
            </div>
          ))}
        {tab === "customers" &&
          customers.map(([name, v]) => (
            <div key={name} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{name}</p>
                <p className="text-xs text-muted-foreground">{t("المبيعات:")} {formatMoney(v.sales)}</p>
              </div>
              <span className={`font-bold ${v.profit >= 0 ? "text-success" : "text-destructive"}`}>{formatMoney(v.profit)}</span>
            </div>
          ))}
        {(tab === "items" ? items : customers).length === 0 && <EmptyState>{t("لا توجد مبيعات في هذه الفترة")}</EmptyState>}
      </div>
    </div>
  );
}
