import { Lock, Sparkles } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { t } from "@/lib/i18n";
import { FEATURE_LABELS, licenseReady, type PaidFeature } from "@/lib/license";
import { Button } from "@/components/ui/button";

/**
 * الشاشة اللي بتظهر لما الميزة مدفوعة والنسخة مجانية.
 *
 * مش بنخفي الميزة: بنقول اسمها، وإيه اللي بتعمله، وإنها موجودة ومقفولة — وزر واحد يوديه للتفعيل.
 * اللي مش شايف حاجة مش هيدفع فيها، واللي شافها وعارف قيمتها هو اللي بيدفع.
 */
export function LockedFeature({ feature }: { feature: PaidFeature }) {
  const label = FEATURE_LABELS[feature];
  // لسه ما قريناش نسخة الترخيص من الجهاز: مفيش «مقفول» ولا «فعّل» قبل ما نعرف.
  if (!licenseReady()) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-4 text-center shadow-card">
      <span className="mx-auto mb-2 grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Lock className="size-6" />
      </span>
      <p className="text-sm font-bold">{t(label.title)}</p>
      <p className="mx-auto mt-1 max-w-[19rem] text-xs leading-relaxed text-muted-foreground">{t(label.sub)}</p>
      <p className="mt-2 text-xs font-semibold text-primary">
        {t("تتفتح بالتفعيل — 50 ج.م في الشهر")}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("الميزة دي جزء من النسخة المدفوعة. باقي البرنامج شغال كامل في المجاني.")}
      </p>
      <Button asChild className="mt-3">
        <Link to="/settings" search={{ sec: "general" }}>
          <Sparkles className="size-4" /> {t("فعّل النسخة المدفوعة")}
        </Link>
      </Button>
    </div>
  );
}
