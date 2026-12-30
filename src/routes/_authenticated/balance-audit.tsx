import { unitOf, unitSuffix } from "@/lib/units";
import { cashRefundCases } from "@/lib/cash-refund-audit";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Copy, Search } from "lucide-react";
import { toast } from "sonner";
import { activityQuery, invoicesQuery, invoicesWithLinesSinceQuery, paymentsQuery, partiesQuery } from "@/lib/data";
import { duplicateConfidence, duplicateDetail, findDuplicatePairs } from "@/lib/duplicate-invoices";
import { invoiceStockMovements, reverseStockMovements } from "@/lib/local-ledger";
import { writeOrQueue } from "@/lib/write-queue";
import { dropQueuedEdit } from "@/lib/offline-queue";
import { storedUserId } from "@/lib/auth-session";
import { forgetInvoice, refreshAfterInvoiceChange } from "@/lib/invoice-cache";
import { useQueryClient } from "@tanstack/react-query";
import type { Invoice, InvoiceItem, Party, Payment } from "@/lib/types";
import { formatDateTime, formatQty, moneyWithCurrency } from "@/lib/format";
import { useProductsWithPending, usePendingWrites } from "@/lib/pending";
import { AUDIT_LABELS, auditBooks, countWritesAsLog, linesLookMissing, type AuditIssue, type AuditKind, type AuditLogRow } from "@/lib/balance-audit";
import { readSavedList } from "@/lib/offline-cache";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { askConfirm } from "@/components/app/ask-confirm";
import { COMPANY_ADMIN, deviceAllows } from "@/lib/role-gate";
import { shownPurchaseCost, useInvoicePurchaseCosts } from "@/lib/last-purchase-cost";
import { useDenied } from "@/components/app/NotAllowed";
import { CashPaidFixPreview } from "@/components/app/CashPaidFixPreview";
import { StatementVoucherGapPreview } from "@/components/app/StatementVoucherGapPreview";
import { StockReconcilePreview } from "@/components/app/StockReconcilePreview";

/**
 * «فحص الأرصدة» — قراءة بس.
 *
 * مينا (١٧ ديسمبر ٢٠٢٦): «ترجع كل الفواتير وتريح حركه الأصناف عشان لو في حاجة غلط تانية غير
 * الاستربس تتظبط». الشاشة بتقرا اللي على الجهاز (أصناف + فواتير ببنودها) وبتطلّع المشاكل مصنّفة،
 * من غير أي كتابة ولا إصلاح تلقائي.
 */
