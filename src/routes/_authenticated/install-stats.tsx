import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { installStatsQuery, teamQuery, type InstallRow } from "@/lib/data";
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

  // One row per phone per version, so a phone that updated shows under both. The total counts
  // phones (distinct devices), never rows, and «آخر فتح» shows each phone once, at its latest open.
  const latest = new Map<string, InstallRow>();
  for (const r of rows) {
    const cur = latest.get(r.device_id);
    if (!cur || r.last_seen_at > cur.last_seen_at) latest.set(r.device_id, r);
  }
  const devices = [...latest.values()].sort((a, b) => (a.last_seen_at < b.last_seen_at ? 1 : -1));
  const total = devices.length;
  const byPlatform = new Map<string, Set<string>>();
  const byVersion = new Map<string, Set<string>>();
  for (const r of rows) {
    const platKey = r.platform ?? "—";
    const platSet = byPlatform.get(platKey) ?? new Set<string>();
    platSet.add(r.device_id);
    byPlatform.set(platKey, platSet);
    const key = r.app_version || "—";
    const set = byVersion.get(key) ?? new Set<string>();
    set.add(r.device_id);
    byVersion.set(key, set);
  }

  return (
    <div>
      <PageHeader back title={t("الأجهزة")} subtitle={t("الأجهزة اللي فتحت البرنامج")} />
      <div className="space-y-2">
        <div className="rounded-xl border border-border bg-card p-4 shadow-card">
          <p className="text-xs text-muted-foreground">{t("الإجمالي")}</p>
          <p className="text-2xl font-bold tabular-nums">{total}</p>
        </div>
        {[...byPlatform.entries()].map(([name, set]) => (
          <div key={name} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <Smartphone className="size-5 text-primary" />
            <span className="flex-1 text-sm font-semibold">{name}</span>
            <span className="text-sm font-bold tabular-nums">{set.size}</span>
          </div>
        ))}
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
          <p className="mb-1 text-xs text-muted-foreground">{t("بالإصدار")}</p>
          {[...byVersion.entries()].map(([v, set]) => (
            <p key={v} className="flex justify-between text-sm"><span dir="ltr">{v || "—"}</span><span className="tabular-nums">{set.size}</span></p>
          ))}
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-card">
          <p className="mb-1 text-xs text-muted-foreground">{t("آخر فتح")}</p>
          {devices.slice(0, 10).map((r) => (
            <p key={r.id} className="flex justify-between text-xs"><span className="truncate">{r.device_id.slice(0, 8)}</span><span className="text-muted-foreground">{formatDateTime(r.last_seen_at)}</span></p>
          ))}
        </div>
        {total === 0 ? <EmptyState>{t("مفيش أجهزة بعد")}</EmptyState> : null}
      </div>
    </div>
  );
}
