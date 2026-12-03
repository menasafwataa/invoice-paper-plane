import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, ChevronLeft, FileDown, HandCoins, Hourglass, Landmark, MessageCircle, PackageX, Printer, Share2, TrendingDown, TrendingUp, Trophy, Truck, Wallet } from "lucide-react";
import { expensesQuery, invoicesWithLinesSinceQuery, paymentsQuery, productsQuery, settingsQuery, targetsQuery, teamQuery } from "@/lib/data";
import { supabase } from "@/integrations/supabase/client";
import { usePendingInvoices } from "@/lib/pending";
import { buildReport, dayKey, inRange, lineHasCost, lineProfit, reportFromIso, windowOf, type ReportRange } from "@/lib/accounting";
import { formatMoney } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { logoSrc, openWhatsapp, reportHtml, sharePdf, shareText } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { PageHeader } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

import { t } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "التقارير — المندوب" },
      { name: "description", content: "تقارير المبيعات والمرتجعات والمشتريات والمصروفات والأرباح لليوم والشهر." },
      { property: "og:title", content: "التقارير — المندوب" },
      { property: "og:description", content: "تقارير المبيعات والأرباح والمصروفات." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    Promise.all([
      qc.ensureQueryData(invoicesWithLinesSinceQuery(reportFromIso("month"))),
      qc.ensureQueryData(expensesQuery()),
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(settingsQuery()),
      qc.ensureQueryData(paymentsQuery()),
    ]),
  component: Reports,
});

