import { createFileRoute, Link } from "@tanstack/react-router";
import { shopName } from "@/lib/share";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, ChevronLeft, Lock, MessageCircle, MessageCircleOff, Sparkles } from "lucide-react";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { toast } from "sonner";
import { invoicesQuery, partiesQuery, paymentsQuery, settingsQuery } from "@/lib/data";
import { agingBuckets, displayedBalance, type Aging } from "@/lib/accounting";
import { pendingOpeningsNow } from "@/lib/pending-opening";
import { Money } from "@/components/app/Money";
import { currencyOf, moneyWithCurrency, round2 } from "@/lib/format";
import { openWhatsapp } from "@/lib/share";
import { cairoDay } from "@/lib/cairo-time";
import type { Invoice, Party, Payment } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { Button } from "@/components/ui/button";
import { featureUnlocked } from "@/lib/license";
import { applyQueuedInvoiceWrites, applyQueuedPaymentWrites, usePartyBalanceMapDeviceFirst, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { markReminded, readPrefs, savePrefs, todayReminders, type ReminderRow } from "@/lib/reminders";
import { consumeReminderOpen, pushReminderCount, requestNotificationPermission, syncDailyReminder } from "@/lib/reminder-notify";
import { t } from "@/lib/i18n";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/reminders")({
  head: () => ({
    meta: [
      { title: "تذكيرات النهاردة — المندوب" },
      { name: "description", content: "عملاء عليهم آجل مستحق، وكل واحد برسالة واتساب جاهزة." },
      { property: "og:title", content: "تذكيرات النهاردة — المندوب" },
      { property: "og:type", content: "website" },
    ],
  }),
  component: RemindersPage,
});

