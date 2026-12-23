import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { t } from "@/lib/i18n";
import { Money } from "@/components/app/Money";
import { invoicesQuery, partiesQuery } from "@/lib/data";
import { cashPaidFixPlan, cashPaidFixTotals } from "@/lib/cash-paid-fix";

/**
 * **معاينة تصحيح «فاتورة نقدي مسجّلة كأنها غير مدفوعة»** (عيب #١، ٢٢ ديسمبر ٢٠٢٦).
 *
 * القسم ده **بيعرض بس**. مفيش أي كتابة، ولا تصحيح تلقائي، ولا خطوة في التحميل: القرار لمينا.
 * الرقم الغلط جاي من فواتير نقدي اتكتبت بـ`paid_amount = 0` (الاستيراد من البرنامج القديم
 * والاسترجاع)، وبتتحسب **مستحقة كاملة** في الرصيد والكشف و**محصّلة كاملة** في التقارير.
 */
export function CashPaidFixPreview() {
  const { data: invoices = [], isPending: invoicesPending } = useQuery(invoicesQuery());
  const { data: customers = [] } = useQuery(partiesQuery("customers"));
  const { data: suppliers = [] } = useQuery(partiesQuery("suppliers"));
  const rows = useMemo(() => cashPaidFixPlan(invoices, [...customers, ...suppliers]), [invoices, customers, suppliers]);
  const totals = useMemo(() => cashPaidFixTotals(rows), [rows]);

  return (
    <section className="rounded-xl border border-border bg-card p-3 shadow-card">
      <p className="px-1 pb-3 text-xs leading-relaxed text-muted-foreground">
        {t(
          "فواتير نقدي اتسجّلت بمدفوع صفر (جاية من الاستيراد أو الاسترجاع). النظام بيحسبها مستحقة كاملة في الرصيد، ومحصّلة كاملة في التقارير — رقمين متضادين لنفس الفاتورة. الجدول تحت بيوري كل عميل: رصيده دلوقتي، ورصيده بعد توحيد القاعدة، والفرق. مفيش أي تعديل اتعمل.",
        )}
      </p>

      <Card className="mb-3">
        <CardContent className="grid grid-cols-2 gap-2 p-3 text-xs">
          <p>{t("عملاء متأثرين")}: <b>{String(totals.parties)}</b></p>
          <p>{t("فواتير")}: <b>{String(totals.invoices)}</b></p>
          <p>{t("إجمالي الفرق")}: <b><Money value={totals.total} /></b></p>
          <p>{t("أكبر فرق لعميل")}: <b><Money value={totals.biggest} /></b></p>
        </CardContent>
      </Card>

      {invoicesPending && <p className="px-1 text-sm text-muted-foreground">{t("بيقرا الفواتير من الجهاز…")}</p>}
      {!invoicesPending && rows.length === 0 && (
        <p className="px-1 text-sm text-muted-foreground">{t("مفيش فواتير نقدي بمدفوع صفر — مفيش حاجة تتصحح.")}</p>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.partyId} className="rounded-xl border border-border bg-card p-3">
              <p className="text-sm font-semibold">{row.partyName || t("من غير اسم")}</p>
              <div className="mt-1 grid grid-cols-3 gap-1 text-[11px] text-muted-foreground">
                <span>{t("دلوقتي")}: <b className="text-foreground"><Money value={row.before} /></b></span>
                <span>{t("بعد التصحيح")}: <b className="text-foreground"><Money value={row.after} /></b></span>
                <span>{t("الفرق")}: <b className="text-foreground"><Money value={row.delta} /></b></span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{t("فواتير متأثرة: {n}", { n: String(row.invoices) })}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
