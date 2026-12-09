import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { prettyDay } from "@/components/app/PeriodPicker";
import { storedUserId } from "@/lib/auth-session";
import { FULL_HISTORY_DAYS, warmLinesMirror } from "@/lib/data";
import { readLinesMirror } from "@/lib/offline-cache";
import { t } from "@/lib/i18n";

/**
 * «الكل» is everything this device holds, and on a fresh phone that is not his whole history.
 * A report that prints a number for «الكل» without saying which days it covers is a wrong number
 * in the only place he compares against. So: say where the copy starts, and put the one tap that
 * widens it right there.
 */
export function AllPeriodsNote({ shown }: { shown: boolean }) {
  const [from, setFrom] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    try {
      const m = await readLinesMirror(storedUserId());
      // No mirror at all, or a mirror that starts at the beginning: nothing to warn about.
      setFrom(m && m.fromIso ? m.fromIso.slice(0, 10) : null);
    } catch {
      setFrom(null);
    }
  }, []);

  useEffect(() => {
    if (shown) void read();
  }, [shown, read]);

  if (!shown || !from) return null;

  const downloadAll = async () => {
    const uid = storedUserId();
    if (!uid) return;
    setBusy(true);
    try {
      const ok = await warmLinesMirror(uid, FULL_HISTORY_DAYS, true);
      if (ok) {
        toast.success(t("كل الفواتير نزلت على الموبايل — «الكل» بقى من أول يوم."));
        await read();
      } else {
        toast.error(t("ما نزلتش — جرّب لما الشبكة تبقى أحسن."));
      }
    } catch {
      toast.error(t("ما نزلتش — جرّب لما الشبكة تبقى أحسن."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <span>{t("«الكل» هنا = كل اللي على الموبايل، وبيبدأ من {d}.", { d: prettyDay(from) })}</span>{" "}
      <Button type="button" variant="link" size="sm" className="h-auto px-1 text-xs" disabled={busy} onClick={downloadAll}>
        <Download className="ms-1 h-3 w-3" />
        {busy ? t("بينزل…") : t("نزّل كل الفواتير على الموبايل")}
      </Button>
    </div>
  );
}
