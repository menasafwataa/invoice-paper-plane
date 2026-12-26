import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { formatDateTime } from "@/lib/format";
import { refreshAfterMoneyChange } from "@/lib/invoice-cache";
import type { Payment } from "@/lib/types";
import { t } from "@/lib/i18n";
import { useLastSyncedAt, useOnlineNow } from "@/lib/offline-status";
import { isLocalOnly } from "@/lib/local-only";
import { noticeFadeClass, useTransientNotice } from "@/components/app/TransientNotice";

/**
 * One line on every screen: when the server last answered on this phone. Shown only when that is
 * worth knowing: never, or more than an hour ago, or while offline. It says it once, for two
 * seconds, and goes; it comes back if that becomes true again later.
 */
export function SyncChip() {
  const qc = useQueryClient();
  // A voucher the server has just written is put in the list the screens read, and the balances are
  // read again, before the queue entry that carried it goes. The copy on the device is written from
  // that list, so without this a receipt taken just before the signal went left the account
  // statement showing the balance from before it.
  useEffect(() => {
    const onLanded = (event: Event) => {
      const row = (event as CustomEvent).detail as Payment | undefined;
      if (!row?.id) return;
      qc.setQueryData<Payment[]>(["payments"], (rows) => [row, ...(rows ?? []).filter((x) => x.id !== row.id)]);
      refreshAfterMoneyChange(qc);
    };
    window.addEventListener("oqueue-payment-landed", onLanded);
    return () => window.removeEventListener("oqueue-payment-landed", onLanded);
  }, [qc]);
  const last = useLastSyncedAt();
  const online = useOnlineNow();
  const old = last > 0 && Date.now() - last > 60 * 60 * 1000;
  /**
   * **«مفيش تحديث من السيرفر» على جهاز مالوش سيرفر** (٢٦ ديسمبر ٢٠٢٦، مينا): في وضع «الجهاز ده»
   * الجملة كانت بتظهر فوق كل شاشة طول اليوم وتوهم بمزامنة جاية. الوضع المحلي مالوش سيرفر أصلاً،
   * فالسطر بيقول الحقيقة: البيانات على الجهاز ده بس.
   */
  const localOnly = isLocalOnly();
  const worthSaying = !(last > 0 && online && !old);
  const { shown, fading } = useTransientNotice(worthSaying);
  if (!shown) return null;
  return (
    <p className={`mb-1 rounded-lg bg-secondary px-3 py-1 text-center text-[11px] text-muted-foreground shadow-card ${noticeFadeClass(fading)}`}>
      {last === 0
        ? t(localOnly ? "البيانات على الجهاز ده بس" : "لسه مفيش تحديث من السيرفر على الموبايل ده")
        : t("آخر تحديث من السيرفر: {d}", { d: formatDateTime(new Date(last).toISOString()) })}
    </p>
  );
}
