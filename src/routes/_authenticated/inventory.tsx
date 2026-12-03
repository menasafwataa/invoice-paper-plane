import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, Printer } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { productsQuery, settingsQuery, teamQuery } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import { inventoryHtml } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { toast } from "sonner";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { parseNumber } from "@/lib/format";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/inventory")({
  head: () => ({
    meta: [
      { title: "المخزون — المندوب" },
      { name: "description", content: "كميات الأصناف وقيمة المخزون والأصناف التي وصلت حد الطلب." },
      { property: "og:title", content: "المخزون — المندوب" },
      { property: "og:description", content: "كميات الأصناف وقيمة المخزون." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) => Promise.all([qc.ensureQueryData(productsQuery()), qc.ensureQueryData(settingsQuery()), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: Inventory,
});

function Inventory() {
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const qc = useQueryClient();
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  const [search, setSearch] = useState("");
  const [stocktake, setStocktake] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const applyStocktake = async () => {
    const changes = products.filter((p) => counts[p.id] !== undefined && counts[p.id] !== "" && parseNumber(counts[p.id] ?? "") !== Number(p.qty));
    if (changes.length === 0) { setStocktake(false); return; }
    setSaving(true);
    let failed = 0;
    for (const p of changes) {
      const { error } = await supabase.from("products").update({ qty: parseNumber(counts[p.id] ?? "") }).eq("id", p.id);
      if (error) failed++;
    }
    setSaving(false);
    await qc.invalidateQueries({ queryKey: ["products"] });
    setCounts({});
    setStocktake(false);
    if (failed) toast.error(t("تعذر تحديث {n} صنف", { n: String(failed) }));
    else toast.success(t("تم اعتماد الجرد ({n} صنف)", { n: String(changes.length) }));
  };
  const s = search.trim().toLowerCase();
  const filtered = products.filter((p) => !s || `${p.name} ${p.code ?? ""}`.toLowerCase().includes(s));
  const low = products.filter((p) => Number(p.qty) <= Number(p.min_qty));
  const value = products.reduce((t, p) => t + Number(p.qty) * Number(p.cost_price), 0);

  const print = () =>
    void printDoc(
      inventoryHtml(settings.store_name, products.map((p) => ({ name: p.name, unit: p.unit, qty: Number(p.qty), cost: Number(p.cost_price) })), settings.currency, settings),
    );

  return (
    <div>
      <PageHeader title={t("المخزون")} />
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("عدد الأصناف")} value={String(products.length)} />
        <Stat label={t("قيمة المخزون")} value={formatMoney(value)} />
        <Stat label={t("أصناف منخفضة")} value={String(low.length)} danger={low.length > 0} />
      </div>
      {isAdmin && (
        <Button className="mt-3 w-full" variant={stocktake ? "default" : "outline"} onClick={() => (stocktake ? applyStocktake() : setStocktake(true))} disabled={saving}>
          {saving ? t("جارٍ الحفظ...") : stocktake ? t("اعتماد الجرد") : t("بدء جرد المخزون")}
        </Button>
      )}
      <Button className="mt-3 w-full" variant="info" onClick={print} disabled={products.length === 0}>
        <Printer />  {t("طباعة تقرير المخزون")}
      </Button>
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن صنف...")} />
      </div>
      {low.length > 0 && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-destructive-soft p-3 text-sm font-semibold text-destructive">
          <AlertTriangle className="size-4" />  {t("تنبيه:")} {low.length}  {t("صنف وصل حد الطلب")}
        </div>
      )}
      <div className="mt-3 space-y-2">
        {filtered.map((p) => {
          const isLow = Number(p.qty) <= Number(p.min_qty);
          return (
            <Link key={p.id} to="/product-movement" search={{ id: p.id }} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{p.name}</p>
                <p className="text-xs text-muted-foreground">{p.unit}  {t("• بيع:")} {formatMoney(p.sale_price)}</p>
              </div>
              {stocktake ? (
                <Input className="h-9 w-24 text-center" inputMode="decimal" placeholder={formatMoney(p.qty)} value={counts[p.id] ?? ""} onChange={(e) => setCounts((c) => ({ ...c, [p.id]: e.target.value }))} onClick={(e) => e.preventDefault()} />
              ) : (
                <span className={`text-lg font-bold ${isLow ? "text-destructive" : "text-primary"}`}>{formatMoney(p.qty)}</span>
              )}
            </Link>
          );
        })}
        {filtered.length === 0 && <EmptyState>{t("لا توجد أصناف — أضفها من شاشة الأصناف")}</EmptyState>}
      </div>
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className={`rounded-xl border bg-card p-3 text-center shadow-card ${danger ? "border-destructive" : "border-border"}`}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`mt-1 text-base font-bold ${danger ? "text-destructive" : ""}`}>{value}</p>
    </div>
  );
}
