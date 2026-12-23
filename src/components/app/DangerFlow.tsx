import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";

/**
 * **مفيش تنفيذ من أول دوسة** (٢٠ ديسمبر ٢٠٢٦، مينا: «خمس تحذيرات قبل المسح»).
 *
 * الشاشة بتمشي على التحذيرات واحد واحد — كل واحد لوحده، مفيش تخطي — وبعد آخر واحد بتطلب كلمة
 * التأكيد مكتوبة بإيد المستخدم. الزرار ما بيتفتحش غير لما الكلمة تكون مطابقة بالحرف.
 *
 * الحارس: `danger-confirm.test.ts` بيرسمها ويتأكد إن `onConfirm` ما بيتنادىش قبل التحذير الخامس
 * وقبل كتابة الكلمة.
 */
export function DangerFlow({
  open,
  onOpenChange,
  title,
  warnings,
  word,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  warnings: string[];
  word: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
}) {
  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) return;
    setStep(0);
    setTyped("");
    setBusy(false);
    setError("");
  }, [open]);

  const total = warnings.length;
  const atWord = step >= total;
  const ready = atWord && typed.trim() === word && !busy;

  const run = async () => {
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (e) {
      // العملية اتوقفت: السبب بيتقال هنا، والشاشة ما بتتقفلش — عشان ما يبانش إنها نجحت.
      setError(userMessage(e, t("ما اتنفذش — السبب مش معروف")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[85vh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        {!atWord && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-muted-foreground">
              {t("تحذير {n} من {m}", { n: String(step + 1), m: String(total) })}
            </p>
            <p className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
              {t(warnings[step] ?? "")}
            </p>
            <Button
              variant="destructive"
              className="w-full"
              onClick={() => setStep((s) => s + 1)}
            >
              {t("فهمت، كمّل")}
            </Button>
            <Button variant="outline" className="w-full" onClick={() => onOpenChange(false)}>
              {t("إلغاء")}
            </Button>
          </div>
        )}

        {atWord && (
          <div className="space-y-3">
            <p className="text-sm font-semibold">
              {t("آخر خطوة: اكتب «{word}» بإيدك عشان التنفيذ يتفتح", { word })}
            </p>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              placeholder={word}
              aria-label={t("كلمة التأكيد")}
              disabled={busy}
            />
            {error && (
              <p className="rounded-xl bg-destructive/10 p-3 text-sm font-semibold text-destructive-deep">
                {error}
              </p>
            )}
            <Button variant="destructive" className="w-full" disabled={!ready} onClick={() => void run()}>
              {busy ? t("لحظة…") : confirmLabel}
            </Button>
            <Button
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {t("إلغاء")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
