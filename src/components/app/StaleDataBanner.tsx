import { useEffect, useReducer } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { servedCopiesSnapshot, subscribeServedCopies } from "@/lib/offline-cache";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";

/**
 * Says out loud when a figure or list on the screen came from the copy saved on the device.
 *
 * A refresh that fails is invisible otherwise: the screen keeps showing the old numbers with the
 * same confidence as live ones, and the only way to find out is to restart the app. The banner
 * names the oldest copy on screen, offers a refresh, and retries on its own while it is up.
 * With no connection the offline banner already says it, so this one waits for the online case.
 *
 * The retry asks for the lists that are actually showing an old copy, one at a time, and leaves
 * alone any list that is already downloading. It used to invalidate every query in the app every
 * twenty seconds, which restarted ten multi-page downloads on a phone that could not finish one.
 */
export function StaleDataBanner() {
  const qc = useQueryClient();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeServedCopies(bump), []);

  const copies = servedCopiesSnapshot();
  const showing = copies.length > 0;

  useEffect(() => {
    if (!showing) return undefined;
    const retry = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      for (const copy of servedCopiesSnapshot()) {
        // Only what is on screen as a copy, and only when it is not already being fetched: asking
        // for a list twice at once cancels the download that was making progress.
        const queryKey = [copy.key];
        if (qc.isFetching({ queryKey })) continue;
        void qc.invalidateQueries({ queryKey });
      }
    };
    const timer = setInterval(retry, 60_000);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [showing, qc]);

  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!showing || !online) return null;
  const oldest = copies[0]?.savedAt ?? 0;

  return (
    <div role="status" className="flex items-center justify-between gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning">
      <span>
        {oldest > 0
          ? t("الأرقام دي من نسخة محفوظة على الجهاز — آخر تحديث {d}", { d: formatDateTime(new Date(oldest).toISOString()) })
          : t("الأرقام دي من نسخة محفوظة على الجهاز")}
      </span>
      <button type="button" className="flex shrink-0 items-center gap-1 font-bold underline" onClick={() => void qc.invalidateQueries()}>

        <RefreshCw className="size-3.5" /> {t("تحديث")}
      </button>
    </div>
  );
}
