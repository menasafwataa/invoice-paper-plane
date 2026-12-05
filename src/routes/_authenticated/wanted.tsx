import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, PackageSearch } from "lucide-react";
import { setWantedStatus, wantedQuery } from "@/lib/data";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import type { WantedItem } from "@/lib/types";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/wanted")({
  head: () => ({
    meta: [
      { title: "مطلوب من العملاء — المندوب" },
      { description: "أصناف طلبها عملاء ومش موجودة، مجموعة في قائمة واحدة عشان تتشترى وتتبلّغ." },
      { property: "og:title", content: "مطلوب من العملاء — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) => qc.ensureQueryData(wantedQuery()),
  component: Wanted,
});

/** One item, one row: how many customers asked for it and who they are. */
interface Group {
  key: string;
  name: string;
  qty: number;
  rows: WantedItem[];
}

function groupByItem(rows: WantedItem[]): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    if (r.status === "done") continue;
    const key = (r.product_id ?? r.product_name.trim().toLowerCase()) as string;
    const g = map.get(key) ?? { key, name: r.product_name, qty: 0, rows: [] };
    g.qty += Number(r.qty) || 0;
    g.rows.push(r);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.rows.length - a.rows.length);
}

function Wanted() {
  const { data: wanted } = useSuspenseQuery(wantedQuery());
  const notLoaded = useNotLoaded("wanted");
  const qc = useQueryClient();
  const [search, setSearch] = useState("");

  const s = search.trim().toLowerCase();
  const groups = groupByItem(wanted).filter((g) => !s || `${g.name} ${g.rows.map((r) => r.customer_name ?? "").join(" ")}`.toLowerCase().includes(s));

  const done = async (rows: WantedItem[]) => {
    try {
      for (const r of rows) await setWantedStatus(r.id, "done");
      await qc.invalidateQueries({ queryKey: ["wanted"] });
      toast.success(t("اتشال من القائمة"));
    } catch {
      toast.error(t("تعذر التحديث"));
    }
  };

  return (
    <div>
      <PageHeader back title={t("مطلوب من العملاء")} />
      <div className="space-y-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالصنف أو اسم العميل")} />
        {groups.map((g) => (
          <div key={g.key} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold">{g.name}</p>
                <p className="text-xs text-muted-foreground">
                  {t("مطلوب من {n} عميل", { n: String(g.rows.length) })} • {t("الكمية")} {g.qty}
                </p>
                <p className="mt-1 truncate text-xs text-muted-foreground">{g.rows.map((r) => r.customer_name || t("بدون عميل")).join(" • ")}</p>
              </div>
              <PackageSearch className="size-5 shrink-0 text-primary" />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {g.rows.map((r) => (
                <span key={r.id} className="rounded-md bg-secondary px-2 py-0.5 text-[11px]">
                  {r.customer_name || t("بدون عميل")} — {r.qty}
                </span>
              ))}
            </div>
            <Button size="sm" variant="outline" className="mt-2 h-8 gap-1" onClick={() => void done(g.rows)}>
              <Check className="size-3.5" /> {t("تم — شيله من القائمة")}
            </Button>
          </div>
        ))}
        {groups.length === 0 && (notLoaded ? <NotLoadedState what={t("مطلوب من العملاء")} queryKey={["wanted"]} /> : <EmptyState>{t("مفيش طلبات على أصناف مش موجودة")}</EmptyState>)}
      </div>
    </div>
  );
}