/** الرسالة اللي بتفتح في واتساب: الاسم والمبلغ وأيام التأخير. نفس نص التحصيلات. */
function reminderText(row: ReminderRow, store: string, owed: string): string {
  // **سطر الأيام بيتشال لما العمر مش معروف** (رصيد افتتاحي مالوش تاريخ): «٩١ يوم» كان رقم مخترع
  // بيتبعت للعميل في رسالة (١٨ ديسمبر ٢٠٢٦).
  const days = row.daysLate === null ? "" : `\n${t("مضى على أقدم مستحق {days} يوم.", { days: String(row.daysLate) })}`;
  return t(
    "عميلنا الكريم {name}، تحية طيبة وبعد.\nنود تذكيركم بالرصيد المستحق لدى {store} حتى اليوم: {owed}.{days}\nنرجو التفضل بالسداد في أقرب وقت، وشكراً لتعاونكم الدائم.",
    { name: row.name, store, owed: owed, days },
  );
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * التذكيرات: صلاحية «التحصيلات».
 */
function RemindersPage() {
  const denied = useDenied("collections", "التذكيرات");
  if (denied) return denied;
  return <RemindersPageBody />;
}

function RemindersPageBody() {
  return <RemindersLoaded />;
}

function RemindersLoaded() {
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const invoicesRead = useQuery(invoicesQuery());
  const paymentsRead = useQuery(paymentsQuery());
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const invoices = useMemo(
    () => applyQueuedInvoiceWrites(invoicesRead.data ?? [], queue, writes),
    [queue, writes, invoicesRead.data],
  );
  // **السند اللي على الجهاز ما يتحسبش مرتين**: `rememberLocalPayment` بيكتبه في نسخة الجهاز
  // وبيحطه في الطابور كمان، فدمج القايمتين بـ`[...pending, ...server]` كان بيعدّه مرتين — عميل
  // عليه ٥٠٠٠ وسند قبض ١٠٠٠ أوفلاين كان رصيده ٣٠٠٠ بدل ٤٠٠٠ (مني، ١٨ ديسمبر ٢٠٢٦).
  // `applyQueuedPaymentWrites` بتصفّي بالـid وبتطبّق تعديلات ومسوح الطابور.
  const payments = useMemo(
    () => applyQueuedPaymentWrites(paymentsRead.data ?? [], writes),
    [writes, paymentsRead.data],
  );
  // القايمة والأرقام من الجهاز — الإشعار نفسه محلي، والعميل بيتكلم من غير نت.
  // **قايمة مش على الجهاز ≠ صفر دين**: `agingBuckets` بتاخد `?? []`، فأي فاتورة أو سند مش
  // متحمّل كان بيتحسب صفر — عميل عليه ٥٠٠٠ كان بيطلع «مفيش حد يستاهل تذكير» والإشعار اليومي
  // بيتظبط على صفر (١٨ ديسمبر ٢٠٢٦).
  // كل نداء لوحده: `a || b || c` بيقصّر، فلو الأول true التاني والتالت ما بيتنادوش — هوك تحت شرط،
  // وترتيب الهوكس بيتغيّر من رسمة للتانية (١٩ ديسمبر ٢٠٢٦).
  const customersMissing = useNotLoaded("customers");
  const invoicesMissing = useNotLoaded("invoices");
  const paymentsMissing = useNotLoaded("payments");
  const listsMissing = customersMissing || invoicesMissing || paymentsMissing;
  /**
   * **المبلغ في الرسالة = رصيد العميل بالحرف** (٢٨ ديسمبر ٢٠٢٦).
   *
   * `agingBuckets().owed` بيحسب المستحق من المستندات لوحدها (سند القبض بيتحسب بإشارة تانية، والمستند
   * المكرر بيتحسب مرتين)، فالتذكير كان بيطلب من العميل مبلغ غير اللي في كشفه — رسالة بتخرج بره
   * البرنامج. التحصيلات اتصلحت في vc268 بإنها تاخد الرصيد، والتذكير فضل على القديم.
   * الرصيد هنا من نفس دالة الشاشات (`displayedBalance` على خريطة الجهاز)؛ و`agingBuckets` فضلت
   * بتحدد **أيام التأخير** بس، لأن الرصيد مالوش عمر.
   */
  const balView = usePartyBalanceMapDeviceFirst();
  const pendingOpenings = useMemo(() => pendingOpeningsNow(), []);
  const rows = useMemo(() => {
    const invByParty = new Map<string, Invoice[]>();
    for (const inv of invoices) {
      if (!inv.party_id) continue;
      const list = invByParty.get(inv.party_id);
      if (list) list.push(inv);
      else invByParty.set(inv.party_id, [inv]);
    }
    const payByParty = new Map<string, Payment[]>();
    for (const pay of payments) {
      if (!pay.party_id) continue;
      const list = payByParty.get(pay.party_id);
      if (list) list.push(pay);
      else payByParty.set(pay.party_id, [pay]);
    }
    const out: Array<Omit<ReminderRow, "lastReminded">> = [];
    for (const p of customers as Party[]) {
      // **العميل الموقوف ما بيتبعتلوش مطالبة بفلوس**: كان بيتزار وبيتبعتله تذكير زي أي حد (١٨ ديسمبر ٢٠٢٦).
      if ((p as { active?: boolean | null }).active === false) continue;
      const aging: Aging = agingBuckets(p.id, p.opening_balance, invByParty.get(p.id) ?? [], payByParty.get(p.id) ?? [], "customer");
      // الرصيد هو المبلغ المطلوب. الخريطة لسه ما اتحسبتش ⇒ المستحق من المستندات (زي الأول) بدل صفر.
      const balance = balView
        ? round2(displayedBalance(balView, "customer", p.id, p.opening_balance, pendingOpenings.get(p.id)))
        : aging.owed;
      const owed = round2(Math.max(balance, 0));
      if (owed <= 0.004) continue;
      out.push({ id: p.id, name: p.name, phone: p.phone ?? null, owed, daysLate: aging.oldestDays });
    }
    return out;
  }, [customers, invoices, payments, balView, pendingOpenings]);
  const list = useMemo(() => todayReminders(rows), [rows]);
  const [prefs, setPrefs] = useState(readPrefs);
  // **٥٠ صف في أول رسم والباقي مع السحب** (٢١ ديسمبر ٢٠٢٦): القايمة كانت بترسم كل العملاء مرة واحدة.
  const [shown, setShown] = useState(LIST_PAGE);
  const moreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => nextWindow(n, list.length));
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, list.length]);
  const unlocked = featureUnlocked("advancedReports");

  // المنبّه اليومي بيتظبط بالعدد الحالي كل ما الشاشة تفتح — عشان الإشعار ما يقولش رقم قديم،
  // وما ينفعش يطلع إشعار فاضي (العدد صفر = مفيش إشعار).
  useEffect(() => {
    // العدد مش معروف والقوايم مش على الجهاز: ما نظبطش إشعار على رقم ناقص.
    if (!unlocked || listsMissing) return;
    void syncDailyReminder(list.length, prefs.hour).then((state) => {
      if (state === "denied") setPrefs(readPrefs());
    });
  }, [list.length, prefs.hour, unlocked, listsMissing]);

  // البرنامج اتفتح من الإشعار؟
  useEffect(() => {
    void consumeReminderOpen();
  }, []);

  const remind = (row: ReminderRow) => {
    if (!row.phone) return;
    // **المبلغ نفسه مش رمز العملة**: كان بيتبعت `currencyOf(settings)` في خانة المبلغ، فكل تذكير
    // كان بيطلع «الرصيد المستحق: ج.م.» من غير رقم (١٨ ديسمبر ٢٠٢٦).
    openWhatsapp(
      reminderText(row, shopName(settings), moneyWithCurrency(row.owed, settings)),
      row.phone,
      settings.whatsapp_country_code,
    );
    // التسجيل بعد الفتح: لو واتساب ما فتحش، العميل ما يتحسبش إنه اتكلمنا معاه.
    markReminded(row.id);
    toast.success(t("اتسجل تذكير {name} النهاردة", { name: row.name }));
  };

  if (!unlocked) {
    return (
      <div>
        <PageHeader back title={t("تذكيرات النهاردة")} />
        <div className="rounded-xl border border-dashed border-border bg-card p-4 text-center">
          <Lock className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-bold">{t("تذكيرات النهاردة في المدفوع")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("إشعار يومي بعملاء عليهم آجل، وكل واحد برسالة واتساب جاهزة. التذكير اليدوي من شاشة التحصيلات مجاني.")}
          </p>
          {/* **نفس شكل باقي الشاشات المدفوعة** (٢٣ ديسمبر ٢٠٢٦): كان لينك صغير من غير سعر ولا
              زرار، وباقي البرنامج بيعرض «50 ج.م في الشهر» وزرار «فعّل النسخة المدفوعة». */}
          <p className="mt-2 text-xs font-semibold text-primary">{t("اتفتح بالتفعيل — 50 ج.م في الشهر")}</p>
          <Button asChild className="mt-3">
            <Link to="/settings" search={{ sec: "general" }}>
              <Sparkles className="size-4" /> {t("فعّل النسخة المدفوعة")}
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        back
        title={t("تذكيرات النهاردة")}
        subtitle={t("{n} عميل — {day}", { n: String(list.length), day: cairoDay(new Date()) })}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const next = savePrefs({ hour: (prefs.hour + 1) % 24 });
              setPrefs(next);
              // أول مرة: إذن الإشعارات. لو رفض، القايمة بتفتح لوحدها بدل الإشعار.
              const allowed = await requestNotificationPermission();
              const state = await syncDailyReminder(list.length, next.hour);
              toast.success(
                allowed || state === "scheduled"
                  ? t("الإشعار هيوصل الساعة {h}:00", { h: String(next.hour).padStart(2, "0") })
                  : t("من غير إذن الإشعارات، القايمة دي هتفتح لوحدها أول ما البرنامج يفتح"),
              );
            }}
          >
            <Bell className="size-4" /> {String(prefs.hour).padStart(2, "0")}:00
          </Button>
        }
      />
      {list.length === 0 && listsMissing ? (
        <NotLoadedState what={t("تذكيرات النهاردة")} queryKey={["invoices"]} />
      ) : list.length === 0 ? (
        <EmptyState>
          <p className="font-bold">{t("مفيش حد يستاهل تذكير النهاردة")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("اللي اتكلمت معاه النهاردة أو امبارح ما بيظهرش تاني — عشان ما يبقاش إزعاج.")}</p>
        </EmptyState>
      ) : (
        <div className="space-y-2">
          {windowOf(list, shown).map((row) => (
            <div key={row.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2.5 shadow-card">
              <Link to="/statement/$kind/$id" params={{ kind: "customer", id: row.id }} className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{row.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {row.daysLate === null ? t("رصيد افتتاحي — العمر مش معروف") : t("متأخر {d} يوم", { d: String(row.daysLate) })}
                  {row.lastReminded ? ` · ${t("آخر تذكير {d}", { d: row.lastReminded })}` : ` · ${t("عمره ما اتذكّر")}`}
                </p>
              </Link>
              <span className="shrink-0 text-base font-bold tabular-nums">
                <Money value={row.owed} settings={settings} />
              </span>
              {row.phone ? (
                <Button variant="whatsapp" size="icon" aria-label={t("تذكير واتساب")} onClick={() => remind(row)}>
                  <MessageCircle className="size-5" />
                </Button>
              ) : (
                <Button variant="outline" size="icon" disabled aria-label={t("مفيش رقم مسجل")} title={t("مفيش رقم مسجل للعميل")}>
                  <MessageCircleOff className="size-5" />
                </Button>
              )}
            </div>
          ))}
          {hasMore(list.length, shown) && (
            <div ref={moreRef} className="py-2 text-center text-xs text-muted-foreground" data-testid="reminders-more">
              {t("معروض {a} من {b} — اسحب لتحميل الباقي", { a: String(Math.min(shown, list.length)), b: String(list.length) })}
            </div>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted-foreground">
        {t("الإشعار بيوصل مرة واحدة في اليوم. واتساب ما بيسمحش لتطبيق يبعت بداله — بتدوس على العميل فتفتح الرسالة جاهزة، وتبعتها انت.")}
      </p>
      <Link to="/collections" className="mt-2 flex items-center justify-center gap-1 text-xs font-semibold text-primary">
        {t("كل التحصيلات")} <ChevronLeft className="size-3.5 ltr:rotate-180" />
      </Link>
    </div>
  );
}
