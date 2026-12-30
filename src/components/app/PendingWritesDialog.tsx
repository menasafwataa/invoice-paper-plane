import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { shownSendProblem } from "@/lib/offline-errors";
import { formatDateTime } from "@/lib/format";
import { Money } from "@/components/app/Money";
import { useQuery } from "@tanstack/react-query";
import { settingsQuery } from "@/lib/data";
import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import {
  dropWrite,
  flushWrites,
  markLegacyScope,
  readWrites,
  retryWrite,
  type QueuedWrite,
} from "@/lib/write-queue";
import {
  dropQueuedEdit,
  readEditSweeps,
  readQueue,
  retryQueued,
  type EditSweepRow,
  type QueuedInvoice,
} from "@/lib/offline-queue";
import { INVOICE_TYPE_LABELS, type InvoiceType } from "@/lib/types";

/**
 * What is still waiting on the device, and why.
 *
 * A voucher that never reached the server is counted in every balance on every screen: the phone
 * shows a customer owing money the server has no record of. Until now the app only showed how many
 * were waiting, never what they were or what the server said about them, so there was no way to
 * find the stuck one or to get rid of it.
 */
export function PendingWritesDialog({
  userId,
  open,
  onOpenChange,
  onChanged,
}: {
  userId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  /**
   * **في الوضع المحلي مفيش شاشة «مستند مش بيتبعت»** (٢٠ ديسمبر ٢٠٢٦، مينا): الشركة ذات المستخدم
   * الواحد مفيش فيها إرسال، فالطابور القديم ما بيتعرضش ولا بيتفتح — والمستندات نفسها ما بتتلمسش.
   */
  const { data: settings } = useQuery(settingsQuery());
  const [rows, setRows] = useState<QueuedWrite[]>([]);
  const [invoices, setInvoices] = useState<QueuedInvoice[]>([]);
  const [busy, setBusy] = useState(false);
  // اللي اتشال خلاص: التعديلات اللي السيرفر رفضها رفضًا نهائي. كانت بتتسجل ومحدش بيشوفها.
  const [sweeps, setSweeps] = useState<EditSweepRow[]>([]);

  useEffect(() => {
    if (!open) return undefined;
    const read = () => {
      setRows(markLegacyScope(readWrites(userId)));
      setInvoices(readQueue(userId));
      setSweeps(readEditSweeps(userId).slice().reverse());
    };
    read();
    window.addEventListener("oqueue-change", read);
    return () => window.removeEventListener("oqueue-change", read);
  }, [open, userId]);

  /** نص واحد يجمع كل أسباب الفشل — مينا يبعته بدل سكرين شوت. */
  const problemsText = () =>
    [
      ...invoices.map(
        (q) =>
          `${q.invoice.number ? `#${q.invoice.number}` : t("بدون رقم")} · ${q.invoice.party_name ?? ""} · ${Number(q.invoice.total) || 0}\n  ${t("سبب:")} ${shownSendProblem(q.lastError) ?? "—"}\n  ${t("من السيرفر:")} ${q.lastErrorRaw ?? t("مفيش نص")}`,
      ),
      ...rows.map((w) => `${w.op} · ${w.lastError ?? "—"}`),
    ].join("\n\n") || "مفيش أخطاء مسجّلة";

  const copyProblems = async () => {
    try {
      await navigator.clipboard.writeText(problemsText());
      toast.success(t("اتنسخ — ابعته لنا"));
    } catch {
      toast.error(t("مش قادر أنسخ على الجهاز ده — علّم على النص وانسخه بإيدك"));
    }
  };

  /** كل المستندات الفاشلة تعيد المحاولة دلوقتي، من غير انتظار التأخير. */
  const retryAll = () => {
    for (const q of invoices) retryQueued(userId, q.localId);
    // **الحركة المرفوضة رفضًا دائمًا ما بتتعادش لوحدها** — لازم حد يدوس. «جرّب الكل» بترجّعها
    // للطابور الأول، وإلا الدوسة كانت بتعمل فلش وخلاص والحركة تقعد مكانها.
    for (const w of readWrites(userId)) if (w.refused || w.stuck) retryWrite(userId, w.qid);
    window.dispatchEvent(new Event("oqueue-flush"));
    setInvoices(readQueue(userId));
    onChanged();
  };

  const sendNow = async () => {
    setBusy(true);
    try {
      await flushWrites(userId);
    } finally {
      setRows(markLegacyScope(readWrites(userId)));
      setBusy(false);
      onChanged();
    }
  };

  // **الشاشة دي مالهاش لازمة في الوضع المحلي** (٢٠ ديسمبر ٢٠٢٦): الشركة ذات المستخدم الواحد مفيش
  // فيها إرسال، فالطابور القديم ما بيتعرضش. الشرط بيتقاس **بعد** الهوكس مش قبلهم: `return` قبل
  // الهوكس بيكسر ترتيبها لو الحالة اتغيّرت بعد ما الشاشة اتفتحت.
  if (isLocalOnly()) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("حاجات لسه ما وصلتش للسيرفر")}</DialogTitle>
        </DialogHeader>
        {/* مينا (١٧ ديسمبر): «السبب مكتوب عليها» ما ينفعش يبقى كلام — لازم زرار يفتح القايمة،
            وزرار ينسخ النص كله، وزرار يعيد المحاولة للكل. */}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void copyProblems()}>
            <Copy className="size-4" /> {t("انسخ الأسباب")}
          </Button>
          {invoices.length > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={retryAll}>
              {t("جرّب الكل")}
            </Button>
          )}
        </div>
        {/* The invoices first: «1 فاتورة مستنية» with no name left him asking which one it was. */}
        {invoices.length > 0 && (
          <div className="mt-2 space-y-2">
            {invoices.map((q) => (
              <div key={q.localId} className="rounded-lg border border-border bg-card p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold">
                    {q.invoice.party_name?.trim() || t("بدون عميل")}
                    {q.invoice.number ? ` · ${q.invoice.number}` : ""}
                    {q.stuck ? ` · ${t("مش بتتبعت")}` : ""}
                  </p>
                  <p className="text-xs font-bold">
                    <Money value={Number(q.invoice.total) || 0} settings={settings} />
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(new Date(q.createdAt).toISOString())}
                  {q.attempts > 0 ? ` · ${t("محاولات {n}", { n: q.attempts })}` : ""}
                </p>
                {q.lastError && (
                  <p className="mt-1 break-words text-xs text-destructive-deep">
                    {shownSendProblem(q.lastError)}
                  </p>
                )}
                {/*
                  **نص السيرفر الخام ما يتعرضش في الصف** (٢٣ ديسمبر ٢٠٢٦): كان صندوق رمادي بخط
                  مصغّر فيه `upstream_unreachable` و`error code: 1016` تحت كل بند — نص موجّه لمطوّر
                  على شاشة مستخدم. العربي فوق بيقول الحالة، والنص الخام بيتنسخ بزرار «انسخ الأسباب».
                */}
                {!q.lastErrorRaw && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("مفيش نص محفوظ من السيرفر — «حاول تاني» بيسجّل النص الجديد")}
                  </p>
                )}
                <div className="mt-1.5 flex justify-end gap-1.5">
                  {/* نص الخطأ الخام بيتنسخ بضغطة: مينا يبعته لنا بدل ما يوصفه بالكلام. */}
                  {q.lastErrorRaw && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const text = [
                          `#${q.invoice.number ?? "—"} · ${q.invoice.party_name ?? ""} · ${Number(q.invoice.total) || 0}`,
                          `attempts: ${q.attempts ?? 0}`,
                          `localId: ${q.localId}`,
                          `error: ${q.lastError ?? ""}`,
                          `raw: ${q.lastErrorRaw ?? ""}`,
                        ].join("\n");
                        void navigator.clipboard?.writeText(text);
                        toast.success(t("اتنسخ نص الخطأ"));
                      }}
                    >
                      <Copy className="size-3.5" /> {t("انسخ الخطأ")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      retryQueued(userId, q.localId);
                      window.dispatchEvent(new Event("oqueue-flush"));
                      setInvoices(readQueue(userId));
                      onChanged();
                    }}
                  >
                    {t("حاول تاني")}
                  </Button>
                  {/* تعديل مرفوض: الفاتورة الأصلية على السيرفر سليمة، فاللي محتاجه مينا إنه يشيل
                      التعديل الواقف ده ويسيب الفاتورة زي ما هي — من غير ما يمسح فاتورة. */}
                  {q.kind === "update" && q.invoiceId && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        dropQueuedEdit(userId, q.invoiceId as string);
                        setInvoices(readQueue(userId));
                        onChanged();
                        toast.success(t("التعديل اتشال — الفاتورة زي ما هي"));
                      }}
                    >
                      {t("شيل التعديل")}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {t(
            "الحركات دي محفوظة على الجهاز وبتتحسب في الأرصدة. لو واحدة منها مرفوضة من السيرفر، امسحها أو صحّحها.",
          )}
        </p>
        <div className="mt-2 space-y-2">
          {rows.map((w) => {
            const info = describe(w);
            return (
              <div key={w.qid} className="rounded-lg border border-border bg-card p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold">{info.label}</p>
                  {info.amount !== undefined && (
                    <p className="text-xs font-bold">
                      <Money value={info.amount} settings={settings} />
                    </p>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(new Date(w.createdAt).toISOString())}
                  {w.attempts > 0 ? ` · ${t("محاولات {n}", { n: w.attempts })}` : ""}
                </p>
                {/* **قبل الإرسال، مش بعده**: حركة من غير شركة مسجلة بتتبعت على الشركة النشطة،
                    والرقم بيتغيّر من غير ما حد يعرف. ما بنوقفهاش — بنقولها. */}
                {w.legacyScope && (
                  <p className="mt-1 rounded bg-warning/10 px-1.5 py-1 text-xs font-bold text-warning-deep">
                    {t("حركة قديمة من غير شركة مسجّلة — هتتبعت على الشركة الحالية")}
                  </p>
                )}
                {w.lastError && (
                  <p className="mt-1 break-words text-xs text-destructive-deep">
                    {shownSendProblem(w.lastError, "movement")}
                  </p>
                )}
                {w.refused && (
                  <p className="mt-1 rounded bg-destructive/10 px-1.5 py-1 text-xs font-bold text-destructive-deep">
                    {t("السيرفر رفضها — محتاجة تدخّل منك. عدّل البيانات أو جرّب تاني.")}
                  </p>
                )}
                <div className="mt-1.5 flex justify-end gap-2">
                  {(w.refused || w.stuck) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        retryWrite(userId, w.qid);
                        setBusy(true);
                        try {
                          await flushWrites(userId);
                        } finally {
                          setBusy(false);
                          setRows(markLegacyScope(readWrites(userId)));
                          onChanged();
                        }
                      }}
                    >
                      {t("جرّب تاني")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      dropWrite(userId, w.qid, "user-delete");
                      setRows(markLegacyScope(readWrites(userId)));
                      onChanged();
                    }}
                  >
                    {t("امسح")}
                  </Button>
                </div>
              </div>
            );
          })}
          {rows.length === 0 && invoices.length === 0 && sweeps.length === 0 && (
            <p className="text-xs">{t("مفيش حاجة مستنية — كله وصل.")}</p>
          )}
          {sweeps.length > 0 && (
            <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 p-2">
              <p className="mb-1 text-xs font-bold text-destructive-deep">
                {t("اتشال ومش ممكن يتحفظ")}
              </p>
              <p className="mb-2 text-xs text-muted-foreground">
                {t(
                  "تعديلات السيرفر رفضها رفضًا نهائيًا (نوع الفاتورة مش ممكن يتحول). الفاتورة الأصلية زي ما هي على السيرفر، والتعديل ده مش هيتحفظ.",
                )}
              </p>
              {sweeps.map((s, i) => (
                <div
                  key={`${s.at}-${i}`}
                  className="border-t border-destructive/20 py-1.5 first:border-t-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold">
                      {s.number ? `${t("فاتورة")} ${s.number}` : t("فاتورة (بدون رقم مسجّل)")}
                    </p>
                    <p className="shrink-0 text-xs text-muted-foreground">
                      {formatDateTime(new Date(s.at).toISOString())}
                    </p>
                  </div>
                  {(s.before || s.after) && (
                    <p className="mt-0.5 text-xs">
                      {t("قبل:")} {sweepSide(s.before)} — {t("بعد:")} {sweepSide(s.after)}
                    </p>
                  )}
                  <p className="mt-1 break-words text-xs text-destructive-deep">
                    {shownSendProblem(s.reason)}
                  </p>
                  <p className="mt-0.5 text-xs font-bold text-destructive-deep">
                    {t("نهائي — التعديل ده مش هيتحفظ.")}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("قفل")}
          </Button>
          <Button disabled={busy || rows.length === 0} onClick={() => void sendNow()}>
            {t("أرسل الكل دلوقتي")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** الفاتورة قبل التعديل وبعده بالحقول اللي بتحرّك الرصيد. */
function sweepSide(side?: EditSweepRow["before"]): string {
  if (!side) return "—";
  const type = side.invoice_type
    ? (INVOICE_TYPE_LABELS[side.invoice_type as InvoiceType] ?? side.invoice_type)
    : "—";
  return `${type} · ${Number(side.total) || 0} · ${t("مدفوع")} ${Number(side.paid_amount) || 0}`;
}

/** One line a person can read: what it is, and how much money it moves if it moves any. */
function describe(w: QueuedWrite): { label: string; amount?: number | undefined } {
  switch (w.op) {
    case "payment":
      return { label: `${t("سند")} — ${w.args.party_name ?? ""}`, amount: Number(w.args.amount) };
    case "payment_update":
      return { label: t("تعديل سند"), amount: w.args.patch.amount };
    case "payment_delete":
      return { label: t("حذف سند") };
    case "stock_movement":
      return {
        label: `${t("حركة مخزون")} — ${w.args.kind === "count" ? t("جرد") : t("تعديل كمية")}`,
      };
    case "expense":
      return {
        label: `${t("مصروف")} — ${w.args.description ?? ""}`,
        amount: Number(w.args.amount),
      };
    case "expense_update":
      return { label: t("تعديل مصروف"), amount: w.args.patch.amount };
    case "expense_delete":
      return { label: t("حذف مصروف") };
    case "advance":
      return {
        label: w.args.kind === "give" ? t("تسليم عهدة") : t("تسوية عهدة"),
        amount: Number(w.args.amount),
      };
    case "quotation":
      return { label: t("عرض سعر") };
    case "order":
      return { label: `${t("طلبية")} — ${w.args.payload.customer_name ?? ""}` };
    case "category":
      return { label: `${t("قسم")} — ${w.args.name}` };
    case "product_categories":
      return { label: t("نقل أصناف لقسم ({n})", { n: w.args.ids.length }) };
    case "price_list_default":
      return { label: t("القايمة الافتراضية") };
    case "list_price":
      return { label: t("سعر في قايمة"), amount: w.args.price };
    case "target":
      return { label: t("هدف مندوب"), amount: w.args.target };
    case "transfer":
      return { label: t("تحويل مخزون") };
    case "product":
      return { label: `${t("صنف")} — ${w.args.payload.name ?? ""}` };
    case "product_delete":
      return { label: t("حذف صنف") };
    case "product_stop":
      return {
        label: `${w.args.stoppedAt ? t("إيقاف صنف") : t("رجوع صنف للبيع")} — ${w.args.name ?? ""}`,
      };
    case "party":
      return { label: `${t("طرف")} — ${w.args.payload.name ?? ""}` };
    case "party_delete":
      return { label: t("حذف طرف") };
    case "visit":
      return { label: t("زيارة") };
    case "invoice_delete":
      return { label: t("حذف فاتورة") };
    case "sheet_import":
      return { label: t("استيراد من ملف ({n} صف)", { n: w.args.rows.length }) };
    case "stock_count":
      return { label: t("جرد صنف") };
    case "warehouse":
      return { label: `${t("مخزن")} — ${w.args.name}` };
    case "cheque":
      return {
        label: `${t("شيك")} — ${w.args.customer_name ?? ""}`,
        amount: Number(w.args.amount),
      };
    case "cheque_update":
      return { label: t("تعديل شيك"), amount: Number(w.args.patch.amount) };
    case "cheque_collect":
      return {
        label: `${t("تحصيل شيك")} — ${w.args.cheque.customer_name ?? ""}`,
        amount: Number(w.args.cheque.amount),
      };
    case "cheque_return":
      return {
        label: `${t("ارتجاع شيك")} — ${w.args.cheque.customer_name ?? ""}`,
        amount: Number(w.args.cheque.amount),
      };
    case "cheque_delete":
      return {
        label: `${t("حذف شيك")} — ${w.args.cheque.customer_name ?? ""}`,
        amount: Number(w.args.cheque.amount),
      };
    case "promotion":
      return { label: t("عرض") };
    case "price_list":
      return { label: `${t("قائمة أسعار")} — ${w.args.name}` };
    case "sale_prices":
      return { label: t("أسعار بيع") };
    case "category_delete":
      return { label: t("حذف قسم") };
    case "price_list_delete":
      return { label: t("حذف قائمة أسعار") };
    case "quotation_delete":
      return { label: t("حذف عرض سعر") };
    case "order_delete":
      return { label: t("حذف طلبية") };
    case "order_cancel":
      return { label: t("إلغاء طلبية") };
    case "company_name":
      return { label: `${t("اسم الشركة")} — ${w.args.name}` };
    case "member_role":
      return { label: t("تغيير دور عضو") };
    case "member_remove":
      return { label: t("إزالة عضو") };
    case "logo":
      return { label: t("شعار الشركة") };
    case "logo_remove":
      return { label: t("شيل الشعار") };
    case "promotion_delete":
      return { label: t("حذف عرض") };
    case "warehouse_delete":
      return { label: t("حذف مخزن") };
    case "notify_thresholds":
      return { label: t("حدود التنبيهات") };
  }
}
