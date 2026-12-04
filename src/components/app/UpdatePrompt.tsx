import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { openExternal } from "@/lib/native-bridge";
import { checkForUpdate, dismissUpdate, type UpdateInfo } from "@/lib/update-check";
import { t } from "@/lib/i18n";

/**
 * "There is a newer copy" — said once, after the app is up, and never again for the same release.
 *
 * It asks after the first paint on purpose: the check must never stand between the rep and his
 * invoices, and with no connection there is nothing to say at all.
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
    }, 4000);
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

  return (
    <Dialog open onOpenChange={(open) => { if (!open) later(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle>{t("فيه تحديث جديد")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {update.name
            ? t("نزلت نسخة أحدث من البرنامج ({name}). نزّلها وثبّتها فوق النسخة الحالية — بياناتك هتفضل زي ما هي.", { name: update.name })
            : t("نزلت نسخة أحدث من البرنامج. نزّلها وثبّتها فوق النسخة الحالية — بياناتك هتفضل زي ما هي.")}
        </p>
        <div className="mt-2 flex flex-col gap-2">
          <Button size="xl" className="w-full" onClick={() => { openExternal(update.url); later(); }}>
            <Download /> {t("نزّل التحديث")}
          </Button>
          <Button variant="outline" className="w-full" onClick={later}>{t("لاحقاً")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
