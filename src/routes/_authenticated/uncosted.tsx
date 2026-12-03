import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { invoicesWithLinesSinceQuery, productsQuery } from "@/lib/data";
import { usePendingInvoices } from "@/lib/pending";
import { reportFromIso, uncostedItems, type ReportRange } from "@/lib/accounting";
import { formatMoney } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";

import { t } from "@/lib/i18n";

const RANGE_LABELS: Array<[ReportRange, string]> = [["today", "اليوم"], ["month", "الشهر"], ["all", "الكل"]];

export const Route = createFileRoute("/_authenticated/uncosted")({
  validateSearch: (s: Record<string, unknown>): { range?: ReportRange | undefined } => {
    const r = s["range"];
    return { range: r === "today" || r === "month" || r === "all" ? r : undefined };
  },
  head: () => ({
    meta: [
      { title: "أصناف من غير تكلفة — المندوب" },
      { name: "description", content: "الأصناف التي اتباعت من غير سعر شراء مسجّل، عشان تسجّل التكلفة ويبقى الربح صح." },
      { property: "og:title", content: "أصناف من غير تكلفة — المندوب" },
      { property: "og:description", content: "أصناف اتباعت من غير تكلفة مسجّلة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loaderDeps: ({ search }) => ({ range: search.range ?? "month" }),
  loader: ({ context: { queryClient: qc }, deps }) =>
    Promise.all([qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso(deps.range))), qc.ensureQueryData(productsQuery())]),
  component: UncostedPage,
});

function UncostedPage() {
  const { range } = Route.useSearch();
  const rangeKey: ReportRange = range ?? "month";
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(rangeKey)));
  // Unsent sales count here too, so this list adds up to the number on the profits banner.
  const pending = usePendingInvoices();
  const invoices = pending.length ? [...pending, ...savedInvoices] : savedInvoices;
  const { data: products } = useSuspenseQuery(productsQuery());
  const [search, setSearch] = useState("");

  const rows = uncostedItems(invoices, products, rangeKey);
  const s = search.trim().toLowerCase();
  const list = rows.filter((r) => !s || r.name.toLowerCase().includes(s));
  const lines = rows.reduce((n, r) => n + r.lines, 0);
  const rangeLabel = t(RANGE_LABELS.find(([k]) => k === rangeKey)?.[1] ?? "الكل");

  return (
    <div>
      <PageHeader back title={t("أصناف من غير تكلفة")} />
      <p className="rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning">
        {t("{n} بند في {c} صنف ({p}) اتسابوا من الربح لأن مفيش سعر شراء مسجّل. اضغط على الصنف وسجّل سعر الشراء.", {
          n: String(lines),
          c: String(rows.length),
          p: rangeLabel,
        })}
      </p>
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن صنف...")} />
      </div>
      <div className="mt-3 space-y-2">
        {list.map((r) => (
          <Link
            key={r.productId ?? r.name}
            to="/products"
            search={{ id: r.productId ?? undefined }}
            className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{r.name}</p>
              <p className="text-xs text-muted-foreground">
                {t("{n} بند", { n: String(r.lines) })} {"\u2022"} {t("المباع (وحدة أساسية):")} {formatMoney(r.qty)} {"\u2022"} {formatMoney(r.sales)}
              </p>
            </div>
            <ChevronLeft className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        ))}
        {list.length === 0 && <EmptyState>{t("مفيش أصناف من غير تكلفة في الفترة دي")}</EmptyState>}
      </div>
    </div>
  );
}
