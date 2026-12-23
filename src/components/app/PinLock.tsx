import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clearPinFailures, hashPin, pinWaitLeft, recordPinFailure } from "@/lib/pin";
import { t } from "@/lib/i18n";


export function PinLock({ pinHash, userId, onUnlock, onSignOut }: { pinHash: string; userId: string; onUnlock: () => void; onSignOut: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);
  // العداد في التخزين مش في المكوّن: قفل البرنامج وفتحه تاني كان بيصفّر المحاولات.
  const [waitLeft, setWaitLeft] = useState(() => pinWaitLeft(userId));

  useEffect(() => {
    if (waitLeft <= 0) return;
    const id = setTimeout(() => setWaitLeft((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [waitLeft]);

  const tryUnlock = async () => {
    if (waitLeft > 0) return;
    if ((await hashPin(pin, userId)) === pinHash) {
      clearPinFailures(userId);
      return onUnlock();
    }
    setError(true);
    setPin("");
    const guard = recordPinFailure(userId);
    setWaitLeft(guard.until > Date.now() ? Math.ceil((guard.until - Date.now()) / 1000) : 0);
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-background p-6">
      <div className="grid size-16 place-items-center rounded-2xl bg-primary-soft text-primary-deep">
        <Lock className="size-8" />
      </div>
      <h1 className="mt-4 text-2xl font-bold">{t("البرنامج مقفل")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("اكتب الرقم السري للمتابعة")}</p>
      <form
        className="mt-6 flex w-full max-w-[220px] flex-col items-center gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void tryUnlock();
        }}
      >
        <input
          autoFocus
          type="password"
          inputMode="numeric"
          value={pin}
          disabled={waitLeft > 0}
          onChange={(e) => {
            setPin(e.target.value);
            setError(false);
          }}
          placeholder="••••"
          aria-label={t("الرقم السري")}
          className={`h-12 w-full rounded-xl border bg-card text-center text-xl tracking-[0.5em] outline-none focus:ring-2 focus:ring-ring/30 ${error ? "border-destructive" : "border-input"}`}
        />
        {waitLeft > 0 ? (
          <p className="text-center text-xs text-destructive-deep">{t("محاولات خاطئة كثيرة. انتظر {s} ثانية", { s: waitLeft })}</p>
        ) : (
          error && <p className="text-xs text-destructive-deep">{t("الرقم السري غير صحيح")}</p>
        )}
        <Button type="submit" size="xl" className="w-full" disabled={waitLeft > 0}>{t("فتح")}</Button>
      </form>
      <button type="button" onClick={onSignOut} className="mt-8 text-xs text-muted-foreground underline">
        {t("تسجيل الخروج")}
      </button>
    </div>
  );
}
