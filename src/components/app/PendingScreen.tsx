import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { isOnline } from "@/lib/offline-errors";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * The screen shown while a page is still loading.
 *
 * A spinner alone is not an answer: on a phone that says it is online while nothing goes through,
 * a page could spin for as long as the phone stayed that way. After a few seconds this offers the
 * two things a person can actually do: try again, or go home and come back when there is a signal.
 */
export function PendingScreen() {
  const router = useRouter();
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 7000);
    return () => clearTimeout(timer);
  }, []);

  if (!waited) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <div className="size-9 animate-spin rounded-full border-4 border-primary-soft border-t-primary" aria-label={t("جارٍ التحميل")} />
      </div>
    );
  }

  return (
    <div className="grid min-h-[50vh] place-items-center px-4 text-center">
      <div className="max-w-sm">
        <p className="text-lg font-bold text-foreground">{t("الصفحة دي بطيئة في التحميل")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {isOnline()
            ? t("لو النت ضعيف، جرّب تقفل الصفحة وتفتحها تاني بعد شوية.")
            : t("الشاشة دي بتحتاج نت عشان تجيب أرقامها — افتحها لما الشبكة ترجع.")}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              void router.invalidate();
            }}
          >
            {t("إعادة المحاولة")}
          </Button>
          <Button variant="outline" onClick={() => void router.navigate({ to: "/" })}>
            {t("الرئيسية")}
          </Button>
        </div>
      </div>
    </div>
  );
}
