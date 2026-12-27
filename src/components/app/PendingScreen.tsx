import { useEffect, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { isOnline } from "@/lib/offline-errors";
import { isLocalOnly } from "@/lib/local-only";
import { servedCopiesSnapshot } from "@/lib/offline-cache";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * الشاشة اللي بتظهر والصفحة لسه بتحمّل.
 *
 * قبل كده: سبينر ٧ ثواني، وبعدها الشاشة كلها بتتحول لـ«الصفحة دي بطيئة في التحميل» بزرارين.
 * على نت ضعيف (مينا: ٤.٧ كيلو/ثانية على ٤G) ده كان بيحصل في كل فتحة، فالبرنامج كان بيبان
 * كأنه واقف — والمفروض العكس: البرنامج عنده كاش على الجهاز وبيعرف يكمّل.
 *
 * القاعدة دلوقتي: **التأخير مش فشل**. السبينر بيفضل، والتحميل بيكمّل. بعد شوية بيظهر تحتيه
 * سطر هادي يقول إن النت بطيء، مع زرار «إعادة المحاولة» — من غير ما يقفل الصفحة أو يمنع التنقل.
 * شاشة الفشل الحقيقية (طلب رجع بخطأ) مكانها `RouteError`، مش هنا.
 */
export function PendingScreen() {
  const router = useRouter();
  // المسار جزء من الحالة: التنقل بين صفحتين بيعيد العدّ من الأول، فما تبقاش شاشة قديمة شغالة.
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  /**
   * **حارس فتح: مفيش شاشة انتظار تمنع الدخول** (٢٦ ديسمبر ٢٠٢٦، مينا: البرنامج واقف على «لسه بنجهّز
   * الشاشة» على vc391 وvc392).
   *
   * لو المسار الأول ما خلصش خلال ٣ ثواني، بنروح الرئيسية غصبًا — الرئيسية بتقرا من الجهاز، فبتفتح
   * باللي موجود. الانتظار مش رسالة، والبرنامج ما يقفش على شاشة مالهاش مخرج.
   */
  useEffect(() => {
    /**
     * **مفيش رجوع للرئيسية على جهاز فيه بيانات** (٢٧ ديسمبر ٢٠٢٦، مينا: «أول ما أدوس على شاشة
     * الموردين أو العملاء أو الفواتير أو أي حاجة في البرنامج تطلع أوتوماتيك على الرئيسية تاني»).
     *
     * الحارس ده كان بينفّذ `navigate("/")` بعد ٣ ثواني على **أي** شاشة لسه بتحمّل. وجهاز فيه ١٠٬٨٣٠
     * فاتورة، أي شاشة ليها loader بيستنى قايمة كبيرة بتعدّي ٣ ثواني، فالمستخدم كان بيترمي بره
     * الشاشة قبل ما يشوفها — يعني ما يقدرش يعمل سند ولا يعدّل حاجة. الانتظار مش فشل.
     *
     * القاعدة دلوقتي: الحارس بينفّذ **بس** على جهاز مفيهوش أي نسخة محفوظة (أول تثبيت، أول فتح).
     * أي جهاز فيه بيانات، الشاشة تفضل على الهيكل وتكمّل، والمستخدم عنده «افتح الرئيسية» بإيده.
     */
    if (servedCopiesSnapshot().length > 0) return undefined;
    const id = setTimeout(() => {
      void router.navigate({ to: "/", replace: true }).catch(() => undefined);
    }, 3000);
    return () => clearTimeout(id);
  }, [pathname, router]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    // **ثانيتين مش سبع** (٢١ ديسمبر ٢٠٢٦، مينا: «شاشة أول فتح على النت البطيء»). الشاشة اللي
    // بتقول «لسه بنحاول» كانت بتسكت سبع ثواني، وده بيقرا كأن البرنامج واقف. القاعدة اللي اتفقنا
    // عليها: مفيش شاشة تقول «بيتقرا» أكتر من ثانية.
    const timer = setTimeout(() => setWaited(true), 2000);
    return () => clearTimeout(timer);
  }, [pathname]);

  /**
   * الجهاز اللي اشتغل قبل كده ما بيتقفلش على شاشة انتظار.
   *
   * السبينر الكامل «بنجيب البيانات…» كان بيظهر مع أي لودر بيستنى، على جهاز فيه البيانات كلها —
   * وده اللي مينا شافه وقفة (16 ديسمبر). دلوقتي السبينر الكامل لأول تثبيت بس (مفيش أي بيانات
   * على الموبايل)؛ غير كده الشاشة بتفضل شغالة والتحميل بيكمّل في الخلفية، والسطر الصغير اللي
   * بيقول إن فيه حاجة لسه بتنزل مكانه شريط WarmProgress فوق الشاشة.
   */
  // **الشاشة الكاملة اللي بتمنع الدخول اتشالت** (٢٠ ديسمبر ٢٠٢٦). أول فتح على جهاز فاضي كان
  // بيقف على سبينر كبير لحد ما التاريخ كله ينزل — ٣ دقايق على نت مينا. القاعدة: البرنامج بيفتح
  // فورًا باللي على الجهاز (ولو فاضي)، والتنزيل بيبان في شريط صغير (`WarmProgress`) والشاشة
  // اللي بياناتها لسه ما نزلتش بتقول «نزّل». فالهيكل العظمي هو الحالة الوحيدة هنا.
  return (
      <div aria-busy="true" className="space-y-2 px-4 py-4">
        <div className="h-6 w-40 animate-pulse rounded-md bg-muted" />
        <div className="h-24 animate-pulse rounded-xl bg-muted" />
        <div className="h-10 animate-pulse rounded-lg bg-muted" />
        <div className="h-10 animate-pulse rounded-lg bg-muted" />
        {/*
          A skeleton is not an answer (P57): the list behind it may be downloading a whole history on
          a link that carries nothing, and a silent skeleton gives him no way to tell «لسه بينزل»
          from «واقف» and nothing to press. After the same seven seconds the quiet line and the retry
          appear under it, without taking the screen away.
        */}
        {waited && (
          <p className="pt-1 text-center text-xs text-muted-foreground">
            {/*
              **برنامج محلي ما بيقولش «النت بطيء»** (٢٥ ديسمبر ٢٠٢٥/٢٠٢٦، قياس المراجع: ٥–٩ ثواني
              سكلتون مع صفر طلبات شبكة). الوضع المحلي مالوش سيرفر أصلًا، فالرسالة كانت بتلوم شبكة
              مش موجودة وتضلّل المستخدم. المحلي بيقول إنه لسه بيجهّز، وبس.
            */}
            {isLocalOnly() ? t("لسه بنجهّز الشاشة…") : isOnline() ? t("النت بطيء — لسه بنحاول.") : t("مفيش نت — لسه بنحاول.")}{" "}
            <button type="button" className="underline" onClick={() => void router.invalidate()}>
              {t("إعادة المحاولة")}
            </button>
            {" · "}
            {/*
              **إعادة المحاولة مش الطريق الوحيد للدخول** (٢١ ديسمبر ٢٠٢٦). الرئيسية بتقرا من
              الجهاز، فبتفتح باللي موجود حتى لو التنزيل لسه شغال — والزرار ده بيدخل عليه على طول.
            */}
            <button type="button" className="underline" onClick={() => void router.navigate({ to: "/", replace: true })}>
              {t("افتح الرئيسية")}
            </button>
          </p>
        )}
      </div>
  );
}
