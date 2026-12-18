import { NotLoadedState } from "@/components/app/NotLoadedState";
import { Money } from "@/components/app/Money";
import { balanceTone, custodySideWord, custodyTone } from "@/lib/accounting";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FileDown, HandCoins, Plus, Printer, Wallet } from "lucide-react";
import { advancesQuery, memberCashQuery, settingsQuery, teamQuery } from "@/lib/data";
import { formatDateTime, formatMoney, parseNumber, moneyWithCurrency, currencyOf } from "@/lib/format";
import { usePendingExpenses, usePendingInvoices, usePendingPayments } from "@/lib/pending";
import { logoSrc, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ExportXlsx } from "@/components/app/ExportXlsx";
import { SearchBox } from "@/components/app/SearchBox";
import { DateField } from "@/components/app/DateField";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { t } from "@/lib/i18n";
import { defaultCustodyMember } from "@/lib/custody-default";
import { writeOrQueue } from "@/lib/write-queue";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { cairoDay } from "@/lib/cairo-time";

export const Route = createFileRoute("/_authenticated/custody")({
  head: () => ({
    meta: [
      { title: "العهدة والسلف — المندوب" },
      { name: "description", content: "صندوق نقدية كل مندوب: تسليم العهدة وتسوياتها." },
      { property: "og:title", content: "العهدة والسلف — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    // The cash figures come from the server, so opening this screen no longer starts a download of
    // every invoice, voucher and expense in the company.
    Promise.all([qc.ensureQueryData(advancesQuery()), qc.ensureQueryData(memberCashQuery(null)), qc.ensureQueryData(settingsQuery()), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: Custody,
});

/** The Cairo calendar day, not the UTC one and not the device's: a sale at 1 AM belongs to that morning. */
const localDay = (iso: string): string => cairoDay(iso);

function Custody() {
  const { data: advances } = useSuspenseQuery(advancesQuery());
  // A list the device has nothing for must not read as "nothing recorded".
  const advancesMissing = useNotLoaded("advances");
  const [closeDate, setCloseDate] = useState(() => localDay(new Date().toISOString()));
  // Cash per rep, added up on the server (member_cash). The screen used to download every invoice,
  // every voucher and every expense in the company to add up one number per rep.
  const cashAll = useSuspenseQuery(memberCashQuery(null)).data;
  const cashDay = useSuspenseQuery(memberCashQuery(closeDate)).data;
  const cashMissing = useNotLoaded("member_cash");
  // The SQL that adds it up has not been run on this database yet: say so instead of showing a
  // number the app cannot stand behind.
  const cashReady = !cashMissing && !cashAll.unavailable && !cashDay.unavailable;
  // Money made on this phone and not sent yet is still this rep's money.
  const queuedInvoices = usePendingInvoices();
  const queuedPayments = usePendingPayments();
  const queuedExpenses = usePendingExpenses();
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState("");
  const [kind, setKind] = useState<"give" | "settle">("give");
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const me = team?.me ?? null;
  const members = team?.members ?? [];
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  // A member row with no name yet must not read «undefined» on the screen: the shop needs a person
  // it can recognise, so an unnamed member shows the first letters of the id, never a blank word.
  const nameOf = (id: string | null | undefined) => {
    const m = id ? members.find((x) => x.user_id === id) : undefined;
    const name = String(m?.display_name ?? "").trim() || String(m?.rep_code ?? "").trim();
    return name || (id ? String(id).slice(0, 6) : t("مندوب"));
  };

  const balances = new Map<string, number>();
  for (const a of advances) balances.set(a.member_id, (balances.get(a.member_id) ?? 0) + (a.kind === "give" ? Number(a.amount) : -Number(a.amount)));

  // Cash that should physically be with each member: what he collected (cash sales + customer
  // receipts), minus what he spent (expenses), minus the custody he already handed over
  // (تسليم net of تسوية). A sale return hands cash back, so it counts against the sales.
  // What is still queued on the device, worked out exactly the way the server works it out.
  const queuedCash = useMemo(
    () =>
      [
        ...queuedInvoices.map((i) => ({
          at: i.created_at,
          cashSales:
            i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale"
              ? Number(i.paid_amount)
              : i.invoice_type === "sale_return"
                ? -Number(i.total)
                : 0,
          collected: 0,
          spent: 0,
        })),
        ...queuedPayments
          .filter((x) => x.party_type === "customer")
          .map((x) => ({ at: x.created_at, cashSales: 0, collected: Number(x.amount), spent: 0 })),
        ...queuedExpenses.map((x) => ({ at: x.created_at, cashSales: 0, collected: 0, spent: Number(x.amount) })),
      ],
    [queuedInvoices, queuedPayments, queuedExpenses],
  );
  /** Null when the server figure is not there: the screen says "—" rather than a made-up number. */
  const cashOf = (id: string, day?: string) => {
    if (!cashReady) return null;
    const row = (day ? cashDay.rows : cashAll.rows).find((r) => r.member_id === id);
    let cashSales = Number(row?.cash_sales ?? 0);
    let collected = Number(row?.collected ?? 0);
    let spent = Number(row?.spent ?? 0);
    const handed = Number(row?.handed ?? 0);
    if (me?.user_id === id) {
      for (const q of queuedCash) {
        if (day && cairoDay(q.at) !== day) continue;
        cashSales += q.cashSales;
        collected += q.collected;
        spent += q.spent;
      }
    }
    return { cashSales, collected, spent, handed, inHand: cashSales + collected - spent - handed };
  };
  const whoList = members.filter((m) => isAdmin || m.user_id === me?.user_id);
  const list = [...advances].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const q = search.trim().toLowerCase();
  const shown = list.filter((a) => !q || `${nameOf(a.member_id)} ${a.note ?? ""}`.toLowerCase().includes(q));
  const doc = () =>
    reportHtml(
      settings.store_name || t("مبيعاتي"),
      t("العهدة والسلف"),
      [...balances.entries()]
        .map(([id, bal]) => [nameOf(id), moneyWithCurrency(bal, settings)] as [string, string])
        .concat(shown.map((a) => [`${nameOf(a.member_id)} — ${a.kind === "give" ? t("تسليم عهدة") : t("تسوية")} — ${formatDateTime(a.created_at)}${a.note ? ` — ${a.note}` : ""}`, `${a.kind === "give" ? "+" : "−"}${moneyWithCurrency(a.amount, settings)}`] as [string, string])),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const pdf = async () => {
    try {
      const { result } = await sharePdf(doc(), `${t("العهدة والسلف")}-${localDay(new Date().toISOString())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  const save = async () => {
    const v = amount;
    if (!member || v <= 0) {
      toast.error(t("اختر المندوب واكتب مبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    try {
      const outcome = await writeOrQueue({ op: "advance", args: { member_id: member, kind, amount: v, note: note.trim() || null } });
      await qc.invalidateQueries({ queryKey: ["advances"] });
      if (outcome === "queued") {
        setOpen(false);
        setAmount(0);
        setNote("");
        toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
        return;
      }
      setOpen(false);
      setAmount(0);
      setNote("");
      toast.success(t("تم الحفظ"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ — جرّب تاني"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        back
        title={t("العهدة والسلف")}
        actions={isAdmin ? <Button onClick={() => { setMember(defaultCustodyMember(me, members)); setOpen(true); }}><Plus /> {t("حركة جديدة")}</Button> : undefined}
      />
      <div className="mt-3 flex gap-2">
        <div className="flex-1"><SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو الملاحظة...")} /></div>
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("طباعة")} onClick={() => void printDoc(doc())} disabled={list.length === 0}><Printer className="size-5" /></Button>
        <ExportXlsx
          filename={`${t("العهدة والسلف")}-${localDay(new Date().toISOString())}`}
          sheetName={t("العهدة")}
          // الملف كان بيطلّع السلف بس، وأرقام الكاش اللي فوق على الشاشة (مبيعات نقدية، تحصيل،
          // مصروف، تسليمات، المتبقي في الإيد) مكانتش بتتصدّر خالص. دلوقتي الجدولين في نفس الورقة:
          // كاش كل شخص الأول، وبعده حركات العهدة. رقم مش متاح بيتساب فاضي — مش صفر.
          rows={() => {
            const money2 = (n: number | null | undefined) =>
              n === null || n === undefined || !Number.isFinite(Number(n)) ? "" : Math.round(Number(n) * 100) / 100;
            return [
              [t("الشخص"), t("مبيعات نقدية"), t("تحصيل"), t("مصروف"), t("تسليمات"), t("المتبقي في الإيد")],
              ...whoList.map((m) => {
                const c = cashOf(m.user_id);
                return [
                  nameOf(m.user_id),
                  money2(c?.cashSales),
                  money2(c?.collected),
                  money2(c?.spent),
                  money2(c?.handed),
                  money2(c?.inHand),
                ];
              }),
              [],
              [t("الشخص"), t("النوع"), t("التاريخ"), t("المبلغ"), t("ملاحظة")],
              ...shown.map((a) => [nameOf(a.member_id), a.kind === "give" ? t("تسليم عهدة") : t("تسوية"), formatDateTime(a.created_at), Number(a.amount), a.note ?? ""]),
            ];
          }}
        />
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("مشاركة PDF")} onClick={() => void pdf()} disabled={list.length === 0}><FileDown className="size-5" /></Button>
      </div>
      <div className="mt-3 space-y-2">
        {whoList.map((m) => {
          const c = cashOf(m.user_id);
          return (
            <div key={m.user_id} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-1.5 font-bold"><Wallet className="size-4 text-primary" /> {nameOf(m.user_id)}</p>
                <p className={`text-lg font-bold ${c ? balanceTone(c.inHand, "rep") : "text-muted-foreground"}`}>{c ? moneyWithCurrency(c.inHand, settings) : "—"}</p>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {c
                  ? t("مبيعات نقدية {a} + تحصيلات {b} − مصاريف {c} − تسليم عهدة {d}", { a: moneyWithCurrency(c.cashSales, settings), b: moneyWithCurrency(c.collected, settings), c: moneyWithCurrency(c.spent, settings), d: moneyWithCurrency(c.handed, settings) })
                  : t("كاش العهدة محتاج تحديث قاعدة البيانات — شغّل ملف member_cash")}
              </p>
            </div>
          );
        })}
        {whoList.length === 0 && (advancesMissing ? <NotLoadedState what={t("العهدة")} queryKey={["advances"]} /> : <EmptyState>{t("لا توجد عهدة مسجلة بعد")}</EmptyState>)}
      </div>

      <div className="mt-4 rounded-xl border border-border bg-card p-3.5 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{t("قفل اليوم")}</h2>
          <DateField value={closeDate} onChange={setCloseDate} className="h-8 px-2 text-xs" overlayClassName="text-xs" />
        </div>
        <div className="mt-2 space-y-1.5">
          {whoList.map((m) => {
            const c = cashOf(m.user_id, closeDate);
            return (
              <div key={m.user_id} className="flex items-center justify-between rounded-lg bg-secondary px-2.5 py-2">
                <div>
                  <p className="text-xs font-bold">{nameOf(m.user_id)}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {c
                      ? t("نقدية {a} · تحصيل {b} · مصاريف {c} · تسليم {d}", { a: moneyWithCurrency(c.cashSales, settings), b: moneyWithCurrency(c.collected, settings), c: moneyWithCurrency(c.spent, settings), d: moneyWithCurrency(c.handed, settings) })
                      : t("مش محسوب")}
                  </p>
                </div>
                <p className={`text-sm font-bold ${c ? balanceTone(c.inHand, "rep") : "text-muted-foreground"}`}>{c ? moneyWithCurrency(c.inHand, settings) : "—"}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {t("إجمالي كاش اليوم: {v}", { v: cashReady ? moneyWithCurrency(whoList.reduce((sum, m) => sum + (cashOf(m.user_id, closeDate)?.inHand ?? 0), 0), settings) : "—" })}
        </p>
      </div>

      <h2 className="mt-5 mb-2 text-sm font-bold">{t("أرصدة العهدة")}</h2>
      <div className="space-y-2">
        {[...balances.entries()].map(([id, bal]) => (
          <div key={id} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
            <p className="font-bold">{nameOf(id)}</p>
            <p className={`text-lg font-bold ${custodyTone(bal)}`}>
              {custodySideWord(bal) ? `${custodySideWord(bal)} ` : ""}
              <Money value={Math.abs(bal)} settings={settings} />
            </p>
          </div>
        ))}
        {balances.size === 0 && (advancesMissing ? <NotLoadedState what={t("العهدة")} queryKey={["advances"]} /> : <EmptyState>{t("لا توجد عهدة مسجلة بعد")}</EmptyState>)}
      </div>
      <h2 className="mt-5 mb-2 text-sm font-bold">{t("الحركات")}</h2>
      <div className="space-y-2">
        {shown.map((a) => (
          <div key={a.id} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">{nameOf(a.member_id)} — {a.kind === "give" ? t("تسليم عهدة") : t("تسوية")}</p>
              <span className={`font-bold ${a.kind === "give" ? "text-success" : "text-destructive"}`}>{a.kind === "give" ? "+" : "−"}<Money value={a.amount} settings={settings} /></span>
            </div>
            <p className="text-xs text-muted-foreground">{formatDateTime(a.created_at)}{a.note ? ` — ${a.note}` : ""}</p>
          </div>
        ))}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("حركة عهدة")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <div className="flex gap-1.5">
              <Button size="chip" variant={kind === "give" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("give")}>{t("تسليم عهدة")}</Button>
              <Button size="chip" variant={kind === "settle" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("settle")}>{t("تسوية")}</Button>
            </div>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={member} onChange={(e) => setMember(e.target.value)}>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>)}
            </select>
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("المبلغ")}
              <NumberField placeholder={t("مثلاً قيمة العهدة")} value={amount} onValue={setAmount} />
            </label>
            <Input placeholder={t("ملاحظة (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            {!(Number(amount) > 0) && <p className="w-full text-center text-xs font-semibold text-muted-foreground">{t("اكتب المبلغ الأول")}</p>}
            <Button onClick={save} disabled={saving || !(Number(amount) > 0)}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {list.length === 0 && balances.size > 0 && null}
      <HandCoins className="hidden" />
    </div>
  );
}
