import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldAlert, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { t } from "@/lib/i18n";
import { dismissForever, isDismissedForever, noteFirstOpen, readDismissed, shouldAskForContact } from "@/lib/keep-account";

/**
 * تنبيه حفظ الحساب: بعد أسبوع من أول استخدام، ولو لسه مفيش بريد ولا رقم مربوط، بيقول للمستخدم إن
 * شغله على الجهاز ده بس ويوريه مكان الربط. مابيمنعش أي شغل، وبيتقفل بزر واحد، ويرجع تاني بعد كام يوم.
 */
export function KeepAccountBanner({ userId, hasDocuments = false }: { userId: string; hasDocuments?: boolean }) {
  const [show, setShow] = useState(false);
  // ٢٣ ديسمبر ٢٠٢٦: البانر كان بيتكرر في كل شاشة وياخد ٣ سطور من فوق. بقى **سطر واحد**،
  // وبيظهر **مرة واحدة في الجلسة** — أول شاشة بس.
  const SESSION_KEY = "keep-account-banner-shown";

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
      const ask = shouldAskForContact({
        now: Date.now(),
        firstOpenAt,
        dismissedAt: readDismissed(userId),
        hasContact,
        hasDocuments,
        neverAsk: false,
      });
      let alreadyThisSession = false;
      try {
        alreadyThisSession = sessionStorage.getItem(SESSION_KEY) === "1";
      } catch {
        /* private mode: مفيش تذكّر، والبانر يظهر عادي */
      }
      if (ask && !alreadyThisSession) {
        try {
          sessionStorage.setItem(SESSION_KEY, "1");
        } catch {
          /* private mode */
        }
      }
      setShow(ask && !alreadyThisSession);
    })();
    return () => {
      alive = false;
    };
  }, [userId, hasDocuments]);

  if (!show) return null;

  return (
    <div className="relative z-0 mb-1.5 flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1 text-xs">
      <ShieldAlert className="size-3.5 shrink-0 text-warning-deep" />
      {/**
        * **الشريط ده للنسخة الاحتياطية بس** (٢٩ ديسمبر ٢٠٢٦، الوالد: «بياناتك محفوظة على الجهاز ده»
        * كانت مكتوبة مرتين على الرئيسية). السطر الثابت بقى `.saved-bar` تحت الهيدر، فالشريط ده
        * بيسيب العلامة والزرار بس — مفيش جملة مكررة.
        */}
      <span className="min-w-0 flex-1 truncate font-semibold">{t("خد نسخة احتياطية")}</span>
      {/* **مش «اربط الحساب»** (٢٣ ديسمبر ٢٠٢٦): البرنامج local-only بقرار مينا، والشريط كان بيدفعه
          يربط حساب. اللي محتاجه فعلاً نسخة احتياطية. الربط موجود في الإعدادات لمين عايز فروع. */}
      <Link to="/backup" className="shrink-0 font-bold text-primary underline">
        {t("نسخة احتياطية")}
      </Link>
      <button
        type="button"
        aria-label={t("ما تشوفهاش تاني")}
        className="tap-32 -my-1 shrink-0 rounded text-muted-foreground"
        onClick={() => {
          dismissForever(userId);
          setShow(false);
        }}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
