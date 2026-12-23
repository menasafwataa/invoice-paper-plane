import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldAlert, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { t } from "@/lib/i18n";
import { dismissAsk, dismissForever, isDismissedForever, noteFirstOpen, readDismissed, shouldAskForContact } from "@/lib/keep-account";

/**
 * تنبيه حفظ الحساب: بعد أسبوع من أول استخدام، ولو لسه مفيش بريد ولا رقم مربوط، بيقول للمستخدم إن
 * شغله على الجهاز ده بس ويوريه مكان الربط. مابيمنعش أي شغل، وبيتقفل بزر واحد، ويرجع تاني بعد كام يوم.
 */
export function KeepAccountBanner({ userId, hasDocuments = false }: { userId: string; hasDocuments?: boolean }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const firstOpenAt = noteFirstOpen(userId);
      if (isDismissedForever(userId)) {
        if (alive) setShow(false);
        return;
      }
      let hasContact = false;
      try {
        const { data } = await supabase.auth.getUser();
        hasContact = Boolean(data.user?.email || data.user?.phone);
      } catch {
        // أوفلاين: ما نعرفش، ومنعرضش تنبيه على شك. الجلسة المحفوظة بتحمل بيانات المستخدم في العادة.
        hasContact = false;
      }
      if (!alive) return;
      setShow(
        shouldAskForContact({
          now: Date.now(),
          firstOpenAt,
          dismissedAt: readDismissed(userId),
          hasContact,
          hasDocuments,
          neverAsk: false,
        }),
      );
    })();
    return () => {
      alive = false;
    };
  }, [userId, hasDocuments]);

  if (!show) return null;

  return (
    <div className="relative z-0 mb-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-[12px] leading-relaxed">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <p className="font-bold">{t("بياناتك محفوظة على الجهاز ده بس")}</p>
        <p className="text-muted-foreground">
          {t("لو مسحت بيانات المتصفح أو غيّرت الموبايل هتضيع. اعمل حساب عشان تبقى مضمونة.")}
        </p>
        <Link
          to="/settings"
          search={{ sec: "account" }}
          className="mt-1 inline-block font-bold text-primary underline"
        >
          {t("اربط الحساب")}
        </Link>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1">
        <button
          type="button"
          aria-label={t("بعدين")}
          className="rounded p-1 text-muted-foreground"
          onClick={() => {
            dismissAsk(userId);
            setShow(false);
          }}
        >
          <X className="size-4" />
        </button>
        <button
          type="button"
          className="whitespace-nowrap text-[10px] font-bold text-muted-foreground underline"
          onClick={() => {
            dismissForever(userId);
            setShow(false);
          }}
        >
          {t("ما تشوفهاش تاني")}
        </button>
      </div>
    </div>
  );
}
