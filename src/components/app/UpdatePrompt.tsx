import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { openExternal } from "@/lib/native-bridge";
import { checkForUpdate, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
import { t } from "@/lib/i18n";

/**
 * "There is a newer copy" — a modal that waits for him, and only for him.
 *
 * This screen used to be a dialog that closed itself: it lost focus, or he touched the page behind it,
 * and it was gone before his finger reached the button. Nothing here closes on its own. No timer, no
 * outside tap, no Escape, no redraw: it stays in front of the app until he taps "نزّل التحديث" or
 * "لاحقاً", and those are the only two ways out.
 *
 * "لاحقاً" is remembered for this session only (sessionStorage): the next launch asks again, because a
 * phone that is a version behind should keep hearing it until it updates.
 *
 * The check itself runs after the first paint: it must never stand between the rep and his invoices,
 * and with no connection there is simply nothing to say.
 */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      void checkForUpdate()
        .then((found) => {
          if (alive && found) setUpdate(found);
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  if (!update) return null;

  const later = () => {
    dismissUpdate(update.build);
    setUpdate(null);
  };

  const install = () => {
    openExternal(update.url);
    dismissUpdate(update.build);
    setUpdate(null);
  };

  return (
    <Dialog open>
      <DialogContent
        dir="rtl"
        // The two buttons are the only way out. A tap on the page behind, a lost focus or the back
        // key must not take this away from him.
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="w-[calc(100%-2rem)] max-w-[23.5rem] gap-4 rounded-2xl border-0 p-5 shadow-xl [&>button]:hidden"
      >
        <div className="flex items-start justify-between gap-2">
          <DialogTitle className="pt-1 text-start text-lg font-extrabold leading-7">
            {t("فيه تحديث جديد")}
          </DialogTitle>
          <button
            type="button"
            onClick={later}
            aria-label={t("لاحقاً")}
            className="-me-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-muted"
          >
            <X className="size-5" />
          </button>
        </div>

        <DialogDescription className="text-start text-[15px] leading-7 text-muted-foreground text-pretty">
          {t("نزلت نسخة أحدث من البرنامج (المندوب 1.0). نزّلها وثبتها فوق النسخة الحالية — بياناتك هتفضل زي ما هي.")}
        </DialogDescription>

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={install}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground active:opacity-90"
          >
            <Download className="size-5" />
            {t("نزّل التحديث")}
          </button>
          <button
            type="button"
            onClick={later}
            className="h-12 w-full rounded-xl border border-border bg-background text-base font-semibold text-foreground active:bg-muted"
          >
            {t("لاحقاً")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
