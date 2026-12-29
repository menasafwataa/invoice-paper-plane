import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { storedUserId } from "@/lib/auth-session";
import { readDocRepairState, type DocRepairState } from "@/lib/invoice-doc-repair";
import { t } from "@/lib/i18n";

/**
 * **شريط ترميم بنود الفواتير** (٢٩ ديسمبر ٢٠٢٦، بند ٢ في ٤.٢٢).
 *
 * الترميم (`startInvoiceDocRepair`) بيكتب حالته في `invoice-doc-repair:v1:<uid>` من أول نسخة،
 * **ومحدش كان بيقراها**: ٣٧٦ فاتورة بتترمّم في الخلفية على دفعات، والشاشة ساكتة — فلو الشغل وقع في
 * النص أو خد وقت، مفيش حاجة بتقول إنه شغال ولا إنه خلص.
 *
 * الشريط بيقرا الحالة كل ثانية ونص: بيظهر طول ما الترميم شغال، وبينطق رسالة واحدة عند الخلاص بقى
 * فيها الرقمين — اللي اترمّم واللي لسه مالهاش بنود (رأس بس). الرسالة بتطلع **بس** لو الترميم كان
 * شغال والشاشة مفتوحة؛ لو خلص في مرة سابقة، مفيش شريط ومفيش رسالة.
 */
export function DocRepairBar() {
  const [state, setState] = useState<DocRepairState | undefined>(undefined);
  const sawRunning = useRef(false);

  useEffect(() => {
    const uid = storedUserId();
    if (!uid) return;
    let alive = true;
    /** بيقرا الحالة؛ بيرجع `true` لو خلص (أو ما بدأش) فمفيش داعي نكمل سؤال. */
    const read = (): boolean => {
      const next = readDocRepairState(uid);
      if (!alive) return true;
      setState(next);
      if (next?.status === "pending") {
        sawRunning.current = true;
        return false;
      }
      return true;
    };
    if (read()) return;
    const timer = setInterval(() => {
      if (!read()) return;
      clearInterval(timer);
      if (!sawRunning.current) return;
      const done = readDocRepairState(uid);
      if (!done) return;
      const written = done.written ?? 0;
      const headerOnly = done.headerOnly ?? 0;
      if (written <= 0) return;
      if (headerOnly > 0) {
        toast.success(
          t("اترمّمت {x}، و{y} لسه مالهاش بنود", { x: String(written), y: String(headerOnly) }),
        );
      } else {
        toast.success(t("اترمّمت {x} فاتورة", { x: String(written) }));
      }
    }, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!state || state.status !== "pending") return null;
  const total = state.total ?? 0;
  const written = state.written ?? 0;
  const shown = total > 0 ? total : written;
  if (!shown) return null;
  return (
    <div className="mx-auto mb-2 w-full max-w-lg px-3" role="status" aria-live="polite">
      <div className="rounded-md border border-border bg-card px-3 py-2">
        <p className="text-[11px] font-semibold text-muted-foreground">
          {t("بترمّم بنود {n} فاتورة — {done} خلصوا", { n: String(shown), done: String(written) })}
        </p>
      </div>
    </div>
  );
}
