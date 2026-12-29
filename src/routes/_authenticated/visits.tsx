import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronLeft, MapPinCheck } from "lucide-react";
import { invoicesFirstPageQuery, invoicesWithLinesSinceQuery, partiesQuery, visitsQuery } from "@/lib/data";
import { writeOrQueue } from "@/lib/write-queue";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import type { Visit } from "@/lib/types";
import { isLocalOnly } from "@/lib/local-only";
import { usePendingInvoices, useVisitsWithPending } from "@/lib/pending";
import { PeriodPicker, newPeriod, periodLabel, periodWindow, todayKey, type PeriodState } from "@/components/app/PeriodPicker";
import { dayStart } from "@/lib/accounting";
import { formatDateTime, formatTime } from "@/lib/format";
import { isSameCairoDay } from "@/lib/visits";
import { visitsScreenModel } from "@/lib/visits-screen";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";
import { normalizeArabicName } from "@/lib/party-search";
import { visitsCount } from "@/lib/visits-count";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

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
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(visitsQuery()),
      // The invoices of the last days, so a sale counts as a visit even when its visit row never
      // got written. Answers from the device when there is no connection.
      qc.ensureQueryData(invoicesFirstPageQuery(300)).catch(() => []),
    ]),
  component: Visits,
});


/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الزيارات: صلاحية «الزيارات».
 */
function Visits() {
  const denied = useDenied("visits", "الزيارات");
  if (denied) return denied;
  return <VisitsBody />;
}

