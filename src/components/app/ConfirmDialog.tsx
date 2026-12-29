import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { deletePinNeeded } from "@/lib/delete-pin";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { settingsQuery } from "@/lib/data";
import { hashPin } from "@/lib/pin";
import { storedUserId } from "@/lib/auth-session";
import { t } from "@/lib/i18n";

/**
 * Confirmation before a destructive action. When the owner turned on
 * "ask for PIN before deleting", the PIN is checked here before onConfirm runs.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = true,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  const { data: settings } = useQuery(settingsQuery());
  const needPin = deletePinNeeded(settings, !!destructive);
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    if (!open) {
      setPin("");
      setWrong(false);
    }
  }, [open]);

  const confirm = async () => {
    if (needPin && settings) {
      /**
       * **نفس المفتاح اللي القفل بيستخدمه** (٢٥ ديسمبر ٢٠٢٦): القفل (`route.tsx:1393`) بيهش الرقم
       * بـ`user.id` من الجلسة، والتأكيد كان بيهشه بـ`settings.user_id`. لو الاتنين مختلفين (بيحصل في
       * الوضع المحلي)، الرقم الصح بيتقبل في القفل ويترفض في تأكيد الحذف — فالحماية تمنع الحذف خلاص.
       */
      if ((await hashPin(pin, storedUserId() ?? settings.user_id)) !== settings.app_pin_hash) {
        setWrong(true);
        setPin("");
        return;
      }
    }
    onOpenChange(false);
    onConfirm();
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-sm">
        <AlertDialogHeader className="text-start sm:text-start">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {needPin && (
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void confirm();
            }}
          >
            <label className="text-sm font-medium" htmlFor="confirm-pin">{t("اكتب الرقم السري للتأكيد")}</label>
            <Input
              id="confirm-pin"
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                setWrong(false);
              }}
              placeholder="••••"
              className={`text-center tracking-[0.4em] ${wrong ? "border-destructive" : ""}`}
            />
            {wrong && <p className="text-xs text-destructive-deep">{t("الرقم السري غير صحيح")}</p>}
          </form>
        )}
        <AlertDialogFooter className="gap-2 sm:justify-start">
          <Button variant={destructive ? "destructive" : "default"} onClick={() => void confirm()} disabled={needPin && !pin}>
            {confirmLabel ?? t("تأكيد")}
          </Button>
          <AlertDialogCancel>{t("إلغاء")}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
