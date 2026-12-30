import { unitOf, unitSuffix } from "@/lib/units";
import { EMPTY_SETTINGS } from "@/lib/types";
import { PermissionGate } from "@/components/app/NotAllowed";
import { showsQueueWords } from "@/lib/local-only";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Calculator } from "lucide-react";
import { invoicesQuery, partiesQuery, productsQuery, settingsQuery } from "@/lib/data";
import { useProductsWithPending } from "@/lib/pending";
import { writeOrQueue } from "@/lib/write-queue";
import { lastPartyPrices } from "@/lib/accounting";
import { purchaseCostOrNull, shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { parseNumber, moneyWithCurrency } from "@/lib/format";
import { Money } from "@/components/app/Money";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { t } from "@/lib/i18n";
import { settleWithin } from "@/lib/prefetch";
import { isLocalOnly } from "@/lib/local-only";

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
    // `invoicesQuery()` (كل الفواتير) اتشالت من الـloader: التسعير بيعرض الأصناف والأسعار فورًا،
    // وأرقام المبيعات بتوصل بعد الرسم (٢٧ ديسمبر ٢٠٢٦).
    settleWithin([qc.ensureQueryData(productsQuery()), qc.ensureQueryData(settingsQuery()), qc.ensureQueryData(partiesQuery("customers"))]),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="products">
      <Pricing />
    </PermissionGate>
  ),
});

