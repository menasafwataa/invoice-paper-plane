import { useEffect, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { isOnline } from "@/lib/offline-errors";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { deviceWorkedBefore } from "@/lib/device-history";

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
  const [waited, setWaited] = useState(false);
  /**
   * `deviceWorkedBefore()` بيقرا من الجهاز — وعلى السيرفر مفيش جهاز. كان بيتنادى وقت الرسم،
   * فالسيرفر بيرسم السبينر والمتصفح بيرسم الهيكل العظمي: HTML مش متطابق، وReact بيعيد رسم
   * الشجرة كلها من الأول (خطأ #418 في كل صفحة، وده «وميض» أول فتحة).
   * الحل: أول رسم زي السيرفر بالحرف، وبعد التركيب بنقرا الجهاز ونبدّل.
   */
  const [workedBefore, setWorkedBefore] = useState(false);
  useEffect(() => {
    setWorkedBefore(deviceWorkedBefore());
  }, []);

  useEffect(() => {
    setWaited(false);
    const timer = setTimeout(() => setWaited(true), 7000);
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
  if (workedBefore) {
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
            {isOnline() ? t("النت بطيء — لسه بنحاول.") : t("مفيش نت — لسه بنحاول.")}{" "}
            <button type="button" className="underline" onClick={() => void router.invalidate()}>
              {t("إعادة المحاولة")}
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid min-h-[50vh] place-items-center px-4 text-center">
      <div className="max-w-sm">
        <div
          className="mx-auto size-9 animate-spin rounded-full border-4 border-primary-soft border-t-primary"
          aria-label={t("جارٍ التحميل")}
        />
        <p className="mt-3 text-sm text-muted-foreground">{t("بنجيب البيانات…")}</p>
        {waited && (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {isOnline() ? t("النت بطيء — لسه بنحاول.") : t("مفيش نت — لسه بنحاول.")}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void router.invalidate()}>
                {t("إعادة المحاولة")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void router.navigate({ to: "/" })}>
                {t("الرئيسية")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