/** Moves a YYYY-MM-DD by whole days, staying on the local calendar. */
const shiftDay = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00`);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
};

type PeriodKind = "day" | "week" | "month" | "range" | "all";
const PERIODS: Array<[PeriodKind, string]> = [["day", "يوم"], ["week", "أسبوع"], ["month", "شهر"], ["range", "فترة"], ["all", "الكل"]];

/** «٣ ديسمبر ٢٠٢٦» — the day as he reads it, not as the input writes it. */
const prettyDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG", { day: "numeric", month: "long", year: "numeric" });
const prettyShort = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("ar-EG", { day: "numeric", month: "long" });
const prettyMonth = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, 1).toLocaleDateString("ar-EG", { month: "long", year: "numeric" });
};

function Reports() {
  const [period, setPeriod] = useState<PeriodKind>("month");
  const todayKey = dayKey(new Date());
  const [day, setDay] = useState(todayKey);
  const [from, setFrom] = useState(todayKey);
  const [to, setTo] = useState(todayKey);
  const [month, setMonth] = useState(todayKey.slice(0, 7));
  const win = windowOf(period, { day, from, to, month });
  // Everything but «الكل» is a chosen window; the report reads the window, not a preset name.
  const range: ReportRange = win ? "custom" : "all";
  const periodLabel = !win
    ? t("كل الفترات")
    : period === "day"
      ? prettyDay(win.from)
      : period === "month"
        ? prettyMonth(month)
        : period === "week"
          ? `${prettyShort(win.from)} – ${prettyShort(win.to)}`
          : `${prettyShort(win.from)} – ${prettyShort(win.to)}`;
  // Only the period on screen, with its lines: this used to download every invoice and every
  // line ever written (67k rows) and then filter it down to one month on the phone.
  const { data: savedInvoices } = useSuspenseQuery(invoicesWithLinesSinceQuery(reportFromIso(range, new Date(), win)));
  // A sale made with no signal is still today's sale: the report counts it before it is sent,
  // exactly as the invoices list already shows it.
  const pending = usePendingInvoices();
  const invoices = pending.length ? [...pending, ...savedInvoices] : savedInvoices;
  const { data: expenses } = useSuspenseQuery(expensesQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: payments } = useSuspenseQuery(paymentsQuery());
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: targets } = useSuspenseQuery(targetsQuery());
  const monthKey = new Date().toISOString().slice(0, 7);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const salesOf = (uid: string) =>
    invoices
      .filter((i) => i.created_by === uid && new Date(i.created_at).getTime() >= monthStart)
      .reduce((s, i) => s + (i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale" ? Number(i.total) : i.invoice_type === "sale_return" ? -Number(i.total) : 0), 0);
  const [note, setNote] = useState("");
  const r = buildReport(invoices, expenses, products, range, new Date(), payments, win);
  const netSales = r.sales - r.returns;

  // Most profitable product and invoice in the chosen period, same profit math as the profits screen:
  // net line revenue minus cost (bonus units count at cost), returns subtract, invoice discount and extras included.
  const top = useMemo(() => {
    const costMap = new Map<string, number>();
    for (const p of products) costMap.set(p.id, Number(p.cost_price) || 0);
    const byItem = new Map<string, number>();
    const byInvoice = new Map<string, { id: string; label: string; profit: number }>();
    // Same rule as the report: a line with no cost recorded is not profit, so it is left out here too.
    const costedProfit = (inv: Invoice) => {
      let p = 0;
      for (const it of inv.invoice_items ?? []) if (lineHasCost(it, costMap)) p += lineProfit(it, costMap);
      return p - (Number(inv.discount) || 0) + (Number(inv.extra_total) || 0);
    };
    for (const inv of invoices) {
      if (!inRange(inv.created_at, range)) continue;
      const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
      if (!sign) continue;
      for (const it of inv.invoice_items ?? []) if (lineHasCost(it, costMap)) byItem.set(it.product_name, (byItem.get(it.product_name) ?? 0) + sign * lineProfit(it, costMap));
      // A return lowers the profit of the original invoice it belongs to.
      const key = sign === 1 ? inv.id : inv.ref_invoice_id;
      if (!key) continue;
      const cur = byInvoice.get(key) ?? { id: key, label: "", profit: 0 };
      if (sign === 1) cur.label = `${inv.number ? `#${inv.number} — ` : ""}${inv.party_name || t("نقدي")}`;
      cur.profit += sign * costedProfit(inv);
      byInvoice.set(key, cur);
    }
    const item = [...byItem.entries()].sort((a, b) => b[1] - a[1])[0];
    const invoice = [...byInvoice.values()].filter((v) => v.label).sort((a, b) => b.profit - a.profit)[0];
    return { item, invoice };
  }, [invoices, products, range]);

  const reportDoc = () =>
    reportHtml(settings.store_name || t("مبيعاتي"), periodLabel,
      metrics.map((m) => [m.label, `${formatMoney(m.value)} ${settings.currency}`] as [string, string]).concat([
        [t("صافي المبيعات بعد المرتجعات"), `${formatMoney(netSales)} ${settings.currency}`],
        [t("الربح الإجمالي"), `${formatMoney(r.grossProfit)} ${settings.currency}`],
        [t("صافي الربح (بعد المصروفات)"), `${formatMoney(r.netProfit)} ${settings.currency}`],
        [t("عدد الفواتير"), String(r.count)],
      ]).concat(r.uncostedLines > 0 ? [[t("بنود من غير تكلفة مسجلة (مش محسوبة في الربح)"), `${r.uncostedLines} — ${formatMoney(r.uncostedSales)} ${settings.currency}`] as [string, string]] : []).concat(note.trim() ? [[t("ملاحظة"), note.trim()] as [string, string]] : []), settings.currency, logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
      [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "));

  const pdf = async () => {
    try {
      const { result } = await sharePdf(reportDoc(), `${t("تقرير")}-${new Date().toISOString().slice(0, 10)}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف"));
    }
  };

  const text = () => {
    const period = periodLabel;
    return (
      t("تقرير {period} — {store_name}\n------------------------\n", { period: period, store_name: settings.store_name }) +
      t("المبيعات قبل الخصم: {v0}\nخصم البنود: {v1}\nمنها عروض الكميات: {v2}\nخصم الفاتورة: {v3}\nمصاريف إضافية: {v4}\n", { v0: formatMoney(r.grossSales), v1: formatMoney(r.lineDiscounts), v2: formatMoney(r.promoDiscounts), v3: formatMoney(r.discounts), v4: formatMoney(r.extras) }) +
      (r.bonusValue > 0 ? t("بونص مجاني (بقيمة البيع): {v0}\n", { v0: formatMoney(r.bonusValue) }) : "") +
      t("المبيعات: {v0}\nالمرتجعات: {v1}\nصافي المبيعات: {v2}\n", { v0: formatMoney(r.sales), v1: formatMoney(r.returns), v2: formatMoney(netSales) }) +
      t("المشتريات: {v0}\nالمصروفات: {v1}\n", { v0: formatMoney(r.purchases), v1: formatMoney(r.expenses) }) +
      t("تحصيلات من العملاء: {v0}\nمدفوعات للموردين: {v1}\n", { v0: formatMoney(r.collections), v1: formatMoney(r.supplierPaid) }) +
      t("الربح الإجمالي: {v0}\nصافي الربح: {v1} {currency}\nعدد الفواتير: {count}", { v0: formatMoney(r.grossProfit), v1: formatMoney(r.netProfit), currency: settings.currency, count: r.count }) +
      (r.uncostedLines > 0 ? t("\n{n} بند من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0} {currency})", { n: r.uncostedLines, v0: formatMoney(r.uncostedSales), currency: settings.currency }) : "") +
      (note.trim() ? `\n${t("ملاحظة:")} ${note.trim()}` : "")
    );
  };

  const metrics = [
    { label: t("المبيعات (صافي بعد الخصم)"), value: r.sales, icon: TrendingUp, cls: "text-success" },
    { label: t("قبل الخصم (بأسعار الأصناف)"), value: r.grossSales, icon: TrendingUp, cls: "text-info" },
    { label: t("خصم البنود"), value: r.lineDiscounts, icon: TrendingDown, cls: "text-warning" },
    { label: t("منه: عروض الكميات"), value: r.promoDiscounts, icon: TrendingDown, cls: "text-warning" },
    { label: t("بونص مجاني (بقيمة البيع)"), value: r.bonusValue, icon: TrendingDown, cls: "text-warning" },
    { label: t("خصم الفاتورة"), value: r.discounts, icon: TrendingDown, cls: "text-warning" },
    { label: t("مصاريف إضافية (دخل)"), value: r.extras, icon: Banknote, cls: "text-info" },
    { label: t("المرتجعات"), value: r.returns, icon: TrendingDown, cls: "text-destructive" },
    { label: t("المشتريات"), value: r.purchases, icon: Truck, cls: "text-warning" },
    { label: t("المصروفات"), value: r.expenses, icon: Wallet, cls: "text-info" },
    { label: t("نقدي محصّل"), value: r.cashIn, icon: Banknote, cls: "text-success" },
    { label: t("آجل مستحق"), value: r.creditOut, icon: Hourglass, cls: "text-warning" },
    { label: t("تحصيلات من العملاء"), value: r.collections, icon: HandCoins, cls: "text-success" },
    { label: t("مدفوعات للموردين"), value: r.supplierPaid, icon: Landmark, cls: "text-info" },
  ];

  return (
    <div>
      <PageHeader title={t("التقارير")} />
      <TargetsBlock team={team} targets={targets ?? []} monthKey={monthKey} salesOf={salesOf} invoices={invoices} currency={settings.currency} monthStart={monthStart} />
      <div className="flex gap-1.5">
        {PERIODS.map(([k, l]) => (
          <Button key={k} size="chip" variant={period === k ? "chipActive" : "chip"} className="flex-1" onClick={() => setPeriod(k)}>
            {t(l)}
          </Button>
        ))}
      </div>
      <div className="mt-2 rounded-xl border border-border bg-card p-2.5 shadow-card">
        <p className="text-center text-xs text-muted-foreground">{t("الفترة")}</p>
        <p className="mt-0.5 text-center text-sm font-bold text-primary">{periodLabel}</p>
        {period === "day" && (
          <input type="date" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={day} max={todayKey} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t("اليوم")} />
        )}
        {period === "week" && (
          <div className="mt-2 flex items-center gap-2">
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع اللي فات")} onClick={() => setDay(shiftDay(win?.from ?? day, -7))}><ChevronLeft className="size-4 ltr:rotate-180" /></Button>
            <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={day} max={todayKey} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t("أي يوم في الأسبوع")} />
            <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("الأسبوع الجاي")} onClick={() => setDay(shiftDay(win?.from ?? day, 7))}><ChevronLeft className="size-4 rotate-180 ltr:rotate-0" /></Button>
          </div>
        )}
        {period === "month" && (
          <input type="month" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={month} max={todayKey.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("الشهر")} />
        )}
        {period === "range" && (
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("من")}</span>
              <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label={t("من تاريخ")} />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <span className="w-10 shrink-0 text-muted-foreground">{t("إلى")}</span>
              <input type="date" className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" value={to} min={from} max={todayKey} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label={t("إلى تاريخ")} />
            </label>
          </div>
        )}
      </div>
      <Link to="/profits" className="mt-2 block rounded-xl border border-primary/40 bg-primary-soft p-3 text-center text-sm font-bold text-primary shadow-card">
        {t("تقرير الأرباح لكل صنف ولكل عميل")}
      </Link>
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
          <Trophy className="size-5 text-success" />
          <p className="mt-1.5 text-xs text-muted-foreground">{t("المنتج الأكثر ربحاً")}</p>
          {top.item ? (
            <>
              <p className="truncate text-sm font-bold">{top.item[0]}</p>
              <p className={`text-lg font-bold ${top.item[1] >= 0 ? "text-success" : "text-destructive"}`}>{formatMoney(top.item[1])}</p>
            </>
          ) : (
            <p className="mt-1 text-sm font-bold text-muted-foreground">{t("لا مبيعات")}</p>
          )}
        </div>
        {top.invoice ? (
          <Link to="/invoice/$id" params={{ id: top.invoice.id }} className="block rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Trophy className="size-5 text-success" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الفاتورة الأكثر ربحاً")}</p>
            <p className="truncate text-sm font-bold">{top.invoice.label}</p>
            <p className={`text-lg font-bold ${top.invoice.profit >= 0 ? "text-success" : "text-destructive"}`}>{formatMoney(top.invoice.profit)}</p>
          </Link>
        ) : (
          <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Trophy className="size-5 text-success" />
            <p className="mt-1.5 text-xs text-muted-foreground">{t("الفاتورة الأكثر ربحاً")}</p>
            <p className="mt-1 text-sm font-bold text-muted-foreground">{t("لا مبيعات")}</p>
          </div>
        )}
      </div>
      <DeadStockBlock invoices={invoices} products={products} currency={settings.currency} />
      <div className="mt-3 rounded-2xl bg-primary p-5 text-primary-foreground shadow-card">
        <p className="text-sm opacity-90">{t("صافي المبيعات (بعد الخصم والمرتجعات)")}</p>
        <p className="mt-1 font-display text-3xl font-extrabold">{formatMoney(netSales)} <span className="text-base">{settings.currency}</span></p>
        <p className="mt-1 text-xs opacity-80">{r.count}  {t("فاتورة بيع")}</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {metrics.map((m) => (
          <div key={m.label} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
            <m.icon className={`size-5 ${m.cls}`} />
            <p className="mt-1.5 text-xs text-muted-foreground">{m.label}</p>
            <p className={`text-lg font-bold ${m.cls}`}>{formatMoney(m.value)}</p>
          </div>
        ))}
        <div className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("الربح الإجمالي")}</p>
          <p className="text-lg font-bold text-primary">{formatMoney(r.grossProfit)}</p>
        </div>
        <div className="rounded-xl border-2 border-primary bg-card p-3.5 shadow-card">
          <p className="text-xs text-muted-foreground">{t("صافي الربح (بعد المصروفات)")}</p>
          <p className="text-lg font-bold text-primary">{formatMoney(r.netProfit)}</p>
        </div>
      </div>
      {r.uncostedLines > 0 && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning">
          {t("{n} بند من غير تكلفة مسجلة — مش محسوب في الربح (بقيمة {v0} {currency}). سجّل سعر الشراء للصنف عشان الربح يبقى صح.", { n: r.uncostedLines, v0: formatMoney(r.uncostedSales), currency: settings.currency })}
        </p>
      )}
      <div className="mt-3">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("ملاحظة تُطبع مع التقرير (اختياري)")} aria-label={t("ملاحظة التقرير")} />
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" size="icon" aria-label={t("طباعة التقرير")} onClick={() =>
          void printDoc(reportDoc(), { text: text() })
        }>
          <Printer className="size-5" />
        </Button>
        <Button variant="outline" size="icon" aria-label={t("تصدير PDF")} onClick={pdf}>
          <FileDown className="size-5" />
        </Button>
        <Button variant="whatsapp" className="flex-1" onClick={() => openWhatsapp(text())}>
          <MessageCircle />  {t("إرسال واتساب")}
        </Button>
        <Button variant="info" className="flex-1" onClick={async () => (await shareText(text())) === "copied" && toast.success(t("تم نسخ التقرير"))}>
          <Share2 />  {t("مشاركة")}
        </Button>
      </div>
    </div>
  );
}


