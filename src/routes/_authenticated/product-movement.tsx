import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronLeft, MessageCircle, Printer } from "lucide-react";
import { invoicesQuery, productsQuery, settingsQuery } from "@/lib/data";
import { openWhatsapp, reportHtml } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { Button } from "@/components/ui/button";
import { productMovements } from "@/lib/accounting";
import { formatDateTime, formatMoney } from "@/lib/format";
import { INVOICE_TYPE_LABELS } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { PeriodPicker, newPeriod, periodLabel as periodLabelOf, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";

import { t } from "@/lib/i18n";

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
  loader: ({ context: { queryClient: qc } }) => Promise.all([qc.ensureQueryData(productsQuery()), qc.ensureQueryData(invoicesQuery())]),
  component: ProductMovement,
});

function ProductMovement() {
  const { id } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const [search, setSearch] = useState("");
  // All of the item's history until he picks a period, so nothing disappears on opening it.
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("all"));
  const selected = id ? products.find((p) => p.id === id) ?? null : null;

  if (selected) {
    const all = productMovements(selected.id, invoices);
    const win = periodWindow(period);
    const inWindow = (m: (typeof all)[number]) => {
      if (!win) return true;
      const t = new Date(m.date).getTime();
      return t >= new Date(`${win.from}T00:00:00`).getTime() && t <= new Date(`${win.to}T00:00:00`).getTime() + 86_400_000 - 1;
    };
    const moves = all.filter(inWindow);
    const net = (m: (typeof all)[number]) => m.inQty - m.outQty;
    // The item's balance today is a fact; the balance at the end of a past period is that fact
    // with everything that happened after it taken back off. Opening is closing minus the period.
    const afterNet = win ? all.filter((m) => new Date(m.date).getTime() > new Date(`${win.to}T00:00:00`).getTime() + 86_400_000 - 1).reduce((s, m) => s + net(m), 0) : 0;
    const closing = Number(selected.qty) - afterNet;
    const opening = win ? closing - moves.reduce((s, m) => s + net(m), 0) : closing;
    const totalIn = moves.reduce((s, m) => s + m.inQty, 0);
    const totalOut = moves.reduce((s, m) => s + m.outQty, 0);
    const moveText = () =>
      `${t("حركة الصنف")}: ${selected.name}\n${t("الفترة")}: ${periodLabelOf(period)}\n------------------------\n` +
      moves.map((m) => `${INVOICE_TYPE_LABELS[m.type]}${m.number ? ` — ${m.number}` : ""} • ${m.party || "—"} • ${formatDateTime(m.date)}: ${m.inQty > 0 ? "+" : "-"}${formatMoney(m.inQty > 0 ? m.inQty : m.outQty)}`).join("\n") +
      `\n------------------------\n${t("داخل")}: ${formatMoney(totalIn)}  ${t("خارج")}: ${formatMoney(totalOut)}\n${t("الرصيد الحالي")}: ${formatMoney(selected.qty)} ${selected.unit}`;
    const moveDoc = () =>
      reportHtml(
        settings.store_name || t("مبيعاتي"),
        `${t("حركة الصنف")} — ${selected.name} — ${periodLabelOf(period)}`,
        ([
          [t("داخل"), `${formatMoney(totalIn)} ${selected.unit}`],
          [t("خارج"), `${formatMoney(totalOut)} ${selected.unit}`],
          [t("الرصيد الحالي"), `${formatMoney(selected.qty)} ${selected.unit}`],
        ] as Array<[string, string]>)
          .concat(moves.map((m) => [`${INVOICE_TYPE_LABELS[m.type]}${m.number ? ` — ${m.number}` : ""} • ${m.party || "—"} • ${formatDateTime(m.date)}`, `${m.inQty > 0 ? "+" : "-"}${formatMoney(m.inQty > 0 ? m.inQty : m.outQty)}`] as [string, string])),
        settings.currency,
        null,
        [settings.phone, settings.address].filter(Boolean).join(" — "),
      );
    return (
      <div>
        <PageHeader back title={selected.name} subtitle={t("حركة الصنف")} />
        <PeriodPicker value={period} onChange={setPeriod} />
        <div className={`mt-2 grid gap-2 ${win ? "grid-cols-2" : "grid-cols-3"}`}>
          {win && <Mini label={t("رصيد أول الفترة")} value={`${formatMoney(opening)} ${selected.unit}`} cls="text-muted-foreground" />}
          <Mini label={t("داخل")} value={formatMoney(totalIn)} cls="text-success" />
          <Mini label={t("خارج")} value={formatMoney(totalOut)} cls="text-destructive" />
          <Mini label={win ? t("رصيد آخر الفترة") : t("الرصيد الحالي")} value={`${formatMoney(win ? closing : selected.qty)} ${selected.unit}`} cls="text-primary" />
        </div>
        <div className="mt-2 flex gap-2">
          <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => void printDoc(moveDoc())}><Printer className="size-4" /> {t("طباعة")}</Button>
          <Button variant="outline" className="h-11 flex-1 gap-1" onClick={() => openWhatsapp(moveText())}><MessageCircle className="size-4" /> {t("مشاركة")}</Button>
        </div>
        <div className="mt-3 space-y-2">
          {moves.map((m, i) => (
            <Link key={i} to="/invoice/$id" params={{ id: m.invoiceId }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{INVOICE_TYPE_LABELS[m.type]} {m.number ? `— ${m.number}` : ""}</p>
                <p className="truncate text-xs text-muted-foreground">{m.party || "—"} • {formatDateTime(m.date)}</p>
              </div>
              <div className="text-end">
                {m.inQty > 0 && <p className="font-bold text-success">+{formatMoney(m.inQty)}</p>}
                {m.outQty > 0 && <p className="font-bold text-destructive">-{formatMoney(m.outQty)}</p>}
                <p className="text-xs text-muted-foreground">{formatMoney(m.total)}</p>
              </div>
            </Link>
          ))}
          {moves.length === 0 && <EmptyState>{t("لا توجد حركات لهذا الصنف")}</EmptyState>}
        </div>
      </div>
    );
  }

  const s = search.trim().toLowerCase();
  const list = products.filter((p) => !s || `${p.name} ${p.code ?? ""}`.toLowerCase().includes(s));
  return (
    <div>
      <PageHeader back title={t("حركة الصنف")} />
      <SearchBox value={search} onChange={setSearch} placeholder={t("ابحث عن صنف...")} />
      <div className="mt-3 space-y-2">
        {list.map((p) => (
          <button key={p.id} type="button" onClick={() => navigate({ search: { id: p.id } })} className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3.5 text-start shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{p.name}</p>
              <p className="text-xs text-muted-foreground">{t("الرصيد:")} {formatMoney(p.qty)} {p.unit}</p>
            </div>
            <ChevronLeft className="size-5 text-muted-foreground ltr:rotate-180" />
          </button>
        ))}
        {list.length === 0 && <EmptyState>{t("لا توجد أصناف")}</EmptyState>}
      </div>
    </div>
  );
}

function Mini({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`mt-1 text-sm font-bold ${cls}`}>{value}</p>
    </div>
  );
}
