import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useLastSyncedAt, useOnlineNow } from "@/lib/offline-status";

/**
 * One line on every screen: when the server last answered on this phone. Shown only when that is
 * worth knowing: never, or more than an hour ago, or while offline.
 */
export function SyncChip() {
  const last = useLastSyncedAt();
  const online = useOnlineNow();
  const old = last > 0 && Date.now() - last > 60 * 60 * 1000;
  if (last > 0 && online && !old) return null;
  return (
    <p className="mb-1 text-center text-[11px] text-muted-foreground">
      {last === 0
        ? t("لسه مفيش تحديث من السيرفر على الموبايل ده")
        : t("آخر تحديث من السيرفر: {d}", { d: formatDateTime(new Date(last).toISOString()) })}
    </p>
  );
}
