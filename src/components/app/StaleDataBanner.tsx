import { useEffect, useReducer } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { servedCopiesSnapshot, subscribeServedCopies } from "@/lib/offline-cache";
import { copiesOnScreen, declaredCopiesSnapshot, subscribeDeclaredCopies } from "@/lib/offline-status";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { noticeFadeClass, useTransientNotice } from "@/components/app/TransientNotice";

/**
 * Says out loud when a figure or list on the screen came from the copy saved on the device.
 *
 * A refresh that fails is invisible otherwise: the screen keeps showing the old numbers with the
 * same confidence as live ones, and the only way to find out is to restart the app. So it names the
 * oldest copy on screen and offers a refresh, then gets out of the way: two seconds, then a fade.
 * It comes back when a stale copy appears again after there was none.
 *
 * The retry keeps working whether the strip is on screen or not: it asks for the lists that are
 * actually showing an old copy, one at a time, and leaves alone any list that is already
 * downloading. It used to invalidate every query in the app every twenty seconds, which restarted
 * ten multi-page downloads on a phone that could not finish one.
 *
 * The strip stays up while its own button is being touched or focused, so the tap does not land on
 * a notice that faded out from under the finger.
 */
export function StaleDataBanner() {
  const qc = useQueryClient();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeServedCopies(bump), []);
  // A screen can say which lists it is showing; the strip then speaks about those only.
  useEffect(() => subscribeDeclaredCopies(bump), []);

  const copies = copiesOnScreen(servedCopiesSnapshot(), declaredCopiesSnapshot());
  const showing = copies.length > 0;
  const { shown, fading, hold, release } = useTransientNotice(showing);

  useEffect(() => {
    if (!showing) return undefined;
    const retry = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      for (const copy of copiesOnScreen(servedCopiesSnapshot(), declaredCopiesSnapshot())) {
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
  if (!shown || !online) return null;
  const oldest = copies[0]?.savedAt ?? 0;

  return (
    <div
      role="status"
      className={`pointer-events-auto flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning shadow-card ${noticeFadeClass(fading)}`}
    >
      <span>
        {oldest > 0
          ? t("الأرقام من نسخة محفوظة — {d}", { d: formatDateTime(new Date(oldest).toISOString()) })
          : t("الأرقام من نسخة محفوظة")}
      </span>
      <button
        type="button"
        className="flex shrink-0 items-center gap-1 font-bold underline"
        onPointerDown={hold}
        onFocus={hold}
        onPointerUp={() => release()}
        onBlur={() => release()}
        onClick={() => void qc.invalidateQueries()}
      >
        <RefreshCw className="size-3.5" /> {t("تحديث")}
      </button>
    </div>
  );
}
