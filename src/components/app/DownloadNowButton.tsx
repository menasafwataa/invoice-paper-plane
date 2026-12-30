import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { CloudDownload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { arabicCount } from "@/lib/format";
import { toast } from "sonner";
import { useOnlineNow } from "@/lib/offline-status";
import { isLocalOnly } from "@/lib/local-only";
import { startWarmUp, useWarmState } from "@/lib/warmup";

/**
 * «نزّل دلوقتي» beside the line that says a list is not on the phone.
 *
 * The only download button used to live on the home screen, so a rep who met the line «قايمة العملاء
 * لسه مش على الموبايل» inside an invoice had nothing to press: he had to leave the invoice, find the
 * home screen, and find the card there (Mena, 14 December 2026). The walk starts from the first list
 * that is missing and never blocks the screen it is on.
 */
export function DownloadNowButton({ what }: { what?: string }) {
  const qc = useQueryClient();
  const { user } = useRouteContext({ from: "/_authenticated" });
  const online = useOnlineNow();
  const warm = useWarmState();
  /**
   * **الهوك قبل أي `return`** (٢٨ ديسمبر ٢٠٢٦، مراجعة البوابة: شاشة `/parties` بترمي React #300).
   *
   * `useState` كان **بعد** `if (warm.running) return …`: أول رسم (مفيش تنزيل) بينادي كل الهوكس، وأول
   * ما تنزيل يبدأ (`warm.running = true`) بيرجع قبل `useState` — عدد الهوكس يقل، React يرمي «Rendered
   * fewer hooks than expected»، وشاشة العملاء والفلوس تقع على شاشة الخطأ. حصل على تليفون مينا في أول
   * زيارتين واتصلح في التالتة لما التنزيل خلص — وبيحصل على جهاز فاضي كمان.
   */
  const [showFailures, setShowFailures] = useState(false);
  if (warm.running) {
    const pct = warm.total > 0 ? Math.round((warm.done / warm.total) * 100) : 0;
    return (
      <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary">
        {t("بينزل")} {warm.label ? `— ${t(warm.label)}` : ""} ({pct}%)
        {warm.detail ? (
          <span className="ms-1 font-normal text-muted-foreground">{warm.detail}</span>
        ) : null}
      </span>
    );
  }
  /**
   * **«ما نزلتش» مش عدّاد خطوات فشلت** (٢٧ ديسمبر ٢٠٢٦، المراجع: سطر واحد بيقول «٠ لسه ما نزلش» و«١٢
   * قايمة ما نزلتش»، والرقم ١٤ في شاشة و١٢ في شاشة تانية، وكل حاجة على الجهاز).
   *
   * `failedLabels` بيسجّل **خطوات تنزيل فشلت مرة**، ومش بينضّف لما القوايم تكون موجودة فعلًا. في
   * الوضع المحلي مفيش تنزيل أصلًا (الجهاز هو المصدر)، فالسطر ده ما يظهرش خالص: مفيش «ما نزلش» على
   * جهاز صاحبه. وبره الوضع المحلي بيفضل زي ما هو.
   */
  const failed = warm.failedLabels.length > 0 && !warm.running && !isLocalOnly();
  /**
   * **العدّاد كان بيعدّ خطوات، والجملة كانت بتتكلم عن مستندات** (٢٦ ديسمبر ٢٠٢٦): على جهاز فاضي
   * الشاشة قالت «١٧ حاجة حاجات لسه ما اترفعتش» والجهاز فيه صفر مستندات — الرقم عدد **خطوات تنزيل**
   * فشلت، مش مستندات مستنية ترفع. النص بقى يقول «قايمة ما نزلتش» بالعدد الصح.
   */
  // التفاصيل اللي بتتبعت للدعم: أرقام الخطوات وأسماء القوايم ونص السيرفر الخام — مش على الشاشة.
  const failedSteps = warm.failedSteps?.length
    ? warm.failedSteps.map((f) => t("الخطوة {n} — {label}", { n: String(f.n), label: f.label }))
    : warm.failedLabels;
  const failedCount = failedSteps.length;
  const failedDetail = `${failedSteps.join("، ")}${warm.lastError ? `\n${warm.lastError}` : ""}`;
  return (
    <span className="mt-1 inline-flex flex-col items-stretch">
      {/*
        **أرقام الخطوات مش على شاشة المستخدم** (٢٣ ديسمبر ٢٠٢٦): السطر كان بيقول «ما نزلش: الخطوة ٤ —
        العملاء، الخطوة ١٠ — قوايم الأسعار، الخطوة ١٨ — الفريق…» وجنبه نص السيرفر الخام. الظاهر بقى
        عدّاد واحد بالمقصود، والدوس بينسخ التفاصيل كاملة (الخطوات + نص السيرفر) للدعم.
      */}
      {failed && (
        <>
          {/*
            **الدوس بيفتح القايمة، مش بينسخ** (٢٦ ديسمبر ٢٠٢٦): كان بيكتب «الأسباب اتنسخت — ابعتها
            للدعم» من غير ما يقول للمستخدم إيه اللي ما نزلش. دلوقتي بيفتح سطر لكل قايمة، والنسخ
            للدعم بقى زرار جوّه القايمة.
          */}
          <button
            type="button"
            aria-expanded={showFailures}
            onClick={() => setShowFailures((v) => !v)}
            className="mb-1 rounded-lg bg-destructive/10 px-2 py-1 text-start text-xs font-semibold text-destructive-deep"
          >
            {t("{n} ما نزلتش — اضغط تشوفها", {
              n: arabicCount(failedCount, "قايمة", "قايمتين", "قوايم"),
            })}
          </button>
          {showFailures && (
            <ul className="mb-1 space-y-0.5 rounded-lg border border-border bg-card p-2 text-start text-xs text-muted-foreground">
              {failedSteps.map((step) => (
                <li key={step} className="leading-tight">
                  • {step}
                </li>
              ))}
              <li className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(failedDetail)
                      .then(() => toast.success(t("الأسباب اتنسخت — ابعتها للدعم")))
                      .catch(() => toast.error(t("مش قادر أنسخ — جرّب تاني")));
                  }}
                  className="text-xs font-semibold text-primary underline"
                >
                  {t("انسخ التفاصيل للدعم")}
                </button>
              </li>
            </ul>
          )}
        </>
      )}
      <Button
        size="sm"
        variant="outline"
        className="mt-1 h-8 gap-1 px-2 text-xs"
        disabled={!online}
        onClick={() => void startWarmUp(qc, user.id, { force: true })}
      >
        <CloudDownload className="size-3.5" />
        {what ? t("نزّل {what} دلوقتي", { what }) : t("نزّل دلوقتي")}
      </Button>
    </span>
  );
}
