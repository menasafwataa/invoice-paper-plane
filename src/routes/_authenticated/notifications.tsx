import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { BadgePercent, Bell, ChevronLeft, CreditCard, FileWarning, TrendingDown } from "lucide-react";
import { markNotificationsRead, notificationsQuery, teamQuery } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";

import { t } from "@/lib/i18n";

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
    Promise.all([qc.ensureQueryData(notificationsQuery()).catch(() => []), qc.ensureQueryData(teamQuery()).catch(() => null)]),
  component: NotificationsPage,
});

/** Alerts whose entity_id is the invoice they are about. */
const invoiceAlerts = ["large_invoice", "high_discount", "credit_limit", "below_cost"];

function kindIcon(kind: string) {
  if (kind === "high_discount") return <BadgePercent className="size-5 text-warning" />;
  if (kind === "credit_limit") return <CreditCard className="size-5 text-destructive" />;
  if (kind === "large_invoice") return <FileWarning className="size-5 text-info" />;
  if (kind === "below_cost") return <TrendingDown className="size-5 text-destructive" />;
  return <Bell className="size-5 text-primary" />;
}

function NotificationsPage() {
  const { data: notifications } = useSuspenseQuery(notificationsQuery());
  const notificationsMissing = useNotLoaded("notifications");
  const { data: team } = useSuspenseQuery(teamQuery());
  // Without the team list every role reads as "rep", which would refuse the screen to its owner.
  const teamMissing = useNotLoaded("team");
  const qc = useQueryClient();

  const me = team?.me ?? null;
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const unread = (id: string | undefined) => notifications.filter((n) => !n.read_by?.includes(id ?? "")).length;

  // Opening the screen marks everything as read by this manager.
  useEffect(() => {
    if (!me?.user_id || !isAdmin || notifications.length === 0) return;
    if (unread(me.user_id) === 0) return;
    markNotificationsRead(notifications, me.user_id)
      .then(() => qc.invalidateQueries({ queryKey: ["notifications"] }))
      .catch(() => { if (navigator.onLine) toast.error(t("تعذر تحديث حالة القراءة")); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.user_id, isAdmin, notifications.length]);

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
        {notifications.map((n) => {
          const isUnread = !n.read_by?.includes(me?.user_id ?? "");
          // Every alert we write is about one invoice, and the row carries its id: tapping it opens
          // that invoice. An alert with nothing to open must not look tappable.
          const invoiceId = invoiceAlerts.includes(n.kind) ? (n as { entity_id?: string | null }).entity_id : null;
          const body = (
            <>
              {kindIcon(n.kind)}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{n.message}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(n.created_at)}</p>
              </div>
              {isUnread && <span className="size-2.5 shrink-0 rounded-full bg-primary" aria-label={t("جديد")} />}
            </>
          );
          const cls = `flex items-center gap-3 rounded-xl border p-3.5 shadow-card ${isUnread ? "border-primary/40 bg-primary-soft" : "border-border bg-card"}`;
          if (!invoiceId) return <div key={n.id} className={cls}>{body}</div>;
          return (
            <Link key={n.id} to="/invoice/$id" params={{ id: invoiceId }} className={cls}>
              {body}
              <ChevronLeft className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          );
        })}
        {notifications.length === 0 && (notificationsMissing ? <NotLoadedState what={t("التنبيهات")} queryKey={["notifications"]} /> : <EmptyState>{t("لا توجد تنبيهات بعد")}</EmptyState>)}
      </div>
    </div>
  );
}
