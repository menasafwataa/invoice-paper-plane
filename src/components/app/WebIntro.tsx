import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import logo from "@/assets/logo.png";
import { ANDROID_APK_URL } from "@/lib/android-app";
import { markIntroSeen, webIntroNow } from "@/lib/web-intro";
import { t } from "@/lib/i18n";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * شاشة تعريف مرة واحدة لكل متصفح قبل تطبيق الويب: نزّل البرنامج أو كمّل على الويب.
 *
 * مش بتغيّر العنوان: الشاشة بتتعرض مكان الصفحة، فلما حد يختار «افتح على الويب» بيكمل على نفس الرابط
 * اللي جه عليه (لينك عميق أو غيره). بتتحسب بعد التحميل عشان الرسم الأول يفضل زي ما هو.
 */
export function WebIntro({ children }: { children: ReactNode }) {
  const [show, setShow] = useState(false);
  useIsoLayoutEffect(() => setShow(webIntroNow()), []);

  if (!show) return <>{children}</>;
  const done = () => {
    markIntroSeen();
    setShow(false);
  };
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 py-10 text-center">
      <img src={logo} alt="" width={88} height={88} className="rounded-2xl shadow-card" />
      <h1 className="mt-5 text-3xl font-extrabold">{t("المندوب")}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {t("فواتير ومخزون وحسابات لمحلك من الموبايل، وشغال من غير نت")}
      </p>
      <div className="mt-8 w-full space-y-3">
        <a
          href={ANDROID_APK_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={markIntroSeen}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-base font-bold text-primary-foreground shadow-card"
        >
          <Download className="size-4" /> {t("نزّل البرنامج")}
        </a>
        <button
          type="button"
          onClick={done}
          className="w-full rounded-xl border bg-card px-4 py-3 text-base font-bold shadow-card"
        >
          {t("افتح على الويب")}
        </button>
      </div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        {t("النسخة بتاعة أندرويد بس. أندرويد هيحذّرك إن التطبيق مش من Play Store، اختار «تثبيت» وكمّل.")}
      </p>
    </main>
  );
}
