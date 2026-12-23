import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { CloudDownload, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useLastSyncedAt, useOnlineNow } from "@/lib/offline-status";
import { leftUndone, needsWarmUp, startWarmUp, useWarmState } from "@/lib/warmup";
import { isLocalOnly } from "@/lib/local-only";

/**
 * The one place that says whether the phone actually holds the data, and when it last did.
 *
 * It stays out of the way once the device is filled and fresh; it appears while the data is being
 * downloaded, when nothing has been downloaded yet, and when the copy is more than a day old.
 */
export function OfflineReadyCard() {
  const qc = useQueryClient();
  const { user } = useRouteContext({ from: "/_authenticated" });
  const warm = useWarmState();
  const lastSynced = useLastSyncedAt();
  const online = useOnlineNow();

  // A new account's first seconds: the first download has not started yet (it starts a moment after
  // the home screen opens). Nothing has failed, so there is nothing to warn about.
  const starting = online && needsWarmUp(user.id) && !warm.running && warm.finishedAt === 0 && !leftUndone(user.id);
  const never = lastSynced === 0 && !starting;
  const stale = !never && Date.now() - lastSynced > 24 * 60 * 60 * 1000;
  // A run that left the heavy lists for a better connection, or lost one, did not fill the phone.
  // Saying nothing about it is how the copy sits at the hour of that run while every screen looks
  // fresh. needsWarmUp is the memory of it: such a run no longer marks the phone filled, so this
  // card keeps saying so, with the button that runs the whole thing again.
  const incomplete = !warm.running && needsWarmUp(user.id) && (leftUndone(user.id) || warm.finishedAt > 0);
  if (starting) return null;
  if (!warm.running && !never && !stale && !incomplete) return null;

  const pct = warm.total > 0 ? Math.round((warm.done / warm.total) * 100) : 0;
  const busy = warm.running;
  // Three states, three sentences. «بينزل» covered a phone that can already sell and a phone that
  // only has the settings, and the man cannot tell which one he is holding.
  const done = (label: string) => warm.finishedLabels.includes(label);
  const readyToSell =
    done("الإعدادات") && done("الأصناف") && done("العملاء") && done("الموردين") && done("الأرصدة");
  const historyDown = done("كل الفواتير");
  const fullCopy = done("أصناف فواتير آخر سنة");

  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-3 shadow-card">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-deep">
          <CloudDownload className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">
            {busy
              ? fullCopy
                ? t("النسخة كاملة على الموبايل ({a} من {b})", {
                    a: String(warm.done),
                    b: String(warm.total),
                  })
                : readyToSell
                  ? historyDown
                    ? t("جاهز للبيع أوفلاين والسجل نزل — بيكمّل بنود الفواتير ({a} من {b})", {
                        a: String(warm.done),
                        b: String(warm.total),
                      })
                    : t("جاهز للبيع أوفلاين — السجل بينزل في الخلفية ({a} من {b})", {
                        a: String(warm.done),
                        b: String(warm.total),
                      })
                  : t("بينزّل البيانات للنزول بدون نت — {a} من {b}", {
                      a: String(warm.done),
                      b: String(warm.total),
                    })
              : never
                ? t("البيانات لسه مش على الموبايل")
                : incomplete
                  ? warm.failedLabels.length > 0
                    /**
                     * **مفيش لستة خطوات على شاشة** (٢٣ ديسمبر ٢٠٢٦): اللستة كانت بتتكتب في عمود
                     * حرف كل سطر في نص شاشة الرئيسية وتغطي الأرقام. العدد كفاية، والتفاصيل في السجل.
                     */
                    ? t("نزول البيانات لسه ناقص — {n} خطوة مستنية الشبكة", {
                        n: String(warm.failedLabels.length),
                      })
                    : warm.deferred + warm.failed > 0
                      ? t("نزول البيانات لسه ناقص — {n} خطوة مستنية الشبكة تبقى أحسن", {
                          n: String(warm.deferred + warm.failed),
                        })
                      : t("نزول البيانات لسه ناقص")
                  : t("آخر تحديث من السيرفر: {d}", {
                      d: formatDateTime(new Date(lastSynced).toISOString()),
                    })}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {busy
              ? t(warm.label || "بيبدأ")
              : never
                ? t("نزّلها مرة واحدة وأنت متصل، وبعدها التطبيق يفتح من غير نت.")
                : incomplete
                  ? t("دوس تحديث عشان يكمّل الباقي — هيحتاج نت أقوى شوية.")
                  : t("نزّلها تاني عشان تبقى أحدث نسخة على الموبايل.")}
          </p>
          {busy && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
        </div>
        {!busy && (
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 gap-1"
            disabled={!online}
            onClick={() => void startWarmUp(qc, user.id, { force: true })}
          >
            <RefreshCw className="size-3.5" />
            {never ? t("حمّل الكل") : t("تحديث")}
          </Button>
        )}
      </div>
      {!online && !isLocalOnly() && (
        <p className="mt-2 text-[11px] font-semibold text-warning-deep">
          {t("محتاج نت عشان ينزّل — الشبكة مش موجودة دلوقتي.")}
        </p>
      )}
    </div>
  );
}
