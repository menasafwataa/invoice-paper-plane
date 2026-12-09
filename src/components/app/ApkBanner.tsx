import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { ANDROID_APK_URL } from "@/lib/android-app";
import { apkBannerVisibleNow, rememberDismissed } from "@/lib/apk-banner";
import { t } from "@/lib/i18n";

/**
 * بانر «نزّل البرنامج» لما حد يفتح لينك الويب من موبايل أندرويد.
 * مش بيظهر على الكمبيوتر ولا جوه البرنامج ولا على صفحات العملاء، ولما يتقفل بيفتكر ده على الجهاز.
 * بيتحسب بعد ما الصفحة تتحمّل عشان ما يبوّظش الرسم الأول.
 */
export function ApkBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(apkBannerVisibleNow()), []);
  if (!show) return null;
  return (
    <div
      role="region"
      aria-label={t("نزّل البرنامج")}
      className="flex items-center gap-2 border-b border-primary/30 bg-primary/10 px-3 py-2"
    >
      <Download className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 text-sm font-bold leading-5 text-primary">{t("نزّل البرنامج")}</span>
      <a
        href={ANDROID_APK_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground"
      >
        {t("تنزيل")}
      </a>
      <button
        type="button"
        aria-label={t("إغلاق")}
        className="shrink-0 rounded-md p-1 text-muted-foreground"
        onClick={() => {
          rememberDismissed();
          setShow(false);
        }}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
