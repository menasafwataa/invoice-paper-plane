import { useEffect, useState } from "react";
import { arabicCount } from "@/lib/format";
import { useSignOut } from "@/hooks/use-sign-out";
import { activeSessionState, claimIfNobodyYet, setKicked } from "@/lib/active-session";
import { isOnline } from "@/lib/offline-errors";
import { readQueue } from "@/lib/offline-queue";
import { readWrites } from "@/lib/write-queue";
import { supabase } from "@/integrations/supabase/client";
import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";

/**
 * بيراقب جلسة الحساب: لو جهاز تاني سجّل دخول، الجهاز ده يسجّل خروج ويقول للمستخدم السبب.
 *
 * كل الفحص بيقف عند أول علامة شك: مفيش شبكة يعني مفيش فحص، وفشل القراءة معناه "مش عارف" مش "اتطردت".
 * كده الجهاز اللي شغال من غير نت بيفضل شغال على بياناته المحفوظة زي ما هو.
 */
export function ActiveSessionGuard() {
  const signOut = useSignOut();
  /** عدد المستندات اللي لسه ما اترفعتش — الطرد بيستنى لحد ما ترفع. */
  const [pending, setPending] = useState(0);

  useEffect(() => {
    let stopped = false;
    let running = false;

    const tick = async () => {
      if (stopped || running || !isOnline()) return;
      running = true;
      try {
        const state = await activeSessionState();
        if (state !== "other" || stopped) return;
        // **الطرد قبل رفع الطابور = ضياع مستندات**: مندوب عنده ٥ فواتير لسه ما اترفعتش، فتح البرنامج
        // على موبايل تاني → الموبايل الأول بيتطرد والطابور يفضل في `localStorage` ومحدش هيرفعه،
        // والورق بتاعها مطبوع ومسلّم. بنمنع الطرد ونقول له، والطرد يتم أول ما الطابور يفضى.
        const uid = (await supabase.auth.getSession()).data.session?.user.id ?? null;
        const waiting = uid ? readQueue(uid).length + readWrites(uid).length : 0;
        if (waiting > 0) {
          setPending(waiting);
          return;
        }
        stopped = true;
        setKicked(true);
        await signOut();
      } finally {
        running = false;
      }
    };

    // لو الصف لسه مش موجود (أول تشغيل بعد التحديث) الجهاز ده يستولي عليه، من غير ما يطرد حد.
    void claimIfNobodyYet();
    void tick();

    const timer = window.setInterval(() => void tick(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // signOut ثابت الهوية من الهوك، مش محتاج يعيد تركيب المؤقّت
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // **الجهاز المحلي مالوش «فتح على جهاز تاني»** (٢٣ ديسمبر ٢٠٢٦): مفيش جلسة على سيرفر تنتهي،
  // فشريط «مستند لسه ما اترفعش» بيوعد بحاجة مش موجودة في وضع مالوش رفع أصلًا.
  if (isLocalOnly()) return null;

  if (pending > 0) {
    return (
      <div className="fixed inset-x-2 bottom-2 z-50 rounded-xl border border-warning/60 bg-warning/10 p-3 text-center shadow-card" role="alert">
        <p className="text-sm font-bold text-warning-deep">
          {t("فيه {n} مستند لسه ما اترفعش", { n: arabicCount(pending, "مستند", "مستندين", "مستندات") })}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {t("الحساب اتفتح على جهاز تاني، بس مش هنسجّل خروج قبل ما المستندات دي توصل — سيب النت شغال شوية.")}
        </p>
      </div>
    );
  }
  return null;
}
