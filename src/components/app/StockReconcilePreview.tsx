import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { formatQty } from "@/lib/format";
import { readSavedList } from "@/lib/offline-cache";
import { attachLinesToInvoices } from "@/lib/data";
import { expectedInvoiceMovements } from "@/lib/stock-reconcile";
import type { Invoice, InvoiceItem, Product } from "@/lib/types";

/**
 * **معاينة تسوية المخزون — قراءة وعرض بس** (٢٢ ديسمبر ٢٠٢٦، مينا: «كل الأصناف زيها، البرنامج بيقول
 * صفر»).
 *
 * الاستيراد دخّل كل صنف بـ`qty = 0` (`legacy/plan.ts:308`) وما حسبش المخزون من الفواتير المستوردة،
 * فكل رصيد على الجهاز صفر وعليه مبيعات. القسم ده بيحسب **الرصيد من الحركات** (نفس دالة الفواتير)
 * ويقارنه بالرقم اللي على الجهاز — **وما بيغيّر ولا رقم**.
 */
interface Row {
  name: string;
  current: number;
  computed: number;
  delta: number;
}

async function compute(): Promise<{ rows: Row[]; negatives: number; total: number }> {
  const [headers, items, products] = await Promise.all([
    readSavedList<Invoice>("invoices"),
    readSavedList<InvoiceItem>("invoice_items"),
    readSavedList<Product>("products"),
  ]);
  const invoices = attachLinesToInvoices(headers ?? [], items ?? [], null);
  const byProduct = new Map<string, number>();
  for (const m of expectedInvoiceMovements(invoices, new Map())) {
    byProduct.set(m.productId, (byProduct.get(m.productId) ?? 0) + m.qty);
  }
  const rows: Row[] = [];
  let negatives = 0;
  for (const p of products ?? []) {
    const computed = Math.round((byProduct.get(p.id) ?? 0) * 1000) / 1000;
    const current = Number(p.qty) || 0;
    if (computed < 0) negatives += 1;
    const delta = Math.round((computed - current) * 1000) / 1000;
    if (delta === 0) continue;
    rows.push({ name: p.name ?? "", current, computed, delta });
  }
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { rows, negatives, total: (products ?? []).length };
}

export function StockReconcilePreview() {
  const [data, setData] = useState<{ rows: Row[]; negatives: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /**
   * **«انسخ الأرقام»** (٢٢ ديسمبر ٢٠٢٦): الجدول ده هو اللي بيتقارن بجرد مينا، وقاعدة البيانات مش
   * موصولة، فبدل صورة تُقرا بالعين، نص واحد يتبعت زي ما هو.
   */
  const copyNumbers = async () => {
    if (!data) return;
    const text = [
      t("أصناف {total} · مختلفة {diff} · سالبة {neg}", {
        total: String(data.total),
        diff: String(data.rows.length),
        neg: String(data.negatives),
      }),
      ...data.rows.map((r) =>
        t("{name}: على الجهاز {device} · من المستندات {docs} · الفرق {delta}", {
          name: r.name,
          device: formatQty(r.current),
          docs: formatQty(r.computed),
          delta: formatQty(r.delta),
        }),
      ),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* التخزين رفض النسخ: الجدول على الشاشة زي ما هو */
    }
  };
  const run = async () => {
    setBusy(true);
    try {
      setData(await compute());
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-3 rounded-xl border border-border bg-card p-3 shadow-card">
      <p className="text-sm font-semibold">{t("تسوية المخزون: الرصيد المحسوب من المستندات")}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {t(
          "بين كل صنف: الرصيد اللي على الجهاز، والرصيد اللي بتقوله مستنداته (فواتير ومرتجعات). الاستيراد دخّل الأصناف بصفر، فالفروق هنا هي أثر الفواتير القديمة. مفيش أي تعديل اتعمل.",
        )}
      </p>
      <div className="mt-2">
        <Button size="sm" disabled={busy} onClick={() => void run()}>
          {busy ? t("بيحسب…") : t("احسب")}
        </Button>
      </div>
      {data && (
        <>
          {/* العدد واضح في سطر واحد فوق زرار النسخ: صورة واحدة تكفي لو مش عايز ينسخ. */}
          <p className="mt-2 rounded-xl bg-secondary/40 p-3 text-sm font-semibold">
            {t("{total} صنف · {diff} مختلف · {neg} سالب", {
              total: String(data.total),
              diff: String(data.rows.length),
              neg: String(data.negatives),
            })}
          </p>
          <Button
            className="mt-2"
            size="sm"
            variant="outline"
            disabled={!data}
            onClick={() => void copyNumbers()}
          >
            {copied ? t("اتنسخ") : t("انسخ الأرقام")}
          </Button>
          {data.rows.length > 0 && (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs" dir="rtl">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="text-start">{t("الصنف")}</th>
                    <th>{t("على الجهاز")}</th>
                    <th>{t("من المستندات")}</th>
                    <th>{t("الفرق")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.slice(0, 10).map((r) => (
                    <tr key={r.name} className="border-t border-border">
                      <td className="py-1 text-start font-semibold">{r.name}</td>
                      <td className="text-center tabular-nums" dir="ltr">
                        {formatQty(r.current)}
                      </td>
                      <td className="text-center tabular-nums" dir="ltr">
                        {formatQty(r.computed)}
                      </td>
                      <td className="text-center tabular-nums" dir="ltr">
                        {formatQty(r.delta)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
