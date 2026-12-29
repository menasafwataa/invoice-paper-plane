import { useEffect } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { servedCopiesSnapshot } from "@/lib/offline-cache";

/**
 * **صفر شاشات انتظار** (٢٩ ديسمبر ٢٠٢٦، مينا: «صفر شاشات انتظار في البرنامج» + سكرين شوت «لسه بنجهّز
 * الشاشة… إعادة المحاولة · افتح الرئيسية» واقفة بعد الرجوع للبرنامج).
 *
 * الراوتر بيرسم الشاشة دي طول ما لودر الصفحة لسه شغال. كانت هياكل تحميل (`animate-pulse`) وسطر
 * «لسه بنجهّز الشاشة…» وزرار «إعادة المحاولة»، ومينا رجع للبرنامج فلاقاها **واقفة عليها** — طلب
 * معلّق ومحدش بلّغ الشاشة إنه خلص ولا فشل.
 *
 * القاعدة دلوقتي: الشاشة دي **ما بترسمش ولا حاجة**. مفيش هيكل، مفيش سبينر، مفيش سطر، مفيش زرار.
 * القراءة والتنزيل بيكمّلوا في الخلفية، والصفحة بتظهر لما تجهز، والشريط السفلي شغال طول الوقت
 * (بيترسم في الليّاوت مش هنا) فالواحد ما بيتحبسش على شاشة فاضية.
 *
 * الحارس الوحيد اللي فضل: جهاز مفيهوش ولا نسخة محفوظة (أول تثبيت) ولسه بيفتح بعد ٣ ثواني — بنروح
 * الرئيسية. على أي جهاز فيه بيانات مفيش تحويل: التحويل كان بيرمي المستخدم بره الشاشة اللي فتحها.
 */
export function PendingScreen() {
  const router = useRouter();
  // المسار جزء من الحالة: التنقل بين صفحتين بيعيد العدّ من الأول، فما تبقاش شاشة قديمة شغالة.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (servedCopiesSnapshot().length > 0) return undefined;
    const id = setTimeout(() => {
      void router.navigate({ to: "/", replace: true }).catch(() => undefined);
    }, 3000);
    return () => clearTimeout(id);
  }, [pathname, router]);
  return null;
}
