import { useEffect, useState } from "react";

/**
 * **مهلة قراءة مربوطة بالمفتاح، مش بحالة الانتظار** (٢١ ديسمبر ٢٠٢٦، مينا: فاتورة محفوظة وقفت على
 * «الفاتورة لسه بتتقرا من الجهاز» وما رجعتش). الحالة القديمة كانت `boolean` بتترجع `false` كل مرة
 * القراءة تخرج من `pending` وترجع له، فأي إعادة محاولة كانت بتبدأ العدّ من الأول والشاشة تقدر تفضل
 * على سطر الانتظار بلا نهاية.
 *
 * هنا العدّ بيبدأ مرة واحدة لكل مفتاح (معرّف الفاتورة): بعد `ms` الشاشة بتعرف إن المفتاح ده خلص
 * وقته، وما بترجعش تستنى تاني لنفس المفتاح. مفتاح جديد (فاتورة تانية) بيبدأ عدّ جديد.
 */
export function useReadTimeout(key: string, ms = 2000): boolean {
  const [expiredFor, setExpiredFor] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setExpiredFor(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return expiredFor === key;
}
