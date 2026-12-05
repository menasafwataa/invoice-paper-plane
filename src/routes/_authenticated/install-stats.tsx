import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { installStatsQuery, teamQuery } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";

import { t } from "@/lib/i18n";

/**
 * How many phones carry the app. Owner only: the row is invisible to every other account (the
 * database refuses to read it unless the company is flagged), and nothing points at this screen for
 * anyone else.
 */
export const Route = createFileRoute("/_authenticated/install-stats")({
  head: () => ({
    meta: [{ title: "الأجهزة — المندوب" }],
  }),
  loader: ({ context: { queryClient: qc } }) => Promise.all([qc.ensureQueryData(installStatsQuery()), qc.ensureQueryData(teamQuery())]),
  component: InstallStats,
});

function InstallStats() {
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: rows } = useSuspenseQuery(installStatsQuery());
  const allowed = !!(team?.company as { show_install_stats?: boolean } | null)?.show_install_stats;
  if (!allowed) return <EmptyState>{t("الصفحة غير متاحة")}</EmptyState>;

  const total = rows.length;
  const byPlatform = new Map<string, number>();
  const byVersion = new Map<string, number>();
  for (const r of rows) {
    byPlatform.set(r.platform ?? "—", (byPlatform.get(r.platform ?? "—") ?? 0) + 1);
    byVersion.set(r.app_version || "—", (byVersion.get(r.app_version || "—") ?? 0) + 1);
  }

  return (
    <div>
      <PageHeader back title={t("الأجهزة")} subtitle={t("الأجهزة اللي فتحت البرنامج")} />
      <div className="space-y-2">
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <p className="text-xs text-muted-foreground">{t("الإجمالي")}</p>
          <p className="text-2xl font-bold tabular-nums">{total}</p>
        </div>
        {[...byPlatform.entries()].map(([name, count]) => (
          <div key={name} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Smartphone className="size-5 text-primary" />
            <span className="flex-1 text-sm font-semibold">{name}</span>
            <span className="text-sm font-bold tabular-nums">{count}</span>
          </div>
        ))}
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
          <p className="mb-1 text-xs text-muted-foreground">{t("بالإصدار")}</p>
          {[...byVersion.entries()].map(([v, count]) => (
            <p key={v} className="flex justify-between text-sm"><span>{v || "—"}</span><span className="tabular-nums">{count}</span></p>
          ))}
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
          <p className="mb-1 text-xs text-muted-foreground">{t("آخر فتح")}</p>
          {rows.slice(0, 10).map((r) => (
            <p key={r.id} className="flex justify-between text-xs"><span className="truncate">{r.device_id.slice(0, 8)}</span><span className="text-muted-foreground">{formatDateTime(r.last_seen_at)}</span></p>
          ))}
        </div>
        {total === 0 ? <EmptyState>{t("مفيش أجهزة بعد")}</EmptyState> : null}
      </div>
    </div>
  );
}
