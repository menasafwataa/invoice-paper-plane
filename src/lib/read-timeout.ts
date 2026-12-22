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
/**
 * **اللي خلص وقته بيفضل خلص**: الحالة كانت في الكومبوننت، فأي إعادة تركيب للشاشة (remount) بتصفّر
 * العدّ وترجّع سطر «لسه بتتقرا» من الأول — وده اللي خلّاه يفضل للأبد مع مينا (٢٢ ديسمبر ٢٠٢٦).
 * المفاتيح اللي خلص وقتها بتتسجل هنا، والشاشة ما ترجعش تستنى نفس الفاتورة تاني.
 */
const expiredKeys = new Set<string>();

export function useReadTimeout(key: string, ms = 2000): boolean {
  const [done, setDone] = useState(() => expiredKeys.has(key));
  useEffect(() => {
    if (expiredKeys.has(key)) {
      setDone(true);
      return;
    }
    const timer = setTimeout(() => {
      expiredKeys.add(key);
      setDone(true);
    }, ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return done || expiredKeys.has(key);
}
