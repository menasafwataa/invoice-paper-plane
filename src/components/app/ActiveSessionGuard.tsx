import { useEffect } from "react";
import { useSignOut } from "@/hooks/use-sign-out";
import { activeSessionState, claimIfNobodyYet, setKicked } from "@/lib/active-session";
import { isOnline } from "@/lib/offline-errors";

/**
 * بيراقب جلسة الحساب: لو جهاز تاني سجّل دخول، الجهاز ده يسجّل خروج ويقول للمستخدم السبب.
 *
 * كل الفحص بيقف عند أول علامة شك: مفيش شبكة يعني مفيش فحص، وفشل القراءة معناه "مش عارف" مش "اتطردت".
 * كده الجهاز اللي شغال من غير نت بيفضل شغال على بياناته المحفوظة زي ما هو.
 */
export function ActiveSessionGuard() {
  const signOut = useSignOut();

  useEffect(() => {
    let stopped = false;
    let running = false;

    const tick = async () => {
      if (stopped || running || !isOnline()) return;
      running = true;
      try {
        const state = await activeSessionState();
        if (state !== "other" || stopped) return;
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

  return null;
}
