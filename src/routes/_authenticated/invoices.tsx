import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Plus } from "lucide-react";
import { invoicesQuery } from "@/lib/data";
import { INVOICE_TYPE_LABELS, type InvoiceType } from "@/lib/types";
import { formatDateTime, formatMoney } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/invoices")({
  head: () => ({
    meta: [
      { title: "الفواتير — المندوب" },
      { name: "description", content: "كل فواتير البيع والشراء والمرتجعات مع البحث بالاسم أو التاريخ أو الرقم." },
      { property: "og:title", content: "الفواتير — المندوب" },
      { property: "og:description", content: "كل فواتير البيع والشراء والمرتجعات." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(invoicesQuery()),
  component: InvoicesPage,
});

const FILTERS: Array<{ key: InvoiceType | "all"; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "cash_sale", label: "نقدي" },
  { key: "credit_sale", label: "آجل" },
  { key: "purchase", label: "مشتريات" },
  { key: "sale_return", label: "مرتجع بيع" },
  { key: "purchase_return", label: "مرتجع شراء" },
];

export const TYPE_BADGE: Record<InvoiceType, string> = {
  cash_sale: "bg-tile-1",
  credit_sale: "bg-tile-4",
  purchase: "bg-tile-2",
  sale_return: "bg-tile-3",
  purchase_return: "bg-tile-8",
};

function InvoicesPage() {
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const [filter, setFilter] = useState<InvoiceType | "all">("all");
  const [search, setSearch] = useState("");

  const s = search.trim().toLowerCase();
  const filtered = invoices.filter((inv) => {
    if (filter !== "all" && inv.invoice_type !== filter) return false;
    if (!s) return true;
    const hay = [inv.number, inv.party_name, INVOICE_TYPE_LABELS[inv.invoice_type], formatDateTime(inv.created_at), new Date(inv.created_at).toLocaleDateString("en-GB"), String(inv.total), formatMoney(inv.total)]
      .join(" ")
      .toLowerCase();
    return hay.includes(s);
  });

  return (
    <div>
      <PageHeader
        title={t("الفواتير")}
        actions={
          <Button asChild size="icon" className="rounded-xl" aria-label={t("فاتورة بيع جديدة")}>
            <Link to="/new-invoice" search={{ type: "sale" }}><Plus className="size-5" /></Link>
          </Button>
        }
      />
      <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو التاريخ أو رقم الفاتورة أو المبلغ")} />
      <div className="mt-3 flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Button key={f.key} size="chip" variant={filter === f.key ? "chipActive" : "chip"} onClick={() => setFilter(f.key)}>
            {t(f.label)}
          </Button>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        {filtered.map((inv) => (
          <Link key={inv.id} to="/invoice/$id" params={{ id: inv.id }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <span className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold text-tile-foreground ${TYPE_BADGE[inv.invoice_type]}`}>
                {INVOICE_TYPE_LABELS[inv.invoice_type]}
              </span>
              <p className="mt-1 text-sm font-bold">{inv.number}</p>
              <p className="truncate text-xs text-muted-foreground">{inv.party_name || t("نقدي")} • {formatDateTime(inv.created_at)}</p>
            </div>
            <span className="text-lg font-bold text-primary">{formatMoney(inv.total)}</span>
          </Link>
        ))}
        {filtered.length === 0 && <EmptyState>{t("لا توجد فواتير. اضغط + لإنشاء فاتورة جديدة.")}</EmptyState>}
      </div>
    </div>
  );
}
