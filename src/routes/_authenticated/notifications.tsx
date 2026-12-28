import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEffect, useMemo, useRef, useState } from "react";
import { LIST_PAGE, hasMore, nextWindow, windowOf } from "@/lib/list-window";
import { BadgePercent, Bell, ChevronLeft, CreditCard, FileWarning, TrendingDown } from "lucide-react";
import { markNotificationsRead, notificationsQuery, teamQuery } from "@/lib/data";
import type { AppNotification, Invoice } from "@/lib/types";
import { formatDateTime } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";

import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";
import { localNotifications } from "@/lib/local-notifications";
import { useProductsWithPending } from "@/lib/pending";
import { useReadAll } from "@/lib/read-all";
import { settingsQuery } from "@/lib/data";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/notifications")({
  head: () => ({
    meta: [
      { title: "التنبيهات — المندوب" },
      { name: "description", content: "تنبيهات المدير: الفواتير الكبيرة والخصومات المرتفعة وتجاوز حد الائتمان." },
      { property: "og:title", content: "التنبيهات — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([qc.ensureQueryData(notificationsQuery()).catch(() => []), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: NotificationsPage,
});

/** Alerts whose entity_id is the invoice they are about. */
const invoiceAlerts = ["large_invoice", "high_discount", "credit_limit", "below_cost"];

function kindIcon(kind: string) {
  if (kind === "high_discount") return <BadgePercent className="size-5 text-warning-deep" />;
  if (kind === "credit_limit") return <CreditCard className="size-5 text-destructive-deep" />;
  if (kind === "large_invoice") return <FileWarning className="size-5 text-info" />;
  if (kind === "below_cost") return <TrendingDown className="size-5 text-destructive-deep" />;
  return <Bell className="size-5 text-primary" />;
}

function NotificationsPage() {
  const { data: serverNotifications } = useSuspenseQuery(notificationsQuery());
  /**
   * **في الوضع المحلي التنبيهات بتتحسب على الجهاز** (٢٥ ديسمبر ٢٠٢٦): نفس المصادر اللي شاشة
   * المخزون والفواتير بتقرا منها، ونفس حد الفاتورة الكبيرة من الإعدادات.
   */
  const localMode = isLocalOnly();
  const productsForAlerts = useProductsWithPending();
  /**
   * **القايمة الكاملة بتتحمّل في الوضع المحلي بس** (٢٨ ديسمبر ٢٠٢٦): التنبيهات المحلية هي الوحيدة
   * اللي بتقرا الفواتير (`localNotifications`)، والقايمة دي كانت بتتحمّل في الرام على كل جهاز حتى
   * لما التنبيهات جاية من السيرفر — ~٦ كيلو للفاتورة على ١٠٬٨٣٠ فاتورة. بره الوضع المحلي مفيش قراءة
   * أصلًا، فمفيش رقم بيتغيّر.
   */
  const invoicesForAlerts = useReadAll<Invoice>("invoices", { enabled: localMode });
  const { data: alertSettings } = useQuery(settingsQuery());
  const localRows = useMemo(
    () =>
      localMode
        ? localNotifications({
            products: productsForAlerts,
            invoices: invoicesForAlerts,
            over: (alertSettings as { notify_invoice_over?: number | null } | undefined)?.notify_invoice_over ?? null,
          })
        : [],
    [localMode, productsForAlerts, invoicesForAlerts, alertSettings],
  );
  const notifications = localMode ? localRows : serverNotifications;
  const notificationsMissing = useNotLoaded("notifications");
  const { data: team } = useSuspenseQuery(teamQuery());
  // Without the team list every role reads as "rep", which would refuse the screen to its owner.
  const teamMissing = useNotLoaded("team");
  const qc = useQueryClient();

  const me = team?.me ?? null;
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const unread = (id: string | undefined) => notifications.filter((n) => !n.read_by?.includes(id ?? "")).length;

  /**
   * One alert is read when he opens that alert, not the whole list when the screen opens: otherwise
   * every row goes quiet the moment he looks and he can never tell what is new.
   */
  // **٥٠ تنبيه في أول رسم والباقي مع السحب** (٢١ ديسمبر ٢٠٢٦): نفس نمط الأصناف والعملاء.
  const [shown, setShown] = useState(LIST_PAGE);
  const moreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => nextWindow(n, notifications.length));
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, notifications.length]);

  const markOne = (n: AppNotification) => {
    const uid = me?.user_id;
    if (!uid || n.read_by?.includes(uid)) return;
    markNotificationsRead([n], uid)
      .then(() => qc.invalidateQueries({ queryKey: ["notifications"] }))
      .catch(() => { if (navigator.onLine) toast.error(t("تعذر تحديث حالة القراءة — جرّب تاني")); });
  };

  if (teamMissing) {
    return (
      <div>
        <PageHeader back title={t("التنبيهات")} />
        <NotLoadedState what={t("التنبيهات")} queryKey={["team"]} />
      </div>
    );
  }
  if (!isAdmin) {
    return (
      <div>
        <PageHeader back title={t("التنبيهات")} />
        <EmptyState>{t("التنبيهات متاحة للمالك والمدير فقط")}</EmptyState>
      </div>
    );
  }



  return (
    <div>
      <PageHeader back title={t("التنبيهات")} />
      <div className="space-y-2">
        {windowOf(notifications, shown).map((n) => {
          const isUnread = !n.read_by?.includes(me?.user_id ?? "");
          // Every alert we write is about one invoice, and the row carries its id: tapping it opens
          // that invoice. An alert with nothing to open must not look tappable.
          const invoiceId = invoiceAlerts.includes(n.kind) ? (n as { entity_id?: string | null }).entity_id : null;
          const body = (
            <>
              {kindIcon(n.kind)}
              <div className="min-w-0 flex-1">
                <p className={isUnread ? "text-sm font-bold text-foreground" : "text-sm font-normal text-foreground"}>{n.message}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(n.created_at)}</p>
              </div>
              {isUnread && <span className="size-2.5 shrink-0 rounded-full bg-warning" aria-label={t("جديد")} />}
            </>
          );
          // Two clearly different colours: a new alert sits on a warm tinted card, an opened one on
          // plain white. Nothing subtle about it - he has to see at a glance what he has not read.
          const cls = `flex items-center gap-3 rounded-xl border p-3.5 shadow-card ${isUnread ? "border-warning/60 bg-warning-soft" : "border-border bg-card"}`;
          if (!invoiceId) {
            return (
              <button key={n.id} type="button" onClick={() => markOne(n)} className={`${cls} w-full text-start`}>
                {body}
              </button>
            );
          }
          return (
            <Link key={n.id} to="/invoice/$id" params={{ id: invoiceId }} className={cls} onClick={() => markOne(n)}>
              {body}
              <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" aria-hidden="true" />
            </Link>
          );
        })}
        {hasMore(notifications.length, shown) && (
          <div ref={moreRef} className="py-2 text-center text-xs text-muted-foreground" data-testid="notifications-more">
            {t("معروض {a} من {b} — اسحب لتحميل الباقي", { a: String(Math.min(shown, notifications.length)), b: String(notifications.length) })}
          </div>
        )}
        {/* **حالة واحدة، مهما كان السبب** (٢٣ ديسمبر ٢٠٢٦): «مش عارف أجيب» مش حالة مستخدم في شاشة
            تنبيهات — كانت بتطلع شاشة بيضا تمامًا. القايمة فاضية = مفيش تنبيهات. */}
        {notifications.length === 0 && (
          <EmptyState>
            {/**
             * **«مفيش تنبيهات» مش صح في الوضع المحلي** (٢٥ ديسمبر ٢٠٢٦): التنبيهات بتتولد على السيرفر
             * (`alertBelowCost` وغيرها)، والوضع المحلي مالهاش سيرفر — فالقايمة فاضية **دايمًا**،
             * والشاشة كانت بتقول للمالك «مفيش تنبيهات» وهو شايف صنف تحت الحد وفاتورة كبيرة. التحذير
             * ده بيمنع الشاشة من إنها تطمّن على حاجة مش بتتحسب.
             */}
            {t("مفيش تنبيهات دلوقتي")}
            <span className="mt-1 block text-xs">
              {localMode
                ? t("بتتحسب على الجهاز: صنف تحت حد الطلب · مخزون سالب · فاتورة فوق الحد.")
                : t("أول ما يحصل حاجة تهمك هتلاقيها هنا.")}
            </span>
          </EmptyState>
        )}
      </div>
    </div>
  );
}
