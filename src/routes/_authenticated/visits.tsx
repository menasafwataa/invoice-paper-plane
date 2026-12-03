import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, MapPinCheck } from "lucide-react";
import { addVisit, partiesQuery, visitsQuery } from "@/lib/data";
import { usePendingInvoices } from "@/lib/pending";
import { isSameLocalDay } from "@/lib/visits";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/visits")({
  head: () => ({
    meta: [
      { title: "زيارات العملاء — المندوب" },
      { name: "description", content: "خط سير اليوم: من تمت زيارته ومن تبقى." },
      { property: "og:title", content: "زيارات العملاء — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) => Promise.all([qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(visitsQuery())]),
  component: Visits,
});

const sameDay = (iso: string, now = new Date()) => new Date(iso).toDateString() === now.toDateString();

function Visits() {
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: visits } = useSuspenseQuery(visitsQuery());
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const today = visits.filter((v) => sameDay(v.visited_at));
  // A sale invoice saved with no connection is a visit already: it counts before it is sent.
  const pending = usePendingInvoices();
  const pendingIds = pending
    .filter((p) => (p.invoice_type === "cash_sale" || p.invoice_type === "credit_sale") && p.party_id && isSameLocalDay(p.created_at))
    .map((p) => p.party_id as string);
  const visitedIds = new Set([...today.map((v) => v.customer_id).filter(Boolean), ...pendingIds] as string[]);
  const s = search.trim().toLowerCase();
  const remaining = customers.filter((c) => !visitedIds.has(c.id)).filter((c) => !s || `${c.name} ${c.phone ?? ""}`.toLowerCase().includes(s));
  const done = customers.filter((c) => visitedIds.has(c.id));

  const mark = async (id: string, name: string) => {
    setBusy(id);
    try {
      await addVisit({ customer_id: id, customer_name: name, note: null });
      await qc.invalidateQueries({ queryKey: ["visits"] });
      toast.success(t("سُجلت زيارة {name}", { name }));
    } catch {
      toast.error(t("تعذر تسجيل الزيارة — تأكد من الاتصال"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader back title={t("زيارات اليوم")} />
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("تمت زيارتهم")}</p>
          <p className="mt-1 text-xl font-bold text-success">{done.length}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("الباقي")}</p>
          <p className="mt-1 text-xl font-bold text-warning">{remaining.length}</p>
        </div>
      </div>
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن عميل...")} />
      </div>
      <h2 className="mt-4 mb-2 text-sm font-bold">{t("لم تتم زيارتهم بعد")}</h2>
      <div className="space-y-2">
        {remaining.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{c.name}</p>
              {c.phone && <p className="text-xs text-muted-foreground" dir="ltr">{c.phone}</p>}
            </div>
            <Button size="sm" variant="info" disabled={busy === c.id} onClick={() => mark(c.id, c.name)}>
              <MapPinCheck className="size-4" /> {t("تمت الزيارة")}
            </Button>
          </div>
        ))}
        {remaining.length === 0 && <EmptyState>{t("كل العملاء اتزاروا النهارده — ممتاز!")}</EmptyState>}
      </div>
      {done.length > 0 && (
        <>
          <h2 className="mt-5 mb-2 text-sm font-bold">{t("تمت زيارتهم اليوم")}</h2>
          <div className="space-y-2">
            {done.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 opacity-70 shadow-card">
                <Check className="size-4 text-success" />
                <p className="truncate text-sm font-semibold">{c.name}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