function Pricing() {
  // Including the prices typed on the device and not sent yet: the screen never shows a price it
  // has already replaced.
  const products = useProductsWithPending();
  const productsMissing = useNotLoaded("products");
  // **«لم يُبع لهذا التاجر» كدبة لما الفواتير مش على الجهاز**: `lastPartyPrices` بتقرا من
  // قايمة فاضية فبتطلع لكل صنف «مفيش سعر» — والمندوب يظبط سعر غلط (١٨ ديسمبر ٢٠٢٦).
  const invoicesMissing = useNotLoaded("invoices");
  const { data: settingsData } = useQuery(settingsQuery());
  const settings = settingsData ?? EMPTY_SETTINGS;
  const { data: invoices = [] } = useQuery(invoicesQuery());
  const { data: customers = [] } = useQuery(partiesQuery("customers"));
  const qc = useQueryClient();
  const [mode, setMode] = useState(settings.pricing_mode);
  const [partyName, setPartyName] = useState("");
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  const party = customers.find((c) => c.name.toLowerCase() === partyName.trim().toLowerCase()) ?? null;
  const partyPrices = useMemo(() => (party ? lastPartyPrices(party.id, invoices) : new Map<string, number>()), [party, invoices]);
  /**
   * **سعر الشراء من نفس مصدر كل شاشة** (٣٠ ديسمبر ٢٠٢٦): السطر كان بيقرا `cost_price` الخام، فالصنف
   * اللي سعره من آخر فاتورة شراء (٢٨٢ صنف عند مينا كارتهم صفر) بيقول هنا «الشراء: ٠» وهو نفس الصنف
   * اللي كارت المخزون والأصناف بيقيّموه بسعر الفاتورة. الشاشة دي اللي بيتحدد فيها سعر البيع، فالرقم
   * الغلط فيها بيخلّي القرار (هامش الربح) على رقم مش موجود.
   */
  const needsInvoiceCost = useMemo(() => products.some((p) => !(Number(p.cost_price) > 0)), [products]);
  const invoiceCosts = useInvoicePurchaseCosts(needsInvoiceCost);

  const saveAll = async () => {
    setSaving(true);
    const prices = Object.fromEntries(Object.entries(edits).map(([id, v]) => [id, v]));
    try {
      // On the device first: a price sheet is filled in a shop as often as not, and a price typed
      // here must not be lost because the signal went.
      const how = await writeOrQueue({ op: "sale_prices", args: { prices } });
      setEdits({});
      toast.success(how === "queued" ? (showsQueueWords() ? t("الأسعار اتحفظت على الموبايل — هتتبعت لوحدها") : t("الأسعار اتحفظت على الجهاز")) : t("تم حفظ أسعار البيع"));
      void qc.invalidateQueries({ queryKey: ["products"] });
    } catch {
      toast.error(t("تعذر حفظ الأسعار — راجعها وحاول تاني"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pb-20">
      <PageHeader back title={t("ضبط سعر البيع")} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant={mode === "global" ? "default" : "outline"} onClick={() => setMode("global")}>{t("آخر سعر بيع عام")}</Button>
        <Button variant={mode === "party" ? "info" : "outline"} onClick={() => setMode("party")}>{t("آخر سعر للتاجر")}</Button>
      </div>
      {mode === "party" && (
        <div className="mt-3 space-y-1.5">
          <p className="text-sm font-semibold">{t("اسم التاجر (العميل)")}</p>
          <Input list="pricing-customers" className="bg-card" placeholder={t("اكتب اسم التاجر...")} value={partyName} onChange={(e) => setPartyName(e.target.value)} />
          <datalist id="pricing-customers">{customers.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          {partyName.trim() && !party && <p className="text-xs text-muted-foreground">{t("مفيش عميل بالاسم ده")}</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {mode === "global" ? t("عدّل سعر البيع العام لكل صنف") : t("يظهر آخر سعر بيع للتاجر ده تحت كل صنف، وتقدر تعدّل السعر العام")}
      </p>
      <div className="mt-2 space-y-2">
        {products.map((p) => {
          const last = partyPrices.get(p.id);
          /**
           * **«الشراء: ٠ ج.م» مش رقم** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩): كارت الصنف بيقول «مش مسجّل» وشاشة
           * الأسعار كانت بتطبع صفر — نفس التعارض اللي اتقفل على ١٫٩٫٤٦٨ ورجع. صفر = مفيش سعر مسجّل.
           */
          const purchaseCost = purchaseCostOrNull(shownPurchaseCost(p, invoiceCosts.data));
          return (
            <div key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-card">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-bold break-words">{p.name}</p>
                <p className="text-xs text-muted-foreground">{t("الشراء:")} {purchaseCost === null ? t("مش مسجّل") : <Money value={purchaseCost} settings={settings} />}  {t("• الوحدة:")} {unitOf(p)}</p>
                {mode === "party" && party && (
                  invoicesMissing && !isLocalOnly() ? (
                    <p className="flex items-center gap-1 text-xs font-semibold text-warning-deep">
                      {t("آخر سعر مش متاح — الفواتير لسه ما نزلتش على الجهاز.")} <DownloadNowButton />
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-info">{last !== undefined ? t("آخر سعر لـ {name}: {v0}", { name: party.name, v0: moneyWithCurrency(last, settings) }) : t("لم يُبع لهذا التاجر")}</p>
                  )
                )}
              </div>
              <NumberField
                className="h-10 w-24 text-center"
                aria-label={t("سعر بيع {name}", { name: p.name })}
                value={edits[p.id] ?? Number(p.sale_price)}
                onValue={(v) => setEdits({ ...edits, [p.id]: v })}
              />
            </div>
          );
        })}
        {products.length === 0 && (productsMissing ? <NotLoadedState what={t("الأصناف")} queryKey={["products"]} /> : <EmptyState>{t("مفيش أصناف")}</EmptyState>)}
      </div>
      <div className="fixed inset-x-0 bottom-16 z-20 px-4">
        <div className="mx-auto max-w-lg">
          <Button size="xl" className="w-full shadow-float" onClick={saveAll} disabled={saving || Object.keys(edits).length === 0}>
            <Calculator /> {saving ? t("جارٍ الحفظ...") : t("حفظ كل الأسعار")}
          </Button>
        </div>
      </div>
    </div>
  );
}
