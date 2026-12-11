import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { markPromptShown, shouldPromptAboutDeviceOnly } from "@/lib/anon-notice";

/**
 * The one fuller moment for a device-only account.
 *
 * The standing reminder is the banner at the top of the page (`KeepAccountBanner`), which he can
 * hide. This is the prompt that is felt once: shown the first time there is real work on the device,
 * never again after that, and it opens the same «اربط الحساب» form that already exists in settings.
 * Nothing here blocks the screen: it is a dialog he can close with «بعدين».
 */
export function AnonymousNotice({
  userId,
  deviceOnly,
  hasDocuments,
}: {
  userId: string;
  deviceOnly: boolean;
  hasDocuments: boolean;
}) {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState(false);

  useEffect(() => {
    if (shouldPromptAboutDeviceOnly({ userId, deviceOnly, hasDocuments })) setPrompt(true);
  }, [userId, deviceOnly, hasDocuments]);

  const openAccount = () => {
    markPromptShown(userId);
    setPrompt(false);
    void navigate({ to: "/settings", search: { sec: "account" } });
  };

  const closePrompt = () => {
    // Felt once, then the banner carries it: dismissing is not the same as asking again tomorrow.
    markPromptShown(userId);
    setPrompt(false);
  };

  if (!deviceOnly) return null;

  return (
    <>
      <Dialog open={prompt} onOpenChange={(open) => (open ? setPrompt(true) : closePrompt())}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("شغلك ده على الجهاز ده لوحده")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm leading-relaxed">
            <p>
              {t(
                "إنت شغال من غير حساب: مفيش بريد ولا كلمة سر. الفواتير والأصناف محفوظة، بس الطريق الوحيد ليهم هو الجلسة اللي على الجهاز ده.",
              )}
            </p>
            <p className="rounded-lg bg-warning/15 px-3 py-2 text-[13px] font-semibold">
              {t(
                "لو مسحت بيانات المتصفح، أو نزّلت البرنامج تاني، أو غيّرت الموبايل — الشغل مش هيتفتح تاني.",
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("اربط بريد إلكتروني: بياناتك وفواتيرك بتفضل زي ما هي، وتقدر تدخل من أي جهاز.")}
            </p>
          </div>
          <div className="mt-4 flex flex-col gap-2">
            <Button className="w-full" onClick={openAccount}>
              {t("اربط الحساب دلوقتي")}
            </Button>
            <Button variant="ghost" className="w-full" onClick={closePrompt}>
              {t("بعدين")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