/** Items with stock on hand that have not sold for the chosen period. */
function DeadStockBlock({ invoices, products, currency }: { invoices: import("@/lib/types").Invoice[]; products: import("@/lib/types").Product[]; currency: string }) {
  const [days, setDays] = useState(30);
  const cutoff = Date.now() - days * 86_400_000;
  const lastSale = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.invoice_type !== "cash_sale" && inv.invoice_type !== "credit_sale") continue;
    const ts = new Date(inv.created_at).getTime();
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      if ((lastSale.get(it.product_id) ?? 0) < ts) lastSale.set(it.product_id, ts);
    }
  }
  const dead = products
    .filter((p) => Number(p.qty) > 0 && (lastSale.get(p.id) ?? 0) < cutoff)
    .sort((a, b) => (lastSale.get(a.id) ?? 0) - (lastSale.get(b.id) ?? 0))
    .slice(0, 20);
  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold"><PackageX className="size-4 text-warning" /> {t("أصناف راكدة")}</p>
        <span className="flex gap-1">
          {[30, 60, 90].map((d) => (
            <Button key={d} size="chip" variant={days === d ? "chipActive" : "chip"} onClick={() => setDays(d)}>{d} {t("يوم")}</Button>
          ))}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("لها رصيد ولم تُبع منذ أكثر من {n} يوم", { n: days })}</p>
      {dead.length > 0 ? (
        <ul className="mt-2 divide-y divide-border text-sm">
          {dead.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-1.5">
              <span className="truncate">{p.name}</span>
              <span className="text-xs text-muted-foreground">
                {lastSale.get(p.id) ? `${t("آخر بيع")} ${new Date(lastSale.get(p.id) as number).toLocaleDateString()}` : t("لم تُبع أبداً")} — {formatMoney(p.qty)} {p.unit} ({formatMoney(Number(p.qty) * Number(p.cost_price))} {currency})
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-success">{t("ممتاز — لا توجد أصناف راكدة في هذه الفترة")}</p>
      )}
    </div>
  );
}

