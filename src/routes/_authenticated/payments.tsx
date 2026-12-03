import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, HandCoins } from "lucide-react";
import { partiesQuery, paymentsQuery } from "@/lib/data";
import { formatDateTime, formatMoney, round2 } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import type { Payment } from "@/lib/types";

import { t } from "@/lib/i18n";

type Side = "all" | "in" | "out";
type PaySort = "newest" | "oldest" | "amountDesc" | "amountAsc";

const SIDES: Array<[Side, string]> = [
  ["all", "الكل"],
  ["in", "قبض من العملاء"],
  ["out", "صرف للموردين"],
];
const SORTS: Array<[PaySort, string]> = [
  ["newest", "الأحدث"],
  ["oldest", "الأقدم"],
  ["amountDesc", "المبلغ الأكثر"],
  ["amountAsc", "المبلغ الأقل"],
];

export const Route = createFileRoute("/_authenticated/payments")({
  validateSearch: (s: Record<string, unknown>): { side?: "in" | "out" | undefined } => ({
    side: s["side"] === "in" || s["side"] === "out" ? s["side"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "السندات والمدفوعات — المندوب" },
      { name: "description", content: "كل سندات القبض والصرف: من دفع، وكام، وبأي طريقة، وإمتى." },
      { property: "og:title", content: "السندات والمدفوعات — المندوب" },
      { property: "og:description", content: "سندات القبض والصرف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([qc.ensureQueryData(paymentsQuery()), qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(partiesQuery("suppliers"))]),
  component: PaymentsPage,
});

function PaymentsPage() {
  const { side: sideParam } = Route.useSearch();
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const [side, setSide] = useState<Side>(sideParam ?? "all");
  const [sort, setSort] = useState<PaySort>("newest");
  const [search, setSearch] = useState("");
  // A link from a report names the side it counted.
  useEffect(() => {
    if (sideParam) setSide(sideParam);
  }, [sideParam]);

  const s = search.trim().toLowerCase();
  const list = useMemo(() => {
    const rows = payments.filter((p) => {
      if (side !== "all" && p.party_type !== (side === "in" ? "customer" : "supplier")) return false;
      if (!s) return true;
      return [p.party_name, p.method, p.reference, p.notes, String(p.amount), formatMoney(Number(p.amount)), formatDateTime(p.created_at)]
        .join(" ")
        .toLowerCase()
        .includes(s);
    });
    const sorted = [...rows];
    if (sort === "oldest") sorted.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    else if (sort === "amountDesc") sorted.sort((a, b) => Number(b.amount) - Number(a.amount));
    else if (sort === "amountAsc") sorted.sort((a, b) => Number(a.amount) - Number(b.amount));
    else sorted.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    return sorted;
  }, [payments, side, s, sort]);

  const inTotal = round2(list.filter((p) => p.party_type === "customer").reduce((sum, p) => sum + Number(p.amount), 0));
  const outTotal = round2(list.filter((p) => p.party_type === "supplier").reduce((sum, p) => sum + Number(p.amount), 0));

  const row = (p: Payment) => {
    const body = (
      <>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{p.party_name || (p.party_type === "customer" ? t("عميل") : t("مورد"))}</p>
          <p className="truncate text-xs text-muted-foreground">
            {p.party_type === "customer" ? t("سند قبض") : t("سند صرف")}
            {p.method ? ` • ${p.method}` : ""}
            {p.reference ? ` • ${p.reference}` : ""}
            {" • "}
            {formatDateTime(p.created_at)}
          </p>
          {p.notes ? <p className="truncate text-[11px] text-muted-foreground">{p.notes}</p> : null}
        </div>
        <span className={`font-bold ${p.party_type === "customer" ? "text-success" : "text-info"}`}>{formatMoney(Number(p.amount))}</span>
      </>
    );
    const cls = "flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card";
    if (!p.party_id) return <div key={p.id} className={cls}>{body}</div>;
    return (
      <Link key={p.id} to="/statement/$kind/$id" params={{ kind: p.party_type === "customer" ? "customers" : "suppliers", id: p.party_id }} className={cls}>
        {body}
      </Link>
    );
  };

  return (
    <div>
      <PageHeader back title={t("السندات والمدفوعات")} />
      <div className="grid grid-cols-3 gap-1.5">
        {SIDES.map(([k, l]) => (
          <Button key={k} size="chip" variant={side === k ? "chipActive" : "chip"} className="w-full" onClick={() => setSide(k)}>
            {t(l)}
          </Button>
        ))}
      </div>
      <div className="mt-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو المبلغ أو الطريقة...")} />
      </div>
      <div className="mt-2">
        <p className="mb-1 text-[11px] text-muted-foreground">
          {t("الترتيب")}: <b className="text-primary">{t(SORTS.find(([k]) => k === sort)?.[1] ?? "الأحدث")}</b>
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {SORTS.map(([k, l]) => (
            <Button key={k} size="chip" variant={sort === k ? "chipActive" : "chip"} className="w-full" onClick={() => setSort(k)}>
              {t(l)}
            </Button>
          ))}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("قبض من العملاء")}</p>
          <p className="mt-1 text-base font-bold text-success">{formatMoney(inTotal)}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("صرف للموردين")}</p>
          <p className="mt-1 text-base font-bold text-info">{formatMoney(outTotal)}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("{n} سند", { n: formatMoney(list.length) })}</p>
      <div className="mt-2 space-y-2">
        {list.map(row)}
        {list.length === 0 && <EmptyState>{t("مفيش سندات بالفلتر ده")}</EmptyState>}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <HandCoins className="size-4" /> {t("اضغط على أي سند تفتح كشف حساب صاحبه.")}
        <ChevronLeft className="size-3.5" />
      </div>
    </div>
  );
}
