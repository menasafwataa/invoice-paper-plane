import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { NEEDS_CONNECTION_PAGE, blankReason, errorDetail, userFacingDetail } from "@/lib/offline-errors";
import { Button } from "@/components/ui/button";
import { BottomNav } from "@/components/app/BottomNav";
import { t } from "@/lib/i18n";
import { useBoundaryLog } from "@/lib/boundary-log";

/**
 * What a screen shows when it cannot be filled in.
 *
 * Before this, a screen whose figures were not on the device sat on its spinner forever with no
 * way out, which looks exactly like an app that is still working. Two different things are said:
 * a screen that needs the connection says so, and anything else says a page failed and offers a
 * retry.
 */
export function RouteError({
  error,
  reset,
  /**
   * الشريط السفلي معاه (١٩ ديسمبر ٢٠٢٦).
   *
   * الشاشة دي بتتحط كـ`errorComponent` على الـlayout، يعني بتستبدل الشاشة كلها **بما فيها الشريط
   * السفلي**: اللي يفتح التقارير من غير نت كان بيلاقي «إعادة المحاولة» و«الرئيسية» بس ومحبوس في
   * شاشة واحدة، ومفيش طريقة يروح لأي مكان تاني. الشريط هو وسيلة الخروج الوحيدة، فبيفضل ظاهر.
   *
   * `false` للاستخدام جوه شاشة (الفاتورة/كشف الحساب): الشريط موجود أصلًا من الـlayout، وشريط
   * تاني فوقه تكرار.
   */
  withNav = true,
}: ErrorComponentProps & { withNav?: boolean }) {
  const router = useRouter();
  const reason = blankReason(error);
  const loading = reason === "loading";
  // التفاصيل الكاملة للتشخيص في الـconsole؛ اللي على الشاشة رسالة عربية من غير أسماء تقنية.
  const detail = errorDetail(error);
  const shown = userFacingDetail(error);
  const offline = reason === "offline";
  useBoundaryLog(error, "route");
  useEffect(() => {
    if (!loading) console.warn("[route-error]", detail);
  }, [detail, loading]);
  /**
   * **إعادة محاولة واحدة لوحدها** (٢٣ ديسمبر ٢٠٢٦): شاشة الفاتورة كانت بتقع في أول رندر
   * (`React #310`) وبعدين **إعادة المحاولة بتفتحها سليمة** — يعني الشاشة كانت ميتة والمستخدم
   * مش عارف إن دوسة واحدة كفاية. دي مش إصلاح للجذر، ده يمنع شاشة ميتة لحد ما الجذر يتقفل.
   *
   * مرة واحدة بس لكل خطأ (`resetKey`)، عشان ما تبقاش حلقة إعادة محاولة على خطأ حقيقي ثابت.
   */
  const resetRef = useRef<string>("");
  const retriedRef = useRef<string>("");
  const [retried, setRetried] = useState(0);
  const [stillBroken, setStillBroken] = useState(false);
  useEffect(() => {
    if (loading || offline) return;
    const key = `${detail}`;
    if (resetRef.current === key) return;
    resetRef.current = key;
    const timer = setTimeout(() => {
      try {
        reset();
      } catch {
        /* إعادة المحاولة تحسين: لو رفضت، الشاشة تفضل زي ما هي */
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [detail, loading, offline, reset]);
  return (
    <div className={`grid min-h-[50vh] place-items-center px-4 text-center${withNav ? " pb-24" : ""}`}>
      <div className="max-w-sm">
        <p className="text-lg font-bold text-foreground">
          {loading ? t("لسه بنحمّل…") : offline ? t(NEEDS_CONNECTION_PAGE) : t("تعذر تحميل الصفحة")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {loading
            ? t("الشاشة دي بتجهّز أرقامها — ثانية وتفتح.")
            : offline
              ? t("الشاشة دي محتاجة تنزيل بياناتها — دوس «نزّل» والنت شغال.")
              : reason === "not-on-device"
                ? t(
                    "حصل خطأ في الشاشة دي — اضغط إعادة المحاولة. ولو فضل، ابعتلنا صورة الشاشة.",
                  )
                : stillBroken
                  ? t("لسه فيه مشكلة — إعادة المحاولة ما ظبطتهاش. جرّب «إعادة تحميل البرنامج».")
                  : t("حصلت مشكلة في تحميل الصفحة — جرّب تاني.")}
        </p>
        {!loading && shown ? (
          <p
            className="mt-3 break-words rounded-lg bg-muted px-3 py-2 text-start text-[11px] leading-4 text-muted-foreground"
          >
            {shown}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {/**
            * **«إعادة المحاولة» بتعيد فعلًا، ولو فشلت تاني بتقول حاجة تانية** (٢٥ ديسمبر ٢٠٢٦، vc287).
            *
            * المراجع داس «إعادة المحاولة» في شاشة بحث الأصناف وما حصلش أي حاجة: `router.invalidate()`
            * + `reset()` بيعيدوا الرسم، ولو الخطأ في الرسم نفسه بيرجع نفس الشاشة بالحرف — فالمستخدم
            * بيدوس ويستنى ومفيش رد فعل. دلوقتي: محاولة تانية بتقرا البيانات من جديد، ولو رجع نفس
            * الخطأ بنفس الرسالة بنقول «لسه فيه مشكلة» وبنعرض زرار إعادة تحميل البرنامج.
            */}
          <Button
            onClick={() => {
              const key = `${detail}`;
              setRetried((n) => n + 1);
              retriedRef.current = key;
              void router.invalidate();
              reset();
              // لو الخطأ رجع بنفس الرسالة خلال ٤ ثواني، الشاشة هتقول إن فيه مشكلة لسه.
              window.setTimeout(() => setStillBroken(retriedRef.current === key), 4000);
            }}
          >
            {t("إعادة المحاولة")}
          </Button>
          {stillBroken && (
            <Button variant="outline" onClick={() => window.location.reload()}>
              {t("إعادة تحميل البرنامج")}
            </Button>
          )}
          <Button variant="outline" onClick={() => void router.navigate({ to: "/" })}>
            {t("الرئيسية")}
          </Button>
        </div>
      </div>
      {withNav && <BottomNav />}
    </div>
  );
}
