import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * سؤال جوه البرنامج بدل `window.confirm`.
 *
 * في الـAPK (Capacitor WebView) مفيش `onJsConfirm` متنفّذ، فـ`window.confirm` بترجع `false` فورًا
 * من غير أي نافذة تظهر — يعني كل سؤال في البرنامج كان بيترد عليه «لأ» في السكوت: فاتورة بسعر صفر
 * أو كمية أكبر من المتوفر أو تجاوز حد ائتمان كانت بترفض تتحفظ، والطباعة ما بتحصلش، والحذف ما بيحصلش
 * (بلاغ مينا، ١٨ ديسمبر).
 *
 * المنطق ما اتغيّرش: نفس الأسئلة ونفس القرار — بس الحوار بقى من مكوّنات البرنامج، JS بس، وبيرجع
 * Promise فالتنفيذ بيستنى الإجابة.
 */
export interface ConfirmOptions {
  message: string;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** إجراء خطير (حذف/إلغاء): الزرار الأحمر. */
  danger?: boolean;
}

interface PendingQuestion extends ConfirmOptions {
  resolve: (answer: boolean) => void;
}

let ask: ((q: PendingQuestion) => void) | null = null;

/** بيسأل سؤال ويرجع الإجابة. التنفيذ بيستنى لحد ما المستخدم يختار. */
export function askConfirm(options: string | ConfirmOptions): Promise<boolean> {
  const opts = typeof options === "string" ? { message: options } : options;
  return new Promise<boolean>((resolve) => {
    if (!ask) {
      // مفيش حوار مركّب: الأمان إننا ما ننفّذش حاجة من غير سؤال.
      resolve(false);
      return;
    }
    ask({ ...opts, resolve });
  });
}

/** الحوار نفسه — بيتركّب مرة واحدة في الـroute. */
export function ConfirmHost() {
  const [q, setQ] = useState<PendingQuestion | null>(null);

  useEffect(() => {
    ask = (next) => setQ(next);
    return () => {
      ask = null;
    };
  }, []);

  const answer = (value: boolean) => {
    q?.resolve(value);
    setQ(null);
  };

  return (
    <Dialog open={!!q} onOpenChange={(open) => { if (!open) answer(false); }}>
      {/*
        **السؤال لازم يبان فوق أي نافذة** (٢٠ ديسمبر ٢٠٢٦، مينا: «بدوس حفظ مش راضي يحفظ» ولا رسالة).
        الحفظ بيسأل («الاسم مش في القايمة، أضيفه؟» · «سعر صفر، أحفظ؟») والحوار كان بيطلع بنفس
        `z-50` بتاع نافذة الدفع، فبيدخل تحتها — الشاشة تبان ساكتة تمامًا: مفيش حفظ ومفيش سؤال.
      */}
      <DialogContent className="z-[70] max-w-md">
        <DialogHeader>
          <DialogTitle>{q?.title ?? t("تأكيد")}</DialogTitle>
        </DialogHeader>
        <p className="whitespace-pre-line text-sm leading-relaxed">{q?.message}</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={() => answer(false)}>
            {q?.cancelLabel ?? t("رجوع")}
          </Button>
          <Button variant={q?.danger ? "destructive" : "default"} onClick={() => answer(true)}>
            {q?.confirmLabel ?? t("تمام")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
