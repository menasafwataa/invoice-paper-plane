import { createFileRoute, Link, useNavigate, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FileDown, MessageCircle, Printer, TrendingDown, Trash2 } from "lucide-react";
import { invoiceQuery, invoiceReturnsQuery, partiesQuery, partyInvoicesQuery, paymentsQuery, productsQuery, settingsQuery } from "@/lib/data";
import { writeOrQueue } from "@/lib/write-queue";
import { InvoiceOfflineError, isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { forgetInvoice, refreshAfterInvoiceChange } from "@/lib/invoice-cache";
import { forgetInvoiceInMirror } from "@/lib/offline-cache";
import { supabase } from "@/integrations/supabase/client";
import { invoiceBalance, lineCost, priceVsCost } from "@/lib/accounting";
import { formatDateTime, formatMoney } from "@/lib/format";
import { invoiceHtml, invoiceText, openWhatsapp, shareOrDownloadFile, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { invoiceExtras, invoiceTypeLabel, isPurchaseSide, type Invoice } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { RouteError } from "@/components/app/RouteError";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/invoice/$id")({
  head: () => ({
    meta: [
      { title: "تفاصيل الفاتورة — المندوب" },
      { name: "description", content: "عرض بنود الفاتورة وطباعتها ومشاركتها واتساب أو PDF." },
      { property: "og:title", content: "تفاصيل الفاتورة — المندوب" },
      { property: "og:description", content: "عرض الفاتورة وطباعتها ومشاركتها." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: async ({ context: { queryClient: qc }, params }) => {
    // One invoice needs that party's history and its own returns, not the company's whole history.
    const invoice = await qc.ensureQueryData(invoiceQuery(params.id));
    return Promise.all([
      qc.ensureQueryData(settingsQuery()),
      qc.ensureQueryData(paymentsQuery()),
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(partiesQuery("suppliers")),
      qc.ensureQueryData(invoiceReturnsQuery(params.id)),
      qc.ensureQueryData(productsQuery()).catch(() => []),
      invoice?.party_id ? qc.ensureQueryData(partyInvoicesQuery(invoice.party_id)) : null,
    ]);
  },
  component: InvoiceDetail,
  // An invoice whose lines are not on the device says exactly that, instead of a generic page
  // about the connection: the way out is to open this invoice once with the network on.
  errorComponent: InvoiceError,
});

function InvoiceError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  if (!(error instanceof InvoiceOfflineError)) return <RouteError error={error} reset={reset} />;
  const older = error.message === "older";
  return (
    <div className="grid min-h-[50vh] place-items-center px-4 text-center">
      <div className="max-w-sm">
        <p className="text-lg font-bold text-foreground">
          {older ? t("الفاتورة دي أقدم من ٩٠ يوم — بنودها محتاجة نت") : t("الفاتورة دي مش متحمّلة على الموبايل")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {older
            ? t("البنود المحفوظة على الجهاز بترجع آخر ٩٠ يوم. افتح الفاتورة مرة واحدة والنت شغال، وهتفضل عليها بعد كده.")
            : t("محتاجة نت مرة واحدة عشان تنزل، وبعد كده بتفتح من غير نت.")}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={() => { void router.invalidate(); reset(); }}>{t("إعادة المحاولة")}</Button>
          <Button variant="outline" onClick={() => void router.navigate({ to: "/invoices" })}>{t("الفواتير")}</Button>
        </div>
      </div>
    </div>
  );
}

function InvoiceDetail() {
  const { id } = Route.useParams();
  const { data: invoice } = useSuspenseQuery(invoiceQuery(id));
  // What each item costs, so a line sold at or below cost is marked here too, not only while typing.
  const { data: products = [] } = useQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: returns } = useSuspenseQuery(invoiceReturnsQuery(id));
  // Only this party's invoices: the balance line filters by party anyway, and this is a fraction
  // of the history. It stays empty for a cash invoice with no party.
  const { data: partyInvoices = [] } = useQuery({
    ...partyInvoicesQuery(invoice?.party_id ?? ""),
    enabled: !!invoice?.party_id,
  });
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);

  if (!invoice) {
    return (
      <div>
        <PageHeader back title={t("فاتورة")} />
        <EmptyState>{t("لم يتم العثور على الفاتورة")}</EmptyState>
        <div className="text-center"><Link to="/invoices" className="text-primary">{t("كل الفواتير")}</Link></div>
      </div>
    );
  }
  const items = invoice.invoice_items ?? [];
  const costById = new Map(products.map((p) => [p.id, Number(p.cost_price) || 0]));
  const saleSide = invoice.invoice_type === "cash_sale" || invoice.invoice_type === "credit_sale";
  // The list kept on the device carries invoice headers only, so an invoice never opened on this
  // phone has no lines offline. Printing or sharing it then would send a blank invoice.
  const linesMissing = items.length === 0 && Number(invoice.total) > 0;
  const needLines = () => {
    if (!linesMissing) return false;
    toast.error(t("الفاتورة دي محتاجة نت لتحميل أصنافها — افتحها وأنت متصل"));
    return true;
  };
  const purchaseSide = isPurchaseSide(invoice.invoice_type);
  const party = (purchaseSide ? suppliers : customers).find((p) => p.id === invoice.party_id);
  const bal = invoiceBalance(invoice, Number(party?.opening_balance) || 0, partyInvoices, payments, purchaseSide ? "supplier" : "customer");

  const hasReturns = returns.length > 0;
  const canReturn = invoice.invoice_type === "cash_sale" || invoice.invoice_type === "credit_sale" || invoice.invoice_type === "purchase";
  const kindOf = (ty: Invoice["invoice_type"]) => (ty === "cash_sale" || ty === "credit_sale" ? "sale" : ty);

  const doDelete = async () => {
    setBusy(true);
    try {
      // With no connection the delete waits on the device; the stock goes back when it reaches the server.
      const outcome = await writeOrQueue({ op: "invoice_delete", args: { id: invoice.id } });
      // The row is gone on the server: take it out of the lists already on the phone and refresh
      // the totals in the background. This used to wait for a full refetch of every invoice and
      // payment, which is what made deleting an invoice feel like a download.
      await Promise.all(["invoices", "invoices_page", "invoices_recent"].map((k) => qc.cancelQueries({ queryKey: [k] })));
      forgetInvoice(qc, invoice.id);
      void supabase.auth.getSession().then(({ data }) => (data.session ? forgetInvoiceInMirror(data.session.user.id, invoice.id) : undefined)).catch(() => undefined);
      refreshAfterInvoiceChange(qc);
      toast.success(outcome === "queued" ? t("هتتحذف أول ما النت يرجع") : t("تم حذف الفاتورة وإرجاع الكميات للمخزون"));
      navigate({ to: "/invoices", replace: true });
    } catch (e) {
      const msg = (e as Error)?.message ?? "";
      toast.error(msg.includes("has returns") ? t("لا يمكن حذف فاتورة لها مرتجعات — احذف المرتجعات أولاً") : isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر حذف الفاتورة"));
    } finally {
      setBusy(false);
    }
  };
  /** What the delete confirmation spells out: stock back, balance adjusted, separate payments stay. */
  const deleteText = `${t("سيتم حذف الفاتورة نهائياً وإرجاع كمياتها للمخزون")}.${invoice.party_id ? ` ${t("وسيتعدل رصيد {party} كأن الفاتورة لم تحدث", { party: purchaseSide ? t("المورد") : t("العميل") })}.` : ""} ${t("أي دفعة منفصلة سُجلت في التحصيلات لا تُحذف")} — ${t("احذفها من التحصيلات لو كانت بالخطأ")}. ${t("هل أنت متأكد؟")}`;

  const pdf = async () => {
    if (needLines()) return;
    setBusy(true);
    try {
      const { result, file } = await sharePdf(invoiceHtml(invoice, items, settings, bal, "a4"), t("فاتورة-{v0}.pdf", { v0: invoice.number ?? invoice.id.slice(0, 8) }), "a4");
      if (result === "downloaded") toast.success(t("تم تنزيل ملف الفاتورة"));
      if (result === "needs-tap") {
        toast(t("ملف الفاتورة جاهز"), {
          duration: 30_000,
          action: {
            label: t("مشاركة"),
            onClick: async () => {
              if ((await shareOrDownloadFile(file)) === "downloaded") toast.success(t("تم تنزيل ملف الفاتورة"));
            },
          },
        });
      }
    } catch {
      toast.error(t("تعذر إنشاء ملف الفاتورة"));
    } finally {
      setBusy(false);
    }
  };

  /** Shares the invoice PDF straight to the customer's WhatsApp chat when a phone is known. */
  const pdfWhatsapp = async () => {
    if (needLines()) return;
    setBusy(true);
    try {
      const { result, file } = await sharePdf(invoiceHtml(invoice, items, settings, bal, "a4"), t("فاتورة-{v0}.pdf", { v0: invoice.number ?? invoice.id.slice(0, 8) }), "a4");
      if (result === "shared") toast.success(t("اختر واتساب من قائمة المشاركة"));
      if (result === "downloaded") {
        toast.success(t("تم تنزيل ملف الفاتورة — سنفتح واتساب لإرفاقه"));
        openWhatsapp(t("فاتورة {n}", { n: invoice.number ?? "" }), invoice.party_phone, settings.whatsapp_country_code);
      }
      if (result === "needs-tap") {
        toast(t("ملف الفاتورة جاهز"), {
          duration: 30_000,
          action: {
            label: t("مشاركة"),
            onClick: async () => {
              if ((await shareOrDownloadFile(file)) === "downloaded") toast.success(t("تم تنزيل ملف الفاتورة"));
            },
          },
        });
      }
    } catch {
      toast.error(t("تعذر إنشاء ملف الفاتورة"));
    } finally {
      setBusy(false);
    }
  };

  /** One tap: the receipt goes to paper through the same path every printed page uses. */
  const doPrint = async () => {
    if (needLines()) return;
    setPrinting(true);
    try {
      await printDoc(invoiceHtml(invoice, items, settings, bal), { text: invoiceText(invoice, settings, bal) });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="pb-24">
      <PageHeader back title={t("فاتورة {v0}", { v0: invoice.number ?? "" })} subtitle={invoiceTypeLabel(invoice)} />
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <p className="text-lg font-bold text-primary">{invoiceTypeLabel(invoice)}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t("رقم:")} {invoice.number}</p>
        <p className="text-sm text-muted-foreground">{t("التاريخ:")} {formatDateTime(invoice.created_at)}</p>
        <p className="text-sm text-muted-foreground">{purchaseSide ? t("المورد") : t("العميل")}: {invoice.party_name || t("نقدي")}</p>
      </div>
      <div className="mt-3 space-y-2">
        {items.map((it) => (
          <div key={it.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 truncate text-sm font-bold">
                {saleSide && priceVsCost(Number(it.price) || 0, lineCost(it, costById), Number(it.discount) || 0) && (
                  <TrendingDown className="size-4 shrink-0 text-destructive" aria-label={t("لا يمكن البيع بأقل من التكلفة")} />
                )}
                {it.product_name}
              </p>
              <p className="text-xs text-muted-foreground">{formatMoney(it.qty)} {it.unit} × {formatMoney(it.price)}{Number(it.discount) > 0 ? ` (−${Number(it.discount)}%)` : ""}</p>
              {it.promo_name && <p className="text-xs font-semibold text-success">🎁 {t("عرض:")} {it.promo_name}{Number(it.promo_discount) > 0 ? ` (${t("وفّر")} ${formatMoney(it.promo_discount ?? 0)})` : ""}</p>}
            </div>
            <span className="font-bold">{formatMoney(it.total)}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-1.5 rounded-xl border border-border bg-card p-4 shadow-card text-sm">
        <Line label={t("الإجمالي الفرعي")} value={formatMoney(invoice.subtotal)} />
        <Line label={t("الخصم")} value={formatMoney(invoice.discount)} />
        {items.some((it) => Number(it.promo_discount) > 0) && <Line label={t("منها عروض الكميات (داخل أسعار البنود)")} value={formatMoney(items.reduce((s, it) => s + (Number(it.promo_discount) || 0), 0))} />}
        {invoiceExtras(invoice).map((e, i) => (
          <Line key={i} label={e.name} value={formatMoney(e.amount)} />
        ))}
        <div className="flex justify-between border-t border-border pt-2">
          <span className="font-bold">{t("الصافي")}</span>
          <span className="text-xl font-bold text-primary">{formatMoney(invoice.total)} {settings.currency}</span>
        </div>
        <Line label={t("المدفوع")} value={formatMoney(invoice.paid_amount)} valueClass="text-success" />
        {invoice.notes && <p className="pt-1 text-xs text-muted-foreground">{t("ملاحظات:")} {invoice.notes}</p>}
      </div>
      <div className="mt-3 space-y-1.5 rounded-xl border border-border bg-card p-4 shadow-card text-sm">
        <p className="font-bold">{t("حساب {party}", { party: purchaseSide ? t("المورد") : t("العميل") })}</p>
        <Line label={t("الرصيد السابق:")} value={formatMoney(bal.previous)} />
        <Line label={t("قيمة الفاتورة:")} value={formatMoney(invoice.total)} />
        <Line label={t("المدفوع:")} value={formatMoney(invoice.paid_amount)} valueClass="text-success" />
        <Line label={t("الباقي من الفاتورة:")} value={formatMoney(bal.remaining)} valueClass="text-destructive" />
        <div className="flex justify-between border-t border-border pt-2">
          <span className="font-bold">{t("الرصيد الحالي:")}</span>
          <span className="text-lg font-bold text-primary">{formatMoney(bal.current)} {settings.currency}</span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {!hasReturns && (
          <Button variant="outline" onClick={() => navigate({ to: "/new-invoice", search: { type: kindOf(invoice.invoice_type), edit: invoice.id } })}>
            {t("تعديل الفاتورة")}
          </Button>
        )}
        {canReturn && (
          <Button variant="outline" onClick={() => navigate({ to: "/new-invoice", search: { type: invoice.invoice_type === "purchase" ? "purchase_return" : "sale_return", return_of: invoice.id } })}>
            {t("عمل مرتجع")}
          </Button>
        )}
        <Button variant="outline" onClick={() => navigate({ to: "/new-invoice", search: { type: kindOf(invoice.invoice_type), copy: invoice.id } })}>
          {t("نسخ الفاتورة")}
        </Button>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-3 shadow-float safe-bottom">
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-2">
          <Button className="h-14 flex-col gap-1 text-xs" onClick={doPrint} disabled={printing}>
            <Printer />  {t("طباعة")}
          </Button>
          <Button variant="whatsapp" className="h-14 flex-col gap-1 text-xs" onClick={() => { if (!needLines()) openWhatsapp(invoiceText(invoice, settings, bal), invoice.party_phone, settings.whatsapp_country_code); }}>
            <MessageCircle />  {t("واتساب")}
          </Button>
          <Button variant="whatsapp" className="h-14 flex-col gap-1 text-xs" onClick={pdfWhatsapp} disabled={busy}>
            <FileDown />  {t("PDF واتساب")}
          </Button>
          <Button variant="info" className="h-14 flex-col gap-1 text-xs" onClick={pdf} disabled={busy}>
            <FileDown />  {t("مشاركة PDF")}
          </Button>
          <Button variant="destructive" className="h-14 flex-col gap-1 text-xs" onClick={() => (hasReturns ? toast.error(t("لا يمكن حذف فاتورة لها مرتجعات — احذف المرتجعات أولاً")) : setConfirm(true))} disabled={busy}>
            <Trash2 />  {t("حذف")}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("حذف الفاتورة")}
        description={deleteText}
        confirmLabel={t("حذف")}
        onConfirm={doDelete}
      />
    </div>
  );
}

function Line({ label, value, valueClass = "" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-semibold ${valueClass}`}>{value}</span>
    </div>
  );
}
