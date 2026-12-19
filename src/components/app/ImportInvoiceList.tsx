import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileInput } from "lucide-react";
import { searchInvoicesByNumber } from "@/lib/data";
import { formatDate, invoiceNo } from "@/lib/format";
import { Money } from "@/components/app/Money";
import { settingsQuery } from "@/lib/data";
import { useNotLoaded } from "@/lib/offline-status";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import type { Invoice, InvoiceType } from "@/lib/types";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";

/** Old invoices of the same side (sale/purchase), newest first, for the import picker. */
export function ImportInvoiceList({
  search,
  invoices,
  isPurchase,
  onPick,
}: {
  search: string;
  invoices: Invoice[];
  isPurchase: boolean;
  onPick: (inv: { id: string }) => void;
}) {
  const invoicesMissing = useNotLoaded("invoices");
  const { data: settings } = useQuery(settingsQuery());
  const wanted: InvoiceType[] = isPurchase ? ["purchase"] : ["cash_sale", "credit_sale"];
  const q = search.trim().toLowerCase();
  // اسم العميل في الفاتورة القديمة بيتوحّد زي البحث في شاشة الفواتير: «احمد» بيلاقي «أحمد»،
  // و«شاى» بيلاقي «شاي» — كان `.toLowerCase().includes` على الحروف زي ما هي (١٩ ديسمبر ٢٠٢٦).
  const nq = normalizeArabicName(q);
  // Headers only, newest first, a page at a time: his file is ten thousand invoices and the screen
  // must open at once. The lines of the one he picks are read after he taps it, never before.
  const [pages, setPages] = useState(1);
  // الرقم اللي بيكتبه بيسأل القاعدة نفسها كمان: القايمة اللي على الجهاز ممكن تكون قديمة أو لسه
  // بتحمّل، والنافذة كانت بتقول «لا توجد فواتير سابقة» لفاتورة موجودة فعلًا.
  const remote = useQuery({
    queryKey: ["invoice_lookup", q, isPurchase],
    queryFn: () => searchInvoicesByNumber(q, isPurchase),
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
  const localMatches = invoices
    .filter((i) => wanted.includes(i.invoice_type))
    .filter(
      (i) =>
        !q ||
        normalizeArabicName(`${invoiceNo(i.number)} ${i.number ?? ""} ${i.party_name ?? ""}`).includes(nq),
    )
    .map((i) => ({ id: i.id, number: i.number, party_name: i.party_name, total: i.total, created_at: i.created_at }));
  const remoteRows = (remote.data ?? []).map((r) => ({
    id: r.id,
    number: r.number,
    party_name: r.party_name,
    total: r.total,
    created_at: r.created_at,
  }));
  const seenIds = new Set(remoteRows.map((r) => r.id));
  const matches =
    q.length >= 2 ? [...remoteRows, ...localMatches.filter((m) => !seenIds.has(m.id))] : localMatches;
  const pageSize = 20;
  const list = matches.slice(0, pageSize * pages);
  if (list.length === 0) {
    if (q.length >= 2 && remote.isFetching) {
      return <p className="py-4 text-center text-sm text-muted-foreground">{t("بندوّر في كل الفواتير…")}</p>;
    }
    if (q.length >= 2) {
      return (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t("مفيش فاتورة بالرقم ده في {kind}", { kind: isPurchase ? t("فواتير الشراء") : t("فواتير البيع") })}
        </p>
      );
    }
    return invoicesMissing ? (
      <NotLoadedState what={t("الفواتير السابقة")} queryKey={["invoices"]} />
    ) : (
      <p className="py-4 text-center text-sm text-muted-foreground">{t("لا توجد فواتير سابقة")}</p>
    );
  }
  return (
    <div className="mt-2 space-y-1.5">
      {list.map((inv) => (
        <button
          key={inv.id}
          type="button"
          onClick={() => onPick(inv)}
          className="flex w-full items-center gap-2 rounded-lg border border-border bg-secondary/50 px-3 py-2 text-start"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">
              {invoiceNo(inv.number)} — {inv.party_name || t("نقدي")}
            </p>
            <p className="text-xs text-muted-foreground">
              {inv.created_at ? `${formatDate(inv.created_at)} • ` : ""}
              <Money value={inv.total} settings={settings} />
            </p>
          </div>
          <FileInput className="size-4 shrink-0 text-primary" />
        </button>
      ))}
      {matches.length > list.length ? (
        <button
          type="button"
          onClick={() => setPages((n) => n + 1)}
          className="w-full rounded-lg border border-dashed border-border py-2 text-sm font-semibold text-primary"
        >
          {t("عرض المزيد")} ({matches.length - list.length})
        </button>
      ) : null}
    </div>
  );
}
