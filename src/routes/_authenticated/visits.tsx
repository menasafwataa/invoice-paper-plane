import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, ChevronLeft, MapPinCheck } from "lucide-react";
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
  // Which list he is looking at: who is left, or who was actually visited today.
  const [view, setView] = useState<"remaining" | "visited">("remaining");

  const today = visits.filter((v) => sameDay(v.visited_at));
  // A sale invoice saved with no connection is a visit already: it counts before it is sent.
  const pending = usePendingInvoices();
  const pendingIds = pending
    .filter((p) => (p.invoice_type === "cash_sale" || p.invoice_type === "credit_sale") && p.party_id && isSameLocalDay(p.created_at))
    .map((p) => p.party_id as string);
  // The count is what the database holds. An invoice still waiting to be sent is a visit in waiting:
  // it is named under the list instead of being added to a number that would then fall back again.
  const visitedIds = new Set(today.map((v) => v.customer_id).filter(Boolean) as string[]);
  const pendingOnly = pendingIds.filter((id) => !visitedIds.has(id));
  const s = search.trim().toLowerCase();
  const matches = (name: string | null | undefined, phone?: string | null) => !s || `${name ?? ""} ${phone ?? ""}`.toLowerCase().includes(s);
  const remaining = customers.filter((c) => !visitedIds.has(c.id)).filter((c) => matches(c.name, c.phone));
  const done = customers.filter((c) => visitedIds.has(c.id)).filter((c) => matches(c.name, c.phone));
  // A visit whose customer record is gone still counts: the sheet keeps the name it was given.
  const doneNames = new Set(done.map((c) => c.name));
  const orphanVisits = today
    .filter((v) => !v.customer_id || !customers.some((c) => c.id === v.customer_id))
    .filter((v) => !doneNames.has(v.customer_name))
    .filter((v) => matches(v.customer_name));
  const visitedTotal = done.length + orphanVisits.length;
  const visitedAtOf = (id: string) => today.filter((v) => v.customer_id === id).map((v) => v.visited_at).sort().pop();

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
        <button
          type="button"
          onClick={() => setView("visited")}
          aria-pressed={view === "visited"}
          className={`rounded-xl border p-3 text-center shadow-card ${view === "visited" ? "border-success bg-success/10" : "border-border bg-card"}`}
        >
          <p className="text-[11px] text-muted-foreground">{t("تمت زيارتهم")}</p>
          <p className="mt-1 text-xl font-bold text-success">{visitedTotal}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">{t("اضغط للعرض")}</p>
        </button>
        <button
          type="button"
          onClick={() => setView("remaining")}
          aria-pressed={view === "remaining"}
          className={`rounded-xl border p-3 text-center shadow-card ${view === "remaining" ? "border-warning bg-warning/10" : "border-border bg-card"}`}
        >
          <p className="text-[11px] text-muted-foreground">{t("الباقي")}</p>
          <p className="mt-1 text-xl font-bold text-warning">{remaining.length}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">{t("اضغط للعرض")}</p>
        </button>
      </div>
      {pendingOnly.length > 0 && (
        <p className="mt-2 rounded-xl border border-warning/40 bg-warning/10 p-2 text-center text-[11px] font-semibold text-warning">
          {t("{n} فاتورة لسه ما اتبعتتش — هتتحسب زيارة أول ما تتبعت", { n: pendingOnly.length })}
        </p>
      )}
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن عميل...")} />
      </div>
      {view === "remaining" ? (
        <>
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
        </>
      ) : (
        <>
          <div className="mt-4 mb-2 flex items-center justify-between">
            <h2 className="text-sm font-bold">{t("تمت زيارتهم اليوم")}</h2>
            <Button size="chip" variant="chip" onClick={() => setView("remaining")}>
              <ChevronLeft className="size-3.5 ltr:rotate-180" /> {t("الباقي")}
            </Button>
          </div>
          <div className="space-y-2">
            {done.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
                <Check className="size-4 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.phone ? <span dir="ltr">{c.phone}</span> : t("بدون رقم")}
                    {visitedAtOf(c.id) ? ` • ${new Date(visitedAtOf(c.id) as string).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}` : ""}
                  </p>
                </div>
              </div>
            ))}
            {orphanVisits.map((v) => (
              <div key={v.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
                <Check className="size-4 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{v.customer_name}</p>
                  <p className="text-xs text-muted-foreground">{new Date(v.visited_at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</p>
                </div>
              </div>
            ))}
            {visitedTotal === 0 && <EmptyState>{t("لسه ما اتزارش حد النهارده")}</EmptyState>}
          </div>
        </>
      )}
    </div>
  );
}
