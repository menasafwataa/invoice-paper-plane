import { NotLoadedState } from "@/components/app/NotLoadedState";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgePercent, Bell, ChevronLeft, CreditCard, FileWarning, TrendingDown } from "lucide-react";
import { markNotificationsRead, notificationsQuery, teamQuery } from "@/lib/data";
import type { AppNotification } from "@/lib/types";
import { formatDateTime } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";

import { t } from "@/lib/i18n";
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

  /**
   * One alert is read when he opens that alert, not the whole list when the screen opens: otherwise
   * every row goes quiet the moment he looks and he can never tell what is new.
   */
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
        {notifications.map((n) => {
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
        {notifications.length === 0 && (notificationsMissing ? <NotLoadedState what={t("التنبيهات")} queryKey={["notifications"]} /> : <EmptyState>{t("لا توجد تنبيهات بعد")}</EmptyState>)}
      </div>
    </div>
  );
}
