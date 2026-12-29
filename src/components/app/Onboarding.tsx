import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BarChart3, ChevronLeft, HandCoins, Package, ShoppingCart, Store } from "lucide-react";
import { settingsQuery } from "@/lib/data";
import { flushSettings, queueSettings } from "@/lib/settings-sync";
import { currentUserId } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";

const KEY = "onboarding-done";

export function onboardingDone(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return true;
  }
}

export function markOnboardingSeen() {
  markDone();
}

function markDone() {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* private mode: the intro may show again, which is harmless */
  }
}

const SLIDES = [
  {
    icon: ShoppingCart,
    tile: "bg-tile-1",
    title: "فواتيرك في جيبك",
    body: "بيع نقدي وآجل ومشتريات ومرتجعات، برقم فاتورة تلقائي لا يتكرر أبداً، ومشاركة واتساب أو طباعة بضغطة واحدة.",
  },
  {
    icon: Package,
    tile: "bg-tile-5",
    title: "مخزون يحسب نفسه",
    body: "الكميات تتحدث تلقائياً مع كل فاتورة ومرتجع، وتنبيه فوري لأي صنف يصل حد الطلب.",
  },
  {
    icon: HandCoins,
    tile: "bg-tile-9",
    title: "حسابات وتحصيل",
    body: "أرصدة العملاء والموردين وكشوف الحساب وأعمار الديون، مع تذكير العميل واتساب بضغطة واحدة.",
  },
  {
    icon: BarChart3,
    tile: "bg-tile-2",
    title: "تقارير وأرباح أول بأول",
    body: "مبيعات اليوم والشهر وصافي الربح بعد المصروفات، وتصدير CSV، ونسخة احتياطية على حسابك.",
  },
] as const;

/** First-run intro shown once after sign-in; the last slide can save the store name. */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [storeName, setStoreName] = useState("");
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const last = step === SLIDES.length;
  const slide = last ? null : SLIDES[step];

  const finish = async () => {
    const name = storeName.trim();
    setSaving(true);
    try {
      if (name) {
        // The name is this phone's own setting: it is kept here first and sent when it can be.
        const uid = await currentUserId();
        if (uid) {
          queueSettings(uid, { store_name: name });
          void flushSettings(uid).catch(() => undefined);
        }
        await qc.invalidateQueries({ queryKey: settingsQuery().queryKey });
      }
    } catch {
      toast.error(t("مقدرناش نحفظ اسم الشركة — اكتبه من الإعدادات"));
    } finally {
      setSaving(false);
      markDone();
      onDone();
    }
  };

  const skip = () => {
    markDone();
    onDone();
  };

  /**
   * **أول ضغطة في أي مكان تقفل الكاروسيل** (٢٣ ديسمبر ٢٠٢٦): كان طبقة `fixed inset-0` بتغطي
   * البرنامج كله، والمراجع داس «ضيف» فالمتصفح قال `element was still obscured` — يعني أول تجربة
   * في البرنامج كانت «الزرار مش شغال». دلوقتي أي دوسة على الشاشة تعدّيه، وأزراره هي بس اللي
   * بتوقف الانتشار.
   */
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background" onClick={skip}>
      <div className="flex justify-end p-4">
        <button type="button" onClick={skip} className="tap-32 px-3 text-sm font-semibold text-muted-foreground">
          {t("تخطي")}
        </button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center" onClick={(e) => e.stopPropagation()}>
        {slide ? (
          <>
            <span className={`grid size-24 place-items-center rounded-3xl text-tile-foreground shadow-card ${slide.tile}`}>
              <slide.icon className="size-12" />
            </span>
            <h1 className="mt-6 font-display text-2xl font-extrabold">{t(slide.title)}</h1>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">{t(slide.body)}</p>
          </>
        ) : (
          <>
            <span className="grid size-24 place-items-center rounded-3xl bg-primary-fill text-primary-foreground shadow-card">
              <Store className="size-12" />
            </span>
            <h1 className="mt-6 font-display text-2xl font-extrabold">{t("جاهز للشغل!")}</h1>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
              {t("اكتب اسم شركتك ليظهر على الفواتير، أو اتركه الآن وعدّله لاحقاً من الإعدادات.")}
            </p>
            <Input
              className="mt-5 max-w-xs text-center"
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              placeholder={t("مثال: شركة النور للتوزيع")}
              aria-label={t("اسم الشركة")}
            />
          </>
        )}
      </div>
      <div className="flex flex-col items-center gap-4 px-8 pb-10 safe-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="flex gap-1.5" aria-hidden="true">
          {[...SLIDES, null].map((_, i) => (
            <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-primary" : "w-1.5 bg-border"}`} />
          ))}
        </div>
        <Button size="xl" className="w-full max-w-xs" onClick={last ? finish : () => setStep((s) => s + 1)} disabled={saving}>
          {last ? (saving ? "..." : t("ابدأ الآن")) : (
            <>
              {t("التالي")} <ChevronLeft className="ltr:rotate-180" />
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
