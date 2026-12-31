import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Gift, Trash2 } from "lucide-react";
import { productsQuery, promotionsQuery, savePromotion, teamQuery } from "@/lib/data";
import { applyQueuedPromotionWrites, usePendingWrites } from "@/lib/pending";
import { writeOrQueue } from "@/lib/write-queue";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { isStopped } from "@/lib/types";
import { promoActive, promoLabel } from "@/lib/promotions";
import { parseNumber } from "@/lib/format";
import { cairoDay } from "@/lib/cairo-time";
import { NumberField } from "@/components/app/NumberField";
import { DateField } from "@/components/app/DateField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useDenied } from "@/components/app/NotAllowed";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/promotions")({
  head: () => ({
    meta: [
      { title: "عروض الكميات — المندوب" },
      { name: "description", content: "خصم أو بونص تلقائي عند شراء كمية معينة من صنف." },
      { property: "og:title", content: "عروض الكميات — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([qc.ensureQueryData(productsQuery()), qc.ensureQueryData(promotionsQuery()), qc.ensureQueryData(teamQuery())]),
  component: Promotions,
});

// The Cairo day: `toISOString` is UTC, so before 2 AM in Cairo it still says yesterday and an
// offer that starts today reads as not started yet.
const todayStr = () => cairoDay(new Date());
type Kind = "percent" | "amount" | "bonus";

/**
 * البوابة: العروض بتغيّر أسعار البيع، وصلاحيتها هي صلاحية «قوائم الأسعار». من غيرها الشاشة تقول
 * «مش متاح لك» بدل ما تفتح وتسمح بتعديل الأسعار لمين ما عندوش الصلاحية (مراجعة ١٩ ديسمبر ٢٠٢٦).
 */
function Promotions() {
  const denied = useDenied("price_lists", "عروض الكميات");
  if (denied) return denied;
  return <PromotionsBody />;
}

function PromotionsBody() {
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: promos } = useSuspenseQuery(promotionsQuery());
  // A promotion deleted here leaves the list in the same tap.
  const writes = usePendingWrites();
  // العرض اللي لسه على الجهاز بيدخل القايمة (كان بيقول «تم حفظ العرض» ويختفي لحد المزامنة).
  const rows = applyQueuedPromotionWrites(promos, writes);
  const notLoaded = useNotLoaded("promotions");
  const { data: team } = useSuspenseQuery(teamQuery());
  const qc = useQueryClient();
  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState<string | null>(null);
  const [minQty, setMinQty] = useState(0);
  const [kind, setKind] = useState<Kind>("percent");
  const [value, setValue] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [saving, setSaving] = useState(false);

  const nameOf = (id: string) => products.find((p) => p.id === id)?.name ?? "—";
  const matches = search.trim() && !productId ? products.filter((p) => !isStopped(p) && normalizeArabicName(p.name).includes(normalizeArabicName(search))).slice(0, 6) : [];
  const refresh = () => qc.invalidateQueries({ queryKey: ["promotions"] });

  const add = async () => {
    const mq = minQty;
    const v = value;
    /**
     * **الرفض بيسمّي الحقل الناقص** (٣١ ديسمبر ٢٠٢٦، بلاغ من الشاشة): كان بيقول «اكتب الكمية
     * والقيمة» للاتنين مع بعض، وقبلها «اختار الصنف» حتى لو الاسم مكتوب في خانة البحث — فاللي
     * بيقرا الرسالة يدوّر على الغلط في المكان الغلط. كل شرط بقى بيسمّي حقله هو.
     */
    if (!productId) {
      toast.error(search.trim() ? t("اختار الصنف من القايمة اللي تحت البحث") : t("اختار الصنف"));
      return;
    }
    if (mq <= 0) { toast.error(t("اكتب أقل كمية")); return; }
    if (v <= 0) {
      toast.error(
        kind === "percent"
          ? t("اكتب النسبة ٪")
          : kind === "amount"
            ? t("اكتب المبلغ المخصوم من سعر الوحدة")
            : t("اكتب عدد الوحدات المجانية"),
      );
      return;
    }
    if (kind === "percent" && v > 100) { toast.error(t("النسبة لا تزيد عن 100")); return; }
    setSaving(true);
    try {
      const how = await writeOrQueue({ op: "promotion", args: { product_id: productId, name: "", min_qty: mq, kind, value: v, starts_on: from || null, ends_on: to || null, active: true } });
      setSearch(""); setProductId(null); setMinQty(0); setValue(0); setFrom(""); setTo("");
      await refresh();
      toast.success(how === "queued" ? t("اتحفظ على الجهاز وبيتبعت لوحده") : t("تم حفظ العرض"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر حفظ العرض"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pb-20">
      <PageHeader back title={t("عروض الكميات")} />
      <p className="mt-1 text-xs text-muted-foreground">{t("العرض يظهر تلقائيا في الفاتورة بمجرد ما المندوب يكتب الكمية المطلوبة، ويختفي لو الكمية قلت.")}</p>
      {isAdmin && (
        <div className="mt-3 space-y-2 rounded-xl border border-border bg-card p-3 shadow-card">
          <Input value={productId ? nameOf(productId) : search} onChange={(e) => { setProductId(null); setSearch(e.target.value); }} placeholder={t("ابحث عن الصنف")} />
          {matches.map((p) => (
            <button key={p.id} type="button" className="block w-full rounded-lg border border-border px-3 py-2 text-start text-sm" onClick={() => { setProductId(p.id); setSearch(p.name); }}>{p.name}</button>
          ))}
          <NumberField value={minQty} onValue={setMinQty} placeholder={t("أقل كمية (مثال 10)")} />
          {/* The usual numbers are one tap: a child should not have to invent «10» or «10%». */}
          <div className="flex gap-1.5">
            {[5, 10, 20].map((n) => (
              <Button key={n} type="button" size="chip" variant={Number(minQty) === n ? "chipActive" : "chip"} onClick={() => setMinQty(n)}>
                {t("{n} قطعة", { n: String(n) })}
              </Button>
            ))}
          </div>
          {/*
            **«خصم ٪» كانت شبه شريحة القيمة** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): اللي بيقراها يفتكرها
            بتكتب نسبة، وهي بس بتغيّر نوع العرض. العنوان بقى بيقول «نوع العرض»، والشريحة بقت
            «خصم نسبة» — والشرايح اللي بتكتب أرقام تحت الحقل زي ما هي.
          */}
          <p className="text-xs text-muted-foreground">{t("نوع العرض")}</p>
          <div className="flex gap-1.5">
            <Button type="button" size="chip" variant={kind === "percent" ? "chipActive" : "chip"} onClick={() => setKind("percent")}>{t("خصم نسبة")}</Button>
            <Button type="button" size="chip" variant={kind === "amount" ? "chipActive" : "chip"} onClick={() => setKind("amount")}>{t("خصم مبلغ للوحدة")}</Button>
            <Button type="button" size="chip" variant={kind === "bonus" ? "chipActive" : "chip"} onClick={() => setKind("bonus")}>{t("بونص مجاني")}</Button>
          </div>
          <NumberField value={value} onValue={setValue} placeholder={kind === "percent" ? t("النسبة ٪") : kind === "amount" ? t("المبلغ المخصوم من سعر الوحدة") : t("عدد الوحدات المجانية لكل كمية كاملة")} />
          {kind === "percent" && (
            <div className="flex gap-1.5">
              {[5, 10, 15, 20].map((n) => (
                <Button key={n} type="button" size="chip" variant={Number(value) === n ? "chipActive" : "chip"} onClick={() => setValue(n)}>
                  {t("{n}٪", { n: String(n) })}
                </Button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <DateField value={from} onChange={setFrom} aria-label={t("من تاريخ")} />
            <DateField value={to} onChange={setTo} aria-label={t("إلى تاريخ")} />
          </div>
          <Button className="w-full" disabled={saving} onClick={add}>{t("إضافة العرض")}</Button>
        </div>
      )}
      {rows.length === 0 ? (
        notLoaded ? (
          <NotLoadedState what={t("عروض الكميات")} queryKey={["promotions"]} />
        ) : (
          <EmptyState>{isAdmin ? t("مفيش عروض. ضيف أول عرض كميات من الفورم اللي فوق.") : t("مفيش عروض. المدير ما ضافش عروض لسه.")}</EmptyState>
        )
      ) : (
        <div className="mt-3 space-y-2">
          {rows.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-card">
              <Gift className="size-5 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{nameOf(p.product_id)}</p>
                <p className="text-xs text-muted-foreground">
                  {promoLabel(p)}{p.starts_on || p.ends_on ? ` · ${p.starts_on ?? ""} → ${p.ends_on ?? ""}` : ""} · {promoActive(p, todayStr()) ? t("فعال") : t("موقوف/منتهي")}
                </p>
              </div>
              {isAdmin && (
                <>
                  <Button size="chip" variant={p.active ? "chipActive" : "chip"} onClick={async () => { try { await writeOrQueue({ op: "promotion", args: { ...p, active: !p.active } }); await refresh(); } catch (e) { toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر التحديث")); } }}>{p.active ? t("إيقاف") : t("تشغيل")}</Button>
                  <button type="button" aria-label={t("حذف")} className="tap-32 text-destructive-deep" onClick={async () => { try { const how = await writeOrQueue({ op: "promotion_delete", args: { id: p.id } }); await refresh(); toast.success(how === "queued" ? t("اتحذف من الموبايل — هيتشال من السيرفر لوحده") : t("اتحذف")); } catch (e) { toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحذف — جرّب تاني")); } }}><Trash2 className="size-4" /></button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
