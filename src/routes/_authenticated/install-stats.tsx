import { Navigate, createFileRoute } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { installStatsQuery, teamQuery } from "@/lib/data";
import { canSeeInstallStats, deviceStats, installStats, installStatsView } from "@/lib/install-stats";
import { readDeviceOpen, shortDeviceId } from "@/lib/device-open";
import { formatDateLong } from "@/lib/format";
import { Card, EmptyState, PageHeader } from "@/components/app/PageHeader";
import { t } from "@/lib/i18n";
import { useNotLoaded, useOnlineNow } from "@/lib/offline-status";

/**
 * How many phones have the app, and how many opened it this week.
 *
 * This screen belongs to the owner (and a manager he trusts). It is not linked from anywhere else,
 * it names no phone and no shop, and nothing in the app tells anyone that a count is being kept.
 * The rows behind it are one per phone per version, so a phone that updated is still one phone.
 */
export const Route = createFileRoute("/_authenticated/install-stats")({
  head: () => ({
    meta: [
      { title: "الأجهزة — المندوب" },
      { name: "description", content: "عدد الأجهزة اللي فتحت البرنامج، والنشطة آخر 7 أيام." },
      { property: "og:title", content: "الأجهزة — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: InstallStatsPage,
});

function InstallStatsPage() {
  const { data: team } = useSuspenseQuery(teamQuery());
  // الشاشة دي بترجع [] أوفلاين بالتصميم: قايمة فاضية معناها «مش معروف»، مش «صفر أجهزة».
  const missingNow = useNotLoaded("install_stats");
  const role = team?.me?.role;
  // صاحب الحساب بس — المدير ما يشوفش الرقم (P38).
  const allowed = canSeeInstallStats(role);
  // The database refuses the read to anyone else, so this only saves a pointless round trip.
  const { data: rows, isPending, isError } = useQuery({
    ...installStatsQuery(),
    enabled: allowed,
  });
  const stats = rows ? installStats(rows) : null;
  /**
   * **سطر لكل جهاز** (٢٤ ديسمبر ٢٠٢٦): معرّف الجهاز، الإصدار، أول فتح، آخر فتح، عدد الفتحات.
   * الصفوف جاية من `install_pings` بعد ميجريشن العمودين؛ وصف قديم مالوش `opens` بيتحسب فتحة واحدة.
   */
  const devices = rows ? deviceStats(rows) : [];
  const online = useOnlineNow();
  // Offline the read never settles: the screen showed its skeleton for ever, with no word about why.
  const view = installStatsView({ allowed, online, isPending, isError, hasStats: !!stats });
  // سجل الجهاز اللي في إيده: بيتقرا من المخزن المحلي، فبيبان من غير نت.
  const deviceOpen = readDeviceOpen();

  return (
    <div>
      <PageHeader back title={t("الأجهزة")} />
      {/* **الجهاز ده** (٢٤ ديسمبر ٢٠٢٦): معرّف الجهاز والنسخة وأول/آخر فتح وعدد الفتحات — من سجل
          الجهاز، فبيبان أوفلاين برضه. مفيش اسم ولا تليفون ولا أي حاجة عن الشغل. */}
      {deviceOpen && (
        <Card className="mb-3">
          <p className="lbl mb-1">{t("الجهاز ده")}</p>
          <div className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("معرّف الجهاز")}</span>
              <span className="font-semibold tabular-nums" dir="ltr">{shortDeviceId(deviceOpen.deviceId)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("نسخة البرنامج")}</span>
              <span className="font-semibold" dir="ltr">{deviceOpen.version || "—"}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("أول فتح")}</span>
              <span className="font-semibold tabular-nums">{formatDateLong(deviceOpen.firstOpenAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("آخر فتح")}</span>
              <span className="font-semibold tabular-nums">{formatDateLong(deviceOpen.lastOpenAt)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{t("عدد الفتحات")}</span>
              <span className="font-semibold tabular-nums" dir="ltr">{deviceOpen.opens}</span>
            </div>
          </div>
        </Card>
      )}
      {missingNow && (
        <p className="mb-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold text-warning-deep">
          {t("الأرقام دي مش نازلة على الجهاز — مش معناها إن مفيش أجهزة. افتح الشاشة والنت شغال.")}
        </p>
      )}

      {view === "not-owner" ? (
        // **مش شاشة فاضية**: اللي مش صاحب الحساب بيترجع لمركز الإعدادات بدل ما يقف قدام كارتين
        // فاضيين (٢٣ ديسمبر ٢٠٢٦). الشاشة دي مش للعملاء أصلًا.
        <Navigate to="/settings" search={{ sec: "general" }} replace />
      ) : view === "offline" ? (
        <EmptyState>{t("عدد الأجهزة بيتقرا من السيرفر ومش بيتخزن على الموبايل — افتح الشاشة وانت متصل.")}</EmptyState>
      ) : view === "loading" ? (
        <div className="space-y-2" aria-busy="true">
          {/* كارتين فاضيين من غير كلمة = شاشة ميتة. الكلمة بتقول إن فيه قراية شغالة. */}
          <p className="text-center text-xs text-muted-foreground">{t("بنجيب الأرقام من السيرفر…")}</p>
          <div className="h-24 animate-pulse rounded-xl border border-border bg-card" />
          <div className="h-40 animate-pulse rounded-xl border border-border bg-card" />
        </div>
      ) : view === "error" ? (
        // A refused or failed read is not a zero: saying «0» would be a number he cannot trust.
        <EmptyState>{t("مش قادر أقرأ الأرقام دلوقتي — افتح الشاشة تاني وانت متصل")}</EmptyState>
      ) : view === "empty" ? (
        <EmptyState>
          {t("لسه مفيش أجهزة مسجّلة — الرقم بيظهر أول ما جهاز يفتح البرنامج وهو متصل")}
        </EmptyState>
      ) : !stats ? null : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Card className="text-center">
              <p className="text-xs text-muted-foreground">{t("أجهزة فتحت البرنامج")}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums" dir="ltr">
                {stats.devices}
              </p>
            </Card>
            <Card className="text-center">
              <p className="text-xs text-muted-foreground">{t("نشطة آخر 7 أيام")}</p>
              <p className="mt-1 text-3xl font-bold tabular-nums" dir="ltr">
                {stats.active7}
              </p>
            </Card>
          </div>
          {stats.lastOpen && (
            <p className="mb-3 text-center text-xs text-muted-foreground">
              {t("آخر فتح:")} {formatDateLong(stats.lastOpen)}
            </p>
          )}

          {devices.length > 0 && (
            <>
              <p className="lbl mb-1">{t("الأجهزة")}</p>
              <div className="mb-3 overflow-hidden rounded-xl border border-border bg-card">
                <table className="w-full text-xs">
                  <thead className="bg-secondary">
                    <tr>
                      <th className="px-2 py-2 text-start font-bold">{t("الجهاز")}</th>
                      <th className="px-2 py-2 text-center font-bold">{t("الإصدار")}</th>
                      <th className="px-2 py-2 text-center font-bold">{t("أول فتح")}</th>
                      <th className="px-2 py-2 text-center font-bold">{t("آخر فتح")}</th>
                      <th className="px-2 py-2 text-center font-bold">{t("فتحات")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((d) => (
                      <tr key={d.deviceId} className="border-t border-border">
                        <td className="px-2 py-2 font-semibold tabular-nums" dir="ltr" title={d.deviceId}>
                          {d.short}
                        </td>
                        <td className="px-2 py-2 text-center" dir="ltr" title={d.version}>
                          {d.version.length > 10 ? d.version.slice(0, 7) : d.version}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-muted-foreground">
                          {d.firstOpen ? formatDateLong(d.firstOpen) : "—"}
                        </td>
                        <td className="px-2 py-2 text-center tabular-nums text-muted-foreground">
                          {d.lastOpen ? formatDateLong(d.lastOpen) : "—"}
                        </td>
                        <td className="px-2 py-2 text-center font-semibold tabular-nums" dir="ltr">
                          {d.opens}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <p className="lbl mb-1">{t("الإصدارات")}</p>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-xs">
                <tr>
                  <th className="px-3 py-2 text-start font-bold">{t("الإصدار")}</th>
                  <th className="px-3 py-2 text-center font-bold">{t("أجهزة")}</th>
                  <th className="px-3 py-2 text-center font-bold">{t("آخر فتح")}</th>
                </tr>
              </thead>
              <tbody>
                {stats.versions.map((v) => (
                  <tr key={v.version} className="border-t border-border">
                    <td className="px-3 py-2 font-semibold" dir="ltr" title={v.version}>
                      {v.short}
                    </td>
                    <td className="px-3 py-2 text-center tabular-nums" dir="ltr">
                      {v.devices}
                    </td>
                    <td className="px-3 py-2 text-center text-xs text-muted-foreground">
                      {v.lastSeen ? formatDateLong(v.lastSeen) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-center text-[11px] leading-relaxed text-muted-foreground">
            {t("الرقم ده من البرنامج نفسه: كل جهاز بيسجّل معرّف عشوائي وإصدار البرنامج وآخر مرة فتح. مفيش أسماء عملاء ولا بيانات شغل.")}
          </p>
        </>
      )}
    </div>
  );
}
