import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hashPin } from "@/lib/pin";

export function PinLock({ pinHash, userId, onUnlock, onSignOut }: { pinHash: string; userId: string; onUnlock: () => void; onSignOut: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);

  const tryUnlock = async () => {
    if ((await hashPin(pin, userId)) === pinHash) onUnlock();
    else {
      setError(true);
      setPin("");
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-background p-6">
      <div className="grid size-16 place-items-center rounded-2xl bg-primary-soft text-primary">
        <Lock className="size-8" />
      </div>
      <h1 className="mt-4 text-2xl font-bold">البرنامج مقفل</h1>
      <p className="mt-1 text-sm text-muted-foreground">اكتب الرقم السري للمتابعة</p>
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
          onChange={(e) => {
            setPin(e.target.value);
            setError(false);
          }}
          placeholder="••••"
          aria-label="الرقم السري"
          className={`h-12 w-full rounded-xl border bg-card text-center text-xl tracking-[0.5em] outline-none focus:ring-2 focus:ring-ring/30 ${error ? "border-destructive" : "border-input"}`}
        />
        {error && <p className="text-xs text-destructive">الرقم السري غير صحيح</p>}
        <Button type="submit" size="xl" className="w-full">فتح</Button>
      </form>
      <button type="button" onClick={onSignOut} className="mt-8 text-xs text-muted-foreground underline">
        تسجيل الخروج
      </button>
    </div>
  );
}