function VisitsBody() {
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  // The rows the server has plus the ones still on the device: a visit recorded with no signal
  // stays on the list through a reload, not only until the page is drawn again.
  const allVisits = useVisitsWithPending();
  // Visits, and the sales that count as visits, are the branch's: an owner in one branch sees his own.
  const branchView = useBranchView();
  const visits = filterByBranch(allVisits, branchView);
  // Nothing saved and no answer from the server is not "nobody was visited".
  const notLoaded = useNotLoaded("visits");
  // **قايمة العملاء مش على الجهاز ≠ كلهم اتزاروا**: `remaining` كانت بتتحسب من قايمة فاضية
  // فبتطلع «الباقي 0» و«كل العملاء اتزاروا النهارده — ممتاز!» (١٨ ديسمبر ٢٠٢٦).
  const customersMissing = useNotLoaded("customers");
  const listsMissing = notLoaded || customersMissing;
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // Which list he is looking at: who is left, or who was actually visited today.
  const [view, setView] = useState<"remaining" | "visited">("remaining");
  // Today until he picks another day, week, month or two dates. The list is already on the device, so this works offline.
  const [period, setPeriod] = useState<PeriodState>(() => newPeriod("day"));
  const win = periodWindow(period);
  // A day reads the newest 300 invoices, which covers it. A week, a month or two dates read every
  // invoice inside the window, from the same read the reports use: it refuses a saved window that
  // starts after the one asked for, instead of answering with fewer invoices than the period holds.
  const { data: dayInvoices } = useSuspenseQuery(invoicesFirstPageQuery(300));
  const { data: windowInvoices } = useQuery({
    ...invoicesWithLinesSinceQuery(win ? dayStart(win.from).toISOString() : null),
    enabled: !!win,
  });
  const recentInvoices = filterByBranch(win ? (windowInvoices ?? []) : dayInvoices, branchView);
  // The period's invoices are not on the phone: the counts below would be low, so the screen says so
  // instead of letting a short number pass for the real one.
  const windowInvoicesMissing = !!win && !windowInvoices;
  const includesToday = !win || (win.from <= todayKey() && todayKey() <= win.to);
  const isToday = period.kind === "day" && period.day === todayKey();
  /**
   * **كل حساب الشاشة في نداء واحد، متحسوب مرة** (٢٩ ديسمبر ٢٠٢٦): كان جوّه الرسم من غير `useMemo`،
   * و`inWindow` كانت بتحسب حدود القاهرة (`Intl`) مع كل سطر، و`orphanVisits` كانت بتلف على كل
   * العملاء لكل زيارة، و`visitCountOf` كانت بتلف على كل زيارات اليوم مرتين للسطر. قياس على ١٠٬٠٠٠
   * زيارة: ٢٦٩ مللي → ١١ مللي (`visits-screen-speed.test.ts`).
   */
  // A sale invoice saved with no connection is a visit already: it counts before it is sent.
  const pending = usePendingInvoices();
  const pendingIds = pending
    .filter((p) => (p.invoice_type === "cash_sale" || p.invoice_type === "credit_sale") && p.party_id && includesToday && isSameCairoDay(p.created_at))
    .map((p) => p.party_id as string);
  const model = useMemo(
    () =>
      visitsScreenModel({
        visits: visits as unknown as Parameters<typeof visitsScreenModel>[0]["visits"],
        invoices: recentInvoices as unknown as Parameters<typeof visitsScreenModel>[0]["invoices"],
        customers: customers as unknown as Parameters<typeof visitsScreenModel>[0]["customers"],
        win,
        search,
      }),
    [visits, recentInvoices, customers, win?.from, win?.to, search],
  );
  const today = model.today;
  const invoiceVisits = model.invoiceVisits;
  const visitedIds = model.visitedIds;
  const lastVisitById = model.lastVisitById;
  const remaining = model.remaining as unknown as typeof customers;
  const done = model.done as unknown as typeof customers;
  const orphanVisits = model.orphanVisits as unknown as typeof today;
  const visitedTotal = model.visitedTotal;
  const visitedAtOf = (id: string) => lastVisitById.get(id);
  // An invoice still waiting to be sent is a visit in waiting: named under the list, never added to a number.
  const pendingOnly = pendingIds.filter((id) => !visitedIds.has(id));
  // عدد الزيارات للسطر: من الخريطة الجاهزة، مش بحث في كل زيارة.
  const visitCountOf = (id: string) => model.visitCountById.get(id) ?? 0;
  // One day: the time. A longer period: the date and time of the last visit, and how many times.
  // ساعة الزيارة بتوقيت القاهرة زي باقي البرنامج. كانت `toLocaleTimeString` من غير `timeZone`،
  // فاليوم بيتحسب بالقاهرة والساعة اللي جنبه بتوقيت الموبايل: موبايل بتوقيت تاني بيعرض ساعة غير
  // اللي الزيارة اتسجلت بيها، ونفس القايمة بتغيّر الساعة لما تحوّل لفترة أطول (١٩ ديسمبر ٢٠٢٦).
  const whenText = (iso: string, id?: string) =>
    isToday
      ? formatTime(iso)
      : `${formatDateTime(iso)}${id && visitCountOf(id) > 1 ? ` (${visitCountOf(id)} ${t("زيارات")})` : ""}`;

  /**
   * **القايمة بتترسم على دفعات** (٢٩ ديسمبر ٢٠٢٦): الشاشة كانت بترسم **٢٦٤٨ عنصر** مرة واحدة
   * (٢٠٥ عميل + زياراتهم)، وأول محتوى ٢٫٠٩–٢٫١٩ ثانية على ١٥٠٠ فاتورة — وده هيزيد عند مينا
   * (١٠٬٨٣٢ فاتورة). الأرقام فوق (تمت زيارتهم / الباقي) بتفضل **كاملة**، اللي بيتقصّر هو الصفوف
   * المرسومة بس: أول ٥٠، وزرار «حمّل المزيد» بيفتح ١٠٠ كمان في كل دوسة. مفيش معلومة بتتشال.
   */
  const PAGE = 50;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [search, view, period.kind, period.day]);
  const remainingShown = remaining.slice(0, shown);
  const doneShown = done.slice(0, shown);
  const moreRemaining = remaining.length - remainingShown.length;
  const moreDone = done.length - doneShown.length;

  const mark = async (id: string, name: string) => {
    setBusy(id);
    try {
      // A rep records visits in the street, where the connection is the exception. The visit is
      // kept on the device and sent the moment the network is back.
      const outcome = await writeOrQueue({ op: "visit", args: { customer_id: id, customer_name: name, note: null } });
      if (outcome === "queued") {
        // The queued write is the row on the screen (useVisitsWithPending draws it), so a second
        // copy here would show the same visit twice.
        toast.success(t("اتسجلت الزيارة على الجهاز وبتتبعت لوحدها"));
      } else {
        await qc.invalidateQueries({ queryKey: ["visits"] });
        toast.success(t("سُجلت زيارة {name}", { name }));
      }
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر تسجيل الزيارة"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader back title={isToday ? t("زيارات اليوم") : t("الزيارات")} />
      <BranchLine view={branchView} />
      <PeriodPicker value={period} onChange={setPeriod} />
      {!isToday && <p className="mt-2 text-center text-xs text-muted-foreground">{periodLabel(period)}</p>}
      {windowInvoicesMissing && (
        <div className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {t("فواتير الفترة مش محمّلة على الهاتف — الأرقام ناقصة. افتح التقارير لنفس الفترة مرة واحدة وأنت متصل.")}
        </div>
      )}
      <div className="mt-2" />
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setView("visited")}
          aria-pressed={view === "visited"}
          className={`rounded-xl border p-3 text-center shadow-card ${view === "visited" ? "border-success bg-success/10" : "border-border bg-card"}`}
        >
          <p className="text-xs text-muted-foreground">{t("تمت زيارتهم")}</p>
          <p className="mt-1 text-xl font-bold text-success">{visitsCount(visitedTotal, windowInvoicesMissing)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("اضغط للعرض")}</p>
        </button>
        <button
          type="button"
          onClick={() => setView("remaining")}
          aria-pressed={view === "remaining"}
          className={`rounded-xl border p-3 text-center shadow-card ${view === "remaining" ? "border-warning bg-warning/10" : "border-border bg-card"}`}
        >
          <p className="text-xs text-muted-foreground">{t("الباقي")}</p>
          <p className="mt-1 text-xl font-bold text-warning-deep">{visitsCount(remaining.length, windowInvoicesMissing || customersMissing)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("اضغط للعرض")}</p>
        </button>
      </div>
      {!isLocalOnly() && pendingOnly.length > 0 && (
        <p className="mt-2 rounded-xl border border-warning/40 bg-warning/10 p-2 text-center text-xs font-semibold text-warning-deep">
          {t("{n} فاتورة لسه ما اتبعتتش — هتتحسب زيارة أول ما تتبعت", { n: pendingOnly.length })}
        </p>
      )}
      <div className="mt-3">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث عن عميل...")} />
      </div>
      {view === "remaining" ? (
        <>
      <h2 className="mt-4 mb-2 text-sm font-bold">{isToday ? t("لم تتم زيارتهم بعد") : t("لم تتم زيارتهم في الفترة")}</h2>
      <div className="space-y-2">
        {remainingShown.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{c.name}</p>
              {c.phone && <p className="text-xs text-muted-foreground" dir="ltr">{c.phone}</p>}
            </div>
            {includesToday && (
              <Button size="sm" variant="info" disabled={busy === c.id} onClick={() => mark(c.id, c.name)}>
                <MapPinCheck className="size-4" /> {t("سجّل زيارة")}
              </Button>
            )}
          </div>
        ))}
        {moreRemaining > 0 && (
          <Button size="chip" variant="chip" className="w-full" onClick={() => setShown((n) => n + 100)}>
            {t("حمّل {n} كمان", { n: String(Math.min(100, moreRemaining)) })} · {t("فاضل {n}", { n: String(moreRemaining) })}
          </Button>
        )}
        {remaining.length === 0 &&
          (listsMissing ? (
            <NotLoadedState what={t("العملاء")} queryKey={customersMissing ? ["customers"] : ["visits"]} />
          ) : (
            <EmptyState>{isToday ? t("كل العملاء اتزاروا النهارده — ممتاز!") : t("كل العملاء اتزاروا في الفترة دي")}</EmptyState>
          ))}
      </div>
        </>
      ) : (
        <>
          <div className="mt-4 mb-2 flex items-center justify-between">
            <h2 className="text-sm font-bold">{isToday ? t("تمت زيارتهم اليوم") : t("تمت زيارتهم في الفترة")}</h2>
            <Button size="chip" variant="chip" onClick={() => setView("remaining")}>
              <ChevronLeft className="size-3.5 ltr:rotate-180" /> {t("الباقي")}
            </Button>
          </div>
          <div className="space-y-2">
            {doneShown.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
                <Check className="size-4 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.phone ? <span dir="ltr">{c.phone}</span> : t("بدون رقم")}
                    {visitedAtOf(c.id) ? ` • ${whenText(visitedAtOf(c.id) as string, c.id)}` : ""}
                  </p>
                </div>
              </div>
            ))}
            {orphanVisits.map((v) => (
              <div key={v.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
                <Check className="size-4 shrink-0 text-success" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{v.customer_name}</p>
                  <p className="text-xs text-muted-foreground">{whenText(v.visited_at)}</p>
                </div>
              </div>
            ))}
            {moreDone > 0 && (
              <Button size="chip" variant="chip" className="w-full" onClick={() => setShown((n) => n + 100)}>
                {t("حمّل {n} كمان", { n: String(Math.min(100, moreDone)) })} · {t("فاضل {n}", { n: String(moreDone) })}
              </Button>
            )}
            {visitedTotal === 0 &&
              (notLoaded ? (
                <NotLoadedState what={t("الزيارات")} queryKey={["visits"]} />
              ) : (
                <EmptyState>{isToday ? t("لسه ما اتزارش حد النهارده") : t("ما اتزارش حد في الفترة دي")}</EmptyState>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
