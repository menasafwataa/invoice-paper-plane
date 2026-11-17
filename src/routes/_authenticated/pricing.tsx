import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Calculator } from "lucide-react";
import { invoicesQuery, partiesQuery, productsQuery, settingsQuery, updateSalePrices } from "@/lib/data";
import { lastPartyPrices } from "@/lib/accounting";
import { formatMoney, parseNumber } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/pricing")({
  head: () => ({
    meta: [
      { title: "ضبط سعر البيع — المندوب" },
      { name: "description", content: "تعديل سعر البيع العام لكل صنف أو عرض آخر سعر بيع لتاجر معين." },
      { property: "og:title", content: "ضبط سعر البيع — المندوب" },
      { property: "og:description", content: "تعديل أسعار البيع للأصناف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([qc.ensureQueryData(productsQuery()), qc.ensureQueryData(settingsQuery()), qc.ensureQueryData(invoicesQuery()), qc.ensureQueryData(partiesQuery("customers"))]),
  component: Pricing,
});

function Pricing() {
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: invoices } = useSuspenseQuery(invoicesQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const qc = useQueryClient();
  const [mode, setMode] = useState(settings.pricing_mode);
  const [partyName, setPartyName] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const party = customers.find((c) => c.name.toLowerCase() === partyName.trim().toLowerCase()) ?? null;
  const partyPrices = useMemo(() => (party ? lastPartyPrices(party.id, invoices) : new Map<string, number>()), [party, invoices]);

  const saveAll = async () => {
    setSaving(true);
    const prices = Object.fromEntries(Object.entries(edits).map(([id, v]) => [id, parseNumber(v)]));
    const failed = await updateSalePrices(prices);
    await qc.invalidateQueries({ queryKey: ["products"] });
    setSaving(false);
    if (failed) toast.error("تعذر حفظ بعض الأسعار");
    else {
      setEdits({});
      toast.success("تم حفظ أسعار البيع");
    }
  };

  return (
    <div className="pb-20">
      <PageHeader back title="ضبط سعر البيع" />
      <div className="grid grid-cols-2 gap-2">
        <Button variant={mode === "global" ? "default" : "outline"} onClick={() => setMode("global")}>آخر سعر بيع عام</Button>
        <Button variant={mode === "party" ? "info" : "outline"} onClick={() => setMode("party")}>آخر سعر للتاجر</Button>
      </div>
      {mode === "party" && (
        <div className="mt-3 space-y-1.5">
          <p className="text-sm font-semibold">اسم التاجر (العميل)</p>
          <Input list="pricing-customers" className="bg-card" placeholder="اكتب اسم التاجر..." value={partyName} onChange={(e) => setPartyName(e.target.value)} />
          <datalist id="pricing-customers">{customers.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          {partyName.trim() && !party && <p className="text-xs text-muted-foreground">لا يوجد عميل بهذا الاسم</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {mode === "global" ? "عدّل سعر البيع العام لكل صنف" : "يظهر آخر سعر بيع لهذا التاجر تحت كل صنف، ويمكنك تعديل السعر العام"}
      </p>
      <div className="mt-2 space-y-2">
        {products.map((p) => {
          const last = partyPrices.get(p.id);
          return (
            <div key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{p.name}</p>
                <p className="text-xs text-muted-foreground">الشراء: {formatMoney(p.cost_price)} • الوحدة: {p.unit}</p>
                {mode === "party" && party && (
                  <p className="text-xs font-semibold text-info">{last !== undefined ? `آخر سعر لـ ${party.name}: ${formatMoney(last)}` : "لم يُبع لهذا التاجر"}</p>
                )}
              </div>
              <Input
                className="h-10 w-24 text-center"
                inputMode="decimal"
                aria-label={`سعر بيع ${p.name}`}
                value={edits[p.id] ?? String(p.sale_price)}
                onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })}
              />
            </div>
          );
        })}
        {products.length === 0 && <EmptyState>لا توجد أصناف</EmptyState>}
      </div>
      <div className="fixed inset-x-0 bottom-16 z-20 px-4">
        <div className="mx-auto max-w-lg">
          <Button size="xl" className="w-full shadow-float" onClick={saveAll} disabled={saving || Object.keys(edits).length === 0}>
            <Calculator /> {saving ? "جارٍ الحفظ..." : "حفظ كل الأسعار"}
          </Button>
        </div>
      </div>
    </div>
  );
}
