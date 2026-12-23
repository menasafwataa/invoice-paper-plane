import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { isNetworkFailure, isThenable } from "@/lib/offline-errors";

/**
 * **حاجز واحد على مستوى البرنامج** (٢٣ ديسمبر ٢٠٢٦، طلب مينا).
 *
 * حدود React (`errorComponent`) بتمسك الأخطاء اللي بتحصل **جوه الرسم**. اللي بيفلت منها — خطأ في
 * `setTimeout`، أو وعد مرفوض من طلب، أو استثناء من WebView — كان بيتبعت للكونسول وخلاص: الشاشة
 * ساكتة والمستخدم مش عارف حصل إيه، أو أسوأ، بيلاقي نص إنجليزي طالع في مكان ما.
 *
 * الحاجز ده بيمسك الاتنين ويعرض **جملة عربية واحدة** مع زرار محاولة. مفيش `error.message` ولا
 * `error.stack` ولا اسم كلاس بيوصل للشاشة من هنا: التفاصيل في الكونسول وسجل الأخطاء على الجهاز،
 * واللي بيتقال جملة ثابتة.
 *
 * استثناء واحد بقصد: أخطاء الشبكة. الشاشات ليها بانراتها وحالاتها للشبكة، وتوست «حدث خطأ» فوق
 * «مفيش اتصال» تناقض.
 */
let installed = false;
let lastShownAt = 0;

/** أقل مدة بين توستين: خطأ واحد بيتكرر كل ثانية ما يغطّيش الشاشة. */
const COOLDOWN_MS = 20_000;

export function installErrorBarrier(onRetry: () => void): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const show = (error: unknown) => {
    if (isThenable(error) || isNetworkFailure(error)) return;
    const now = Date.now();
    if (now - lastShownAt < COOLDOWN_MS) return;
    lastShownAt = now;
    console.warn("[error-barrier]", error instanceof Error ? error.message : String(error ?? ""));
    toast.error(t("حدث خطأ"), {
      description: t("حصلت مشكلة غير متوقعة — جرّب تاني"),
      duration: 8000,
      action: {
        label: t("إعادة المحاولة"),
        onClick: () => onRetry(),
      },
    });
  };

  window.addEventListener("error", (event) => {
    // حدث `error` بيتبعت كمان لصور وسكربتات فشلت تحمّل: `event.error` بيبقى null ساعتها.
    const e = (event as ErrorEvent).error;
    if (!e) return;
    show(e);
  });
  window.addEventListener("unhandledrejection", (event) => {
    show((event as PromiseRejectionEvent).reason);
  });
}