export const Route = createFileRoute("/_authenticated/balance-audit")({
  head: () => ({
    meta: [
      { title: "فحص الأرصدة — المندوب" },
      { name: "description", content: "فحص كل الأصناف والفواتير على الجهاز: رصيد مقابل حركات، فواتير مشتبهة، وبنود ناقصة." },
      { property: "og:title", content: "فحص الأرصدة — المندوب" },
      { property: "og:description", content: "فحص شامل لأرصدة المخزون والفواتير على الجهاز." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BalanceAudit,
});

const ORDER: AuditKind[] = [
  "stock-mismatch",
  "negative-stock",
  "no-movements",
  "paid-recorded-zero",
  "invoice-total-mismatch",
  "invoice-no-lines",
  "duplicate-suspect",
  "zero-line",
];

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * مطابقة الأرصدة: صلاحية «أرصدة العملاء».
 */
function BalanceAudit() {
  const denied = useDenied("party_balances", "مطابقة الأرصدة");
  if (denied) return denied;
  return <BalanceAuditBody />;
}

function BalanceAuditBody() {
  const products = useProductsWithPending();
  // قايمة كل الفواتير (حتى اللي من غير بنود) + بنودها من نسخة الجهاز. الاعتماد على استعلام
  // «الفواتير ببنودها» لوحده كان بيخبّي الفواتير اللي مفيهاش بنود، وهي بالظبط اللي بندوّر عليها.
  const { data: allInvoices, isError } = useQuery(invoicesQuery());
  const branchView = useBranchView();
  // **تشخيص مرتجعات الكاش** (٢٢ ديسمبر ٢٠٢٦): قراءة بس. بيعرض الحالات اللي الكاش فيها بيتحسب مرتين.
  const { data: allPayments = [] } = useQuery(paymentsQuery());
  const { data: customers = [] } = useQuery(partiesQuery("customers"));
  const cashRefund = useMemo(
    () => cashRefundCases({ invoices: (allInvoices ?? []) as Invoice[], payments: allPayments as Payment[], customers: customers as Party[] }),
    [allInvoices, allPayments, customers],
  );
  const { data: withLines } = useQuery(invoicesWithLinesSinceQuery(null));
  const [copied, setCopied] = useState(false);
  // سجل حركات المخزون (جرد/تعديل يدوي) من نسخة الجهاز: بيدخل في «مجموع الحركات» جنب الفواتير،
  // وإلا أي صنف اتعمله جرد كان هيطلع «رصيد ≠ حركاته» وهو سليم.
  const [log, setLog] = useState<AuditLogRow[]>([]);
  // «مفيش سجل على الجهاز» ≠ «مفيش حركات»: من غير التمييز ده الفحص بيحسب كل صنف كأنه بلا حركة.
  const [logKnown, setLogKnown] = useState(false);
  // البنود والأصناف ممكن تكون مش منزّلة، والفحص ما يقدرش يحكم عليها — بيقول كده بدل ما يخترع مشاكل.
  const linesMissing = useNotLoaded("invoices_lines_since");
  // نسخة البنود (المرايا) ممكن تكون مش موجودة والبنود تكون محفوظة في مخزن الشاشات — بنسأل الاتنين.
  const [itemsKnown, setItemsKnown] = useState(false);
  const productsMissing = useNotLoaded("products");
  useEffect(() => {
    let alive = true;
    void readSavedList<InvoiceItem>("invoice_items")
      .then((rows) => {
        if (alive) setItemsKnown(rows !== undefined);
      })
      .catch(() => undefined);
    void readSavedList<AuditLogRow>("stock_movements")
      .then((rows) => {
        if (!alive) return;
        setLog(rows ?? []);
        setLogKnown(rows !== undefined);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const invoices = useMemo(() => {
    const linesById = new Map((withLines ?? []).map((i) => [i.id, i.invoice_items ?? []]));
    // The audit is about the branch on screen: an owner in one branch must not be handed another
    // branch's documents. Rows saved before branches existed stay visible, as everywhere.
    return filterByBranch(
      (allInvoices ?? []).map((i) => ({ ...i, invoice_items: i.invoice_items ?? linesById.get(i.id) ?? [] })),
      branchView,
    );
  }, [allInvoices, withLines, branchView]);

  const coverage = useMemo(
    () => ({
      // البنود معروفة لو المرايا أو مخزن الشاشات فيه بنود فعلًا — ومش معروفة لو كل الفواتير بلا بنود.
      lines: (!linesMissing || itemsKnown) && !linesLookMissing(invoices),
      products: !productsMissing,
      log: logKnown,
    }),
    [linesMissing, itemsKnown, productsMissing, logKnown, invoices],
  );
  // الجرد اللي لسه ما اتبعتش حركته في الطابور — من غيرها كل صنف اتجرد يطلع «رصيده ≠ مجموع حركاته».
  const pendingWrites = usePendingWrites();
  const logWithQueue = useMemo(() => [...log, ...countWritesAsLog(pendingWrites)], [log, pendingWrites]);
  /**
   * **بلاغات إجمالي الفاتورة من سجل النشاط** (٢٨ ديسمبر ٢٠٢٦): لما السيرفر يحفظ رقم مختلف عن اللي
   * اتبعت، الحفظ بيكتب سطر في السجل. الفحص بيقرا السطر ده ويعرضه هنا كمان — عشان يبان لو حصل وهو
   * مش واقف على شاشة الحفظ (التوست بيضيع، والسجل محدش بيفتحه).
   */
  const { data: activityNotes = [] } = useQuery(activityQuery());
  /**
   * **التكلفة من نفس مصدر الكروت** (٣٠ ديسمبر ٢٠٢٦): الأرقام هنا كانت بتتحسب على `cost_price` الخام،
   * فالصنف اللي كارتِه صفر وسعره في فاتورة شراء (٢٦٥ صنف عند مينا) كان بيتحسب بصفر — والكارت جنبه
   * بيقيّمه بسعر الفاتورة. باراميتر `costOf` اختياري، فمفيش رقم بيتغيّر غير اللي الشاشة دي بتمرّره.
   */
  const invoiceCosts = useInvoicePurchaseCosts(products.some((p) => !(Number(p.cost_price) > 0)));
  const costOf = (p: { id: string; cost_price?: number | string | null }) => shownPurchaseCost(p, invoiceCosts.data).value;
  const result = useMemo(
    () => auditBooks({ products, invoices, log: logWithQueue, notes: activityNotes, costOf }, coverage),
    [products, invoices, logWithQueue, coverage, activityNotes, invoiceCosts.data],
  );
  const missing = !allInvoices && !isError;
  // فحص التكرار: قراءة بس، وبيتحسب من كل الفواتير في كل مرة — فأي فاتورة جديدة بتتفحص لوحدها.
  const duplicates = useMemo(() => findDuplicatePairs(invoices), [invoices]);
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<string | null>(null);
  /**
   * **الشاشة «قراءة بس» وكان فيها زرار حذف مفتوح لكل الأدوار** (١٨ ديسمبر ٢٠٢٦): زرار «امسح دي»
   * كان بينادي `removeDuplicate` اللي بيمسح الفاتورة ويرجّع كمياتها للمخزون، والشاشة مفتوحة
   * للمندوب من الإعدادات. الحذف بقى للمالك/المدير بس، ولو مش مسموح الزرار ما بيتعرضش أصلاً.
   */
  const canDelete = deviceAllows(storedUserId(), COMPANY_ADMIN);

  /**
   * مسح الفاتورة المكررة — من نفس مسار الحذف الموجود في شاشة الفاتورة (سجل + صلاحيات + إرجاع
   * الكميات للمخزون)، ومن غير أي حذف تلقائي: مينا هو اللي بيقرر.
   */
  const removeDuplicate = async (id: string) => {
    const target = invoices.find((i) => i.id === id);
    if (!target) return;
    if (invoices.some((i) => (i as { ref_invoice_id?: string | null }).ref_invoice_id === id)) {
      toast.error(t("الفاتورة دي عليها مرتجعات — امسح المرتجعات الأول"));
      return;
    }
    if (!(await askConfirm({ message: t("امسح الفاتورة دي؟ الكميات هترجع للمخزون، والحذف بيتسجل."), confirmLabel: t("امسح"), cancelLabel: t("رجوع"), danger: true }))) return;
    setDeleting(id);
    try {
      const uid = storedUserId();
      if (uid) dropQueuedEdit(uid, id);
      const stock = reverseStockMovements(invoiceStockMovements(target, target.invoice_items ?? []));
      const outcome = await writeOrQueue({
        op: "invoice_delete",
        args: { id, ...(stock.length ? { stock } : {}) },
      });
      forgetInvoice(qc, id);
      refreshAfterInvoiceChange(qc);
      toast.success(outcome === "queued" ? t("اتحذفت من الموبايل — هتتشال من السيرفر لوحدها") : t("اتحذفت الفاتورة ورجعت الكميات للمخزون"));
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t("تعذر حذف الفاتورة"));
    } finally {
      setDeleting(null);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
      toast.success(t("اتنسخت النتيجة كنص"));
    } catch {
      toast.error(t("مش قادر أنسخ — جرّب تحدد النص يدوي"));
    }
  };

  return (
    <div>
      <PageHeader back title={t("فحص الأرصدة")} subtitle={canDelete ? t("قراءة بس — الحذف اللي تحت متاح للمالك والمدير") : t("قراءة بس — وبتشوف فواتيرك إنت بس، مش دفاتر الشركة كلها")} />
      <BranchLine view={branchView} />
      <div className="mb-3 rounded-xl border border-border bg-card p-3">
        <p className="text-sm font-bold">{t("مرتجعات كاش مشكوك فيها")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {cashRefund.rows.length === 0
            ? t("مفيش حالات — مفيش مرتجع كاش مربوط بأصل بيتحسب مرتين.")
            : t("{n} حالة · إجمالي الفرق {v}", { n: String(cashRefund.rows.length), v: String(cashRefund.totalDiff) })}
        </p>
        {cashRefund.rows.length > 0 && (
          <div className="mt-2 overflow-auto">
            <table className="w-full text-xs" dir="rtl">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="p-1 text-start">{t("العميل")}</th>
                  <th className="p-1">{t("الفاتورة")}</th>
                  <th className="p-1">{t("المرتجع")}</th>
                  <th className="p-1">{t("الكاش")}</th>
                  <th className="p-1">{t("الرصيد اليوم")}</th>
                  <th className="p-1">{t("الصح")}</th>
                  <th className="p-1">{t("الفرق")}</th>
                </tr>
              </thead>
              <tbody>
                {cashRefund.rows.slice(0, 50).map((r, i) => (
                  <tr key={`${r.partyId}-${r.returnNumber ?? i}`} className="border-t border-border">
                    <td className="p-1">{r.partyName}</td>
                    <td className="p-1 text-center">{r.invoiceNumber ?? "—"}</td>
                    <td className="p-1 text-center">{r.returnNumber ?? "—"}</td>
                    <td className="p-1 text-center">{r.cash}</td>
                    <td className="p-1 text-center">{r.today}</td>
                    <td className="p-1 text-center">{r.correct}</td>
                    <td className="p-1 text-center font-semibold">{r.diff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {missing ? (
        <NotLoadedState what={t("الفواتير")} queryKey={["invoices_lines_since", "all"]} />
      ) : (
        <>
          {!result.complete && (
            <div className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-3">
              <p className="text-xs font-bold text-warning-deep">
                {t("الفحص مش كامل — فيه حاجة مش على الجهاز، والفحص ما قدرش يحكم عليها.")}
              </p>
              {result.skipped.length > 0 && (
                <p className="mt-1 text-xs font-semibold text-warning-deep">
                  {t("الفحوصات اللي ما اتعملتش:")} {result.skipped.map((k) => AUDIT_LABELS[k]).join(" · ")}
                </p>
              )}
            </div>
          )}
          <div className="rounded-xl border border-border bg-card p-3 shadow-card">
            <p className="text-xs font-bold">{result.summary}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("الفحص بيقرا اللي على الجهاز بس، ومن غير نت. مفيش أي إصلاح تلقائي — كل سطر بيوديك على الصنف أو الفاتورة.")}
            </p>
            <Button variant="outline" className="mt-2 w-full gap-1" onClick={() => void copy()}>
              <Copy className="size-4" /> {copied ? t("اتنسخت") : t("انسخ النتيجة")}
            </Button>
          </div>

          {/* فواتير ممكن تكون اتسجلت مرتين: العميل اللي عليه فلوس مرة بقى عليه مرتين. القرار لمينا،
              والفحص بيعرض بس — مفيش حذف تلقائي. */}
          <div className="mt-2 rounded-xl border border-border bg-card p-3 shadow-card">
            <p className="text-xs font-bold">{t("فواتير ممكن تكون مكررة")}</p>
            {duplicates.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">{t("مفيش فواتير مكررة.")}</p>
            ) : (
              <>
                <p className="mt-1 text-xs font-semibold text-destructive-deep">
                  {t("{n} فاتورة ممكن تكون متسجلة مرتين — راجعها قبل أي حاجة.", { n: String(duplicates.length) })}
                </p>
                <div className="mt-2 space-y-2">
                  {duplicates.map((pair) => (
                    <div key={`${pair.keep.id}-${pair.suspect.id}`} className="rounded-lg border border-border bg-background p-2.5">
                      <p className="text-xs font-bold">
                        <span className={`me-1 rounded px-1.5 py-0.5 text-xs ${duplicateConfidence(pair) === "likely" ? "bg-destructive-fill text-destructive-foreground" : "bg-warning-fill text-warning-foreground"}`}>
                          {duplicateConfidence(pair) === "likely" ? t("مكررة على الأرجح") : t("مش متأكد")}
                        </span>
                        {pair.suspect.party_name?.trim() || t("بدون عميل")}
                        {pair.suspect.number ? ` · ${pair.suspect.number}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(pair.suspect.created_at)}
                        {" · "}
                        {duplicateDetail(pair)}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {t("الفاتورة التانية:")} {pair.keep.number ?? t("بدون رقم")} · {kindWord(pair.keep.invoice_type)} · {formatDateTime(pair.keep.created_at)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap justify-end gap-2">
                        <Link to="/invoice/$id" params={{ id: pair.keep.id }} className="rounded-lg border border-border px-2 py-1 text-xs font-semibold">
                          {t("افتح الأقدم")}
                        </Link>
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={deleting === pair.suspect.id}
                            onClick={() => void removeDuplicate(pair.suspect.id)}
                          >
                            {t("امسح دي")}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {result.openings.length > 0 && (
            <section className="mt-3">
              <h2 className="mb-1 text-sm font-bold">
                {t("الأرصدة الافتتاحية")}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  ({result.openingTotals.count} — {t("مجموع الكميات")} {formatQty(result.openingTotals.qty)})
                </span>
              </h2>
              <p className="mb-1 text-xs text-muted-foreground">
                {t("كمية موجودة في الصنف مش جاية من فاتورة ولا من سجل حركات — غالباً مكتوبة في خانة «الكمية» أو مستوردة. راجعها واحدة واحدة.")}
              </p>
              <div className="space-y-1.5">
                {result.openings.slice(0, 100).map((o) => (
                  <Link key={o.productId} to="/product-movement" search={{ id: o.productId }}>
                    <div className="rounded-xl border border-border bg-card p-2.5 shadow-card">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-bold">{o.name}</p>
                        <p className="whitespace-nowrap text-xs font-bold">
                          {formatQty(o.qty)} <span className="text-xs font-normal">{unitOf(o)}</span>
                        </p>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {o.at ? `${t("تاريخ الحركة")}: ${o.at.slice(0, 10)}` : t("مفيش تاريخ مسجّل")}
                        {o.impact !== o.qty ? ` · ${t("القيمة")}: ${moneyWithCurrency(Number(o.impact), null)}` : ""}
                      </p>
                      {o.afterFirstInvoice && (
                        <p className="text-xs font-bold text-warning-deep">{t("الافتتاحي ده تاريخه بعد أول فاتورة على الصنف — راجعه.")}</p>
                      )}
                      {o.noOtherMovements && (
                        <p className="text-xs font-bold text-warning-deep">{t("الصنف ده مالوش أي حركة تانية — الافتتاحي هو رصيده كله.")}</p>
                      )}
                    </div>
                  </Link>
                ))}
                {result.openings.length > 100 && (
                  <p className="text-xs font-semibold text-muted-foreground">
                    {t("وفيه {n} كمان — «انسخ النتيجة» بيجيبهم كلهم.", { n: String(result.openings.length - 100) })}
                  </p>
                )}
              </div>
            </section>
          )}

          {result.issues.length === 0 ? (
            result.complete ? (
              <EmptyState>{t("مفيش مشاكل — الأرصدة والفواتير مطابقة.")}</EmptyState>
            ) : (
              <EmptyState>{t("مفيش مشاكل في اللي افحص، بس الفحص ناقص — كمّل تنزيل اللي فوق وجرّب تاني.")}</EmptyState>
            )
          ) : (
            ORDER.filter((k) => result.byKind[k] > 0).map((kind) => (
              <section key={kind} className="mt-3">
                <h2 className="mb-1 text-sm font-bold">
                  {t(AUDIT_LABELS[kind])} <span className="text-xs font-normal text-muted-foreground">({result.byKind[kind]})</span>
                </h2>
                <div className="space-y-1.5">
                  {result.issues
                    .filter((i) => i.kind === kind)
                    // التشابه عبر الأيام ممكن يطول: بنعرض ٢٠ ونقول إن فيه غيرهم (النص المنسوخ فيه الكل).
                    .slice(0, kind === "duplicate-suspect" ? 20 : 200)
                    .map((i: AuditIssue, idx) => {
                      const body = (
                        <div className="flex items-start gap-2 rounded-xl border border-border bg-card p-2.5 shadow-card">
                          <Search className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold">{i.title}</p>
                            <p className="text-xs text-muted-foreground">{i.detail}</p>
                          </div>
                        </div>
                      );
                      if (i.invoiceId) {
                        return (
                          <Link key={`${kind}-${idx}`} to="/invoice/$id" params={{ id: i.invoiceId }}>
                            {body}
                          </Link>
                        );
                      }
                      if (i.productId) {
                        return (
                          <Link key={`${kind}-${idx}`} to="/product-movement" search={{ id: i.productId }}>
                            {body}
                          </Link>
                        );
                      }
                      return <div key={`${kind}-${idx}`}>{body}</div>;
                    })}
                  {result.issues.filter((i) => i.kind === kind).length > (kind === "duplicate-suspect" ? 20 : 200) && (
                    <p className="text-xs font-semibold text-muted-foreground">
                      {t("وفيه {n} كمان — «انسخ النتيجة» بيجيبهم كلهم.", {
                        n: String(result.issues.filter((i) => i.kind === kind).length - (kind === "duplicate-suspect" ? 20 : 200)),
                      })}
                    </p>
                  )}
                </div>
              </section>
            ))
          )}
        </>
      )}

      {/* معاينة عيب #١: قراءة وعرض بس — مفيش أي كتابة هنا. */}
      <CashPaidFixPreview />

      {/* معاينة سندات القبض الغايبة من الكشف: قراءة وعرض بس. */}
      <StatementVoucherGapPreview />

      {/* معاينة تسوية المخزون: الرصيد من المستندات مقابل اللي على الجهاز — قراءة وعرض بس. */}
      <StockReconcilePreview />
    </div>
  );
}

/** اسم النوع بكلمة واحدة، عشان الفرق بين نقدي وآجل يبان في صف التكرار. */
function kindWord(type: string): string {
  if (type === "cash_sale") return t("نقدي");
  if (type === "credit_sale") return t("آجل");
  if (type === "purchase") return t("شراء");
  if (type === "purchase_return") return t("مرتجع شراء");
  if (type === "sale_return") return t("مرتجع بيع");
  return type;
}
