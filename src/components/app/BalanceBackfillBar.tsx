import { useEffect, useState } from "react";
import { storedUserId } from "@/lib/auth-session";
import { backfillNeeded, readBackfillState, runBalanceBackfill, type BackfillState } from "@/lib/balance-backfill";
import { t } from "@/lib/i18n";

/**
 * **شريط الترحيل** (٢٨ ديسمبر ٢٠٢٦): الترحيل بيكتب بلوك الحساب على الفواتير القديمة ورصيد كل طرف
 * مرة واحدة. الشريط بيقول بيعمل إيه وكام خلّص، والبرنامج بيفضل شغال — الشغل بدفعات والواجهة بتتنفس.
 *
 * لو الشاشة اتقفلت في النص، الشغل بيقف عند آخر دفعة محفوظة، ويرجع يكمل من نفس المكان أول ما
 * البرنامج يفتح تاني (المؤشر محفوظ). خلص خلاص: العلامة بتخلي التاني ما يعملش حاجة.
 */
export function BalanceBackfillBar() {
  const [state, setState] = useState<BackfillState | null>(null);

  useEffect(() => {
    const uid = storedUserId();
    if (!uid || !backfillNeeded(uid)) return;
    let cancelled = false;
    setState(readBackfillState(uid));
    void runBalanceBackfill(uid, {
      onProgress: (next) => {
        if (!cancelled) setState({ ...next });
      },
      cancelled: () => cancelled,
    })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setState(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!state || state.done || !state.total) return null;
  const pct = Math.max(1, Math.min(100, Math.round((state.written / state.total) * 100)));
  return (
    <div className="mx-auto mb-2 w-full max-w-lg px-3" role="status" aria-live="polite">
      <div className="rounded-md border border-border bg-card px-3 py-2">
        <p className="text-[11px] font-semibold text-muted-foreground">
          {t("بنجهّز حساب الفواتير القديمة — {done} من {total}", {
            done: String(state.written),
            total: String(state.total),
          })}
        </p>
        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      </div>
    </div>
  );
}
