import { createFileRoute, Link } from "@tanstack/react-router";
import { newestFirst } from "@/lib/invoice-order";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileDown, FilePlus2, MessageCircle, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { useDenied } from "@/components/app/NotAllowed";
import { quotationsQuery, settingsQuery } from "@/lib/data";
import { writeOrQueue } from "@/lib/write-queue";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { formatDateTime, invoiceNo } from "@/lib/format";
import { Money } from "@/components/app/Money";
import { buildPdfFile, openWhatsapp, quotationHtml, quotationText, sharePdf, shareText } from "@/lib/share";
import { shareFileToPhone } from "@/lib/share-file";
import { printDoc } from "@/lib/print-doc";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { usePendingQuotationIds, useQuotationsWithPending } from "@/lib/pending";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import type { Quotation } from "@/lib/types";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/quotations")({
  head: () => ({
    meta: [
      { title: "عروض الأسعار — المندوب" },
      { name: "description", content: "عروض أسعار قابلة للطباعة والمشاركة وتتحول إلى فاتورة بضغطة." },
      { property: "og:title", content: "عروض الأسعار — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) => settleWithin([qc.ensureQueryData(quotationsQuery()), qc.ensureQueryData(settingsQuery())]),
  component: Quotations,
});

/**
 * البوابة: صلاحية «قوائم الأسعار» مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» (١٩ ديسمبر ٢٠٢٦).
 */
function Quotations() {
  const denied = useDenied("price_lists", "عروض الأسعار");
  if (denied) return denied;
  return <QuotationsBody />;
}

function QuotationsBody() {
  // Including the ones deleted on the device, which leave the list in the same tap.
  const allQuotations = useQuotationsWithPending();
  // A quotation is one branch's work, like the invoice it becomes.
  const branchView = useBranchView();
  const quotations = filterByBranch(allQuotations, branchView);
  const notLoaded = useNotLoaded("quotations");
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  // A quotation whose invoice is still on the device is used up: converting it again would invoice it twice.
  const pendingQuoteIds = usePendingQuotationIds();
  const [search, setSearch] = useState("");
  const [toDelete, setToDelete] = useState<Quotation | null>(null);

  const s = search.trim().toLowerCase();
  const list = newestFirst(quotations.filter((q) => !s || normalizeArabicName(`${invoiceNo(q.number)} ${q.party_name ?? ""}`).includes(normalizeArabicName(s))));

  const print = (q: Quotation) => void printDoc(quotationHtml(q, settings), { text: quotationText(q, settings) });
  const share = async (q: Quotation) => {
    const r = await shareText(quotationText(q, settings));
    if (r === "copied") toast.success(t("تم النسخ — الصقه في أي تطبيق"));
    else if (r === "failed") toast.error(t("مش قادر أنسخ — علّم النص وانسخه بنفسك"));
  };
  const pdf = async (q: Quotation) => {
    try {
      const { result } = await sharePdf(quotationHtml(q, settings), `${t("عرض سعر")}-${invoiceNo(q.number) || q.id.slice(0, 8)}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };
  /**
   * **عرض السعر بيتبعت كمرفق على واتساب** (٢٦ ديسمبر ٢٠٢٦). الشاشة كان فيها «PDF» و«مشاركة» بس،
   * ومفيش زرار واتساب خالص — والمقاس على vc370 إن «PDF» بينزّل ملف واحد ومفيش مرفق بيتبعت.
   */
  const whatsapp = async (q: Quotation) => {
    try {
      const file = await buildPdfFile(quotationHtml(q, settings), `${t("عرض سعر")}-${invoiceNo(q.number) || q.id.slice(0, 8)}.pdf`);
      const result = await shareFileToPhone(file);
      if (result === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (result === "downloaded")
        toast(t("الملف اتحمّل على الجهاز — لازم تبعته بإيدك في المحادثة"), {
          duration: 30_000,
          ...(q.party_phone ? { action: { label: t("افتح واتساب"), onClick: () => openWhatsapp(quotationText(q, settings), q.party_phone) } } : {}),
        });
      else if (result === "failed") toast.error(t("تعذر فتح المشاركة — جرّب تاني"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };
  const remove = async (q: Quotation) => {
    try {
      // The quotation leaves the screen now; the server hears about it in the background.
      const how = await writeOrQueue({ op: "quotation_delete", args: { id: q.id } });
      await qc.invalidateQueries({ queryKey: ["quotations"] });
      toast.success(how === "queued" ? t("اتحذف من الموبايل — هيتشال من السيرفر لوحده") : t("تم الحذف"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحذف — جرّب تاني"));
    }
  };

  return (
    <div>
      <PageHeader
        back
        title={t("عروض الأسعار")}
        actions={
          <Button asChild>
            <Link to="/new-invoice" search={{ type: "quote" }}><Plus /> {t("عرض سعر جديد")}</Link>
          </Button>
        }
      />
      <BranchLine view={branchView} />
      <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالرقم أو الاسم...")} />
      <div className="mt-3 space-y-2">
        {list.map((q) => (
          <div key={q.id} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{invoiceNo(q.number)} — {q.party_name || t("نقدي")}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(q.created_at)} • {(q.items ?? []).length} {t("صنف")}</p>
              </div>
              <span className="text-lg font-bold text-primary"><Money value={q.total} settings={settings} /></span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {q.invoice_id || pendingQuoteIds.has(q.id) ? (
                <span className="inline-flex h-9 items-center rounded-md border border-border bg-secondary px-2.5 text-xs font-semibold text-muted-foreground">
                  {q.invoice_id ? t("اتحوّل لفاتورة") : t("فاتورته لسه على الموبايل")}
                </span>
              ) : (
                <Button asChild size="sm" variant="info">
                  <Link to="/new-invoice" search={{ type: "sale", quote: q.id }}><FilePlus2 /> {t("تحويل لفاتورة")}</Link>
                </Button>
              )}
              <Button asChild size="sm" variant="outline">
                <Link to="/new-invoice" search={{ type: "quote", quote: q.id }}><Pencil /> {t("تعديل")}</Link>
              </Button>
              <Button size="sm" variant="outline" onClick={() => print(q)}><Printer /> {t("طباعة")}</Button>
              <Button size="sm" variant="outline" onClick={() => void pdf(q)}><FileDown /> {t("PDF")}</Button>
              <Button size="sm" variant="outline" onClick={() => share(q)}><MessageCircle /> {t("مشاركة")}</Button>
              <Button size="sm" variant="whatsapp" onClick={() => void whatsapp(q)}><MessageCircle /> {t("واتساب بالمرفق")}</Button>
              <Button size="sm" variant="outline" className="text-destructive-deep" onClick={() => setToDelete(q)}><Trash2 /> {t("حذف")}</Button>
            </div>
          </div>
        ))}
        {/* **حالة واحدة مهما كان السبب** (٢٣ ديسمبر ٢٠٢٦، ٢٨٧): `NotLoadedState` مش بيرسم حاجة،
            فالشاشة كانت تطلع بيضا تمامًا. القايمة فاضية = مفيش عروض. */}
        {list.length === 0 && (
          <EmptyState hint={t("من زرار + فوق: اختار العميل، ضيف الأصناف، واحفظ العرض.")}>
            {t("مفيش عروض أسعار لسه")}
          </EmptyState>
        )}
      </div>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف عرض السعر")}
        description={t("حذف {n}؟", { n: invoiceNo(toDelete?.number) })}
        confirmLabel={t("حذف")}
        onConfirm={() => toDelete && remove(toDelete)}
      />
    </div>
  );
}