/** Monthly targets, commission and, for admins, the manager dashboard (today, top rep, top item). */
function TargetsBlock({ team, targets, monthKey, salesOf, invoices, currency, monthStart }: {
  team: { me: { user_id: string; role: string } | null; members: Array<{ user_id: string; role: string; rep_code: string | null; display_name: string | null }> } | null;
  targets: Array<{ user_id: string; month: string; target: number; commission_pct: number; salary?: number }>;
  monthKey: string;
  salesOf: (uid: string) => number;
  invoices: import("@/lib/types").Invoice[];
  currency: string;
  monthStart: number;
}) {
  if (!team?.me) return null;
  const isAdmin = team.me.role === "owner" || team.me.role === "manager";
  const nameOf = (id: string) => team.members.find((m) => m.user_id === id)?.display_name || team.members.find((m) => m.user_id === id)?.rep_code || id.slice(0, 6);
  const myTarget = targets.find((tg) => tg.user_id === team.me!.user_id && tg.month === monthKey);
  const mySales = salesOf(team.me.user_id);
  const todaySales = invoices
    .filter((i) => (i.invoice_type === "cash_sale" || i.invoice_type === "credit_sale") && new Date(i.created_at).toDateString() === new Date().toDateString())
    .reduce((s, i) => s + Number(i.total), 0);
  let topRep: { name: string; sales: number } | null = null;
  for (const m of team.members) {
    const v = salesOf(m.user_id);
    if (v > 0 && (!topRep || v > topRep.sales)) topRep = { name: nameOf(m.user_id), sales: v };
  }
  const itemTotals = new Map<string, number>();
  for (const i of invoices) {
    if (new Date(i.created_at).getTime() < monthStart || (i.invoice_type !== "cash_sale" && i.invoice_type !== "credit_sale")) continue;
    for (const it of i.invoice_items ?? []) itemTotals.set(it.product_name, (itemTotals.get(it.product_name) ?? 0) + Number(it.total));
  }
  const topItem = [...itemTotals.entries()].sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="mt-3 space-y-2">
      {myTarget && Number(myTarget.target) > 0 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between text-sm">
            <span className="font-bold">{t("هدف الشهر")}</span>
            <span>{formatMoney(mySales)} / {formatMoney(Number(myTarget.target))} {currency}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (mySales / Number(myTarget.target)) * 100)}%` }} />
          </div>
          {Number(myTarget.commission_pct) > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">{t("عمولتك هذا الشهر ({pct}٪):")} <b className="text-success">{formatMoney((mySales * Number(myTarget.commission_pct)) / 100)} {currency}</b></p>
          )}
        </div>
      )}
      {isAdmin && team.members.length > 1 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <p className="mb-2 text-sm font-bold">{t("لوحة المدير")}</p>
          <p className="text-xs text-muted-foreground">{t("مبيعات اليوم (الشركة):")} <b className="text-foreground">{formatMoney(todaySales)} {currency}</b></p>
          {topRep && <p className="text-xs text-muted-foreground">{t("أفضل مندوب هذا الشهر:")} <b className="text-foreground">{topRep.name} ({formatMoney(topRep.sales)})</b></p>}
          {topItem && <p className="text-xs text-muted-foreground">{t("أفضل صنف هذا الشهر:")} <b className="text-foreground">{topItem[0]} ({formatMoney(topItem[1])})</b></p>}
          <div className="mt-2 space-y-1 border-t border-border pt-2">
            {team.members.filter((m) => m.role === "rep").map((m) => {
              const tg = targets.find((x) => x.user_id === m.user_id && x.month === monthKey);
              return (
                <p key={m.user_id} className="text-xs">
                  <b>{nameOf(m.user_id)}</b>: {formatMoney(salesOf(m.user_id))} {currency}
                  {tg && Number(tg.target) > 0 ? ` ${t("من هدف")} ${formatMoney(Number(tg.target))}` : ""}
                  {tg && Number(tg.commission_pct) > 0 ? ` — ${t("عمولة")} ${formatMoney((salesOf(m.user_id) * Number(tg.commission_pct)) / 100)}` : ""}
                  {tg && Number(tg.salary) > 0 ? ` — ${t("مرتب")} ${formatMoney(Number(tg.salary))} = ${t("مستحقات")} ${formatMoney(Number(tg.salary) + (salesOf(m.user_id) * Number(tg.commission_pct || 0)) / 100)}` : ""}
                </p>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
