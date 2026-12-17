import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Copy, Search } from "lucide-react";
import { toast } from "sonner";
import { invoicesQuery, invoicesWithLinesSinceQuery } from "@/lib/data";
import type { InvoiceItem } from "@/lib/types";
import { formatQty } from "@/lib/format";
import { useProductsWithPending } from "@/lib/pending";
import { AUDIT_LABELS, auditBooks, linesLookMissing, type AuditIssue, type AuditKind, type AuditLogRow } from "@/lib/balance-audit";
import { readSavedList } from "@/lib/offline-cache";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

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
  "invoice-total-mismatch",
  "invoice-no-lines",
  "duplicate-suspect",
  "zero-line",
];

function BalanceAudit() {
  const products = useProductsWithPending();
  // قايمة كل الفواتير (حتى اللي من غير بنود) + بنودها من نسخة الجهاز. الاعتماد على استعلام
  // «الفواتير ببنودها» لوحده كان بيخبّي الفواتير اللي مفيهاش بنود، وهي بالظبط اللي بندوّر عليها.
  const { data: allInvoices, isError } = useQuery(invoicesQuery());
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
    return (allInvoices ?? []).map((i) => ({ ...i, invoice_items: i.invoice_items ?? linesById.get(i.id) ?? [] }));
  }, [allInvoices, withLines]);

  const coverage = useMemo(
    () => ({
      // البنود معروفة لو المرايا أو مخزن الشاشات فيه بنود فعلًا — ومش معروفة لو كل الفواتير بلا بنود.
      lines: (!linesMissing || itemsKnown) && !linesLookMissing(invoices),
      products: !productsMissing,
      log: logKnown,
    }),
    [linesMissing, itemsKnown, productsMissing, logKnown, invoices],
  );
  const result = useMemo(() => auditBooks({ products, invoices, log }, coverage), [products, invoices, log, coverage]);
  const missing = !allInvoices && !isError;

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
      <PageHeader back title={t("فحص الأرصدة")} subtitle={t("قراءة بس — مفيش أي تعديل")} />
      {missing ? (
        <NotLoadedState what={t("الفواتير")} queryKey={["invoices_lines_since", "all"]} />
      ) : (
        <>
          {!result.complete && (
            <div className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-3">
              <p className="text-xs font-bold text-warning">
                {t("الفحص مش كامل — فيه حاجة مش على الجهاز، والفحص ما قدرش يحكم عليها.")}
              </p>
              {result.skipped.length > 0 && (
                <p className="mt-1 text-[11px] font-semibold text-warning">
                  {t("الفحوصات اللي ما اتعملتش:")} {result.skipped.map((k) => AUDIT_LABELS[k]).join(" · ")}
                </p>
              )}
            </div>
          )}
          <div className="rounded-xl border border-border bg-card p-3 shadow-card">
            <p className="text-xs font-bold">{result.summary}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("الفحص بيقرا اللي على الجهاز بس، ومن غير نت. مفيش أي إصلاح تلقائي — كل سطر بيوديك على الصنف أو الفاتورة.")}
            </p>
            <Button variant="outline" className="mt-2 w-full gap-1" onClick={() => void copy()}>
              <Copy className="size-4" /> {copied ? t("اتنسخت") : t("انسخ النتيجة")}
            </Button>
          </div>

          {result.openings.length > 0 && (
            <section className="mt-3">
              <h2 className="mb-1 text-sm font-bold">
                {t("الأرصدة الافتتاحية")}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  ({result.openingTotals.count} — {t("مجموع الكميات")} {formatQty(result.openingTotals.qty)})
                </span>
              </h2>
              <p className="mb-1 text-[11px] text-muted-foreground">
                {t("كمية موجودة في الصنف مش جاية من فاتورة ولا من سجل حركات — غالباً مكتوبة في خانة «الكمية» أو مستوردة. راجعها واحدة واحدة.")}
              </p>
              <div className="space-y-1.5">
                {result.openings.slice(0, 100).map((o) => (
                  <Link key={o.productId} to="/product-movement" search={{ id: o.productId }}>
                    <div className="rounded-xl border border-border bg-card p-2.5 shadow-card">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-xs font-bold">{o.name}</p>
                        <p className="whitespace-nowrap text-xs font-bold">
                          {formatQty(o.qty)} <span className="text-[10px] font-normal">{o.unit}</span>
                        </p>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {o.at ? `${t("تاريخ الحركة")}: ${o.at.slice(0, 10)}` : t("مفيش تاريخ مسجّل")}
                        {o.impact !== o.qty ? ` · ${t("القيمة")}: ${formatQty(o.impact)}` : ""}
                      </p>
                      {o.afterFirstInvoice && (
                        <p className="text-[11px] font-bold text-warning">{t("الافتتاحي ده تاريخه بعد أول فاتورة على الصنف — راجعه.")}</p>
                      )}
                      {o.noOtherMovements && (
                        <p className="text-[11px] font-bold text-warning">{t("الصنف ده مالوش أي حركة تانية — الافتتاحي هو رصيده كله.")}</p>
                      )}
                    </div>
                  </Link>
                ))}
                {result.openings.length > 100 && (
                  <p className="text-[11px] font-semibold text-muted-foreground">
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
                            <p className="text-[11px] text-muted-foreground">{i.detail}</p>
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
                    <p className="text-[11px] font-semibold text-muted-foreground">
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
    </div>
  );
}
