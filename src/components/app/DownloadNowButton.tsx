import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { CloudDownload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { arabicCount } from "@/lib/format";
import { toast } from "sonner";
import { useOnlineNow } from "@/lib/offline-status";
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
  if (warm.running) {
    const pct = warm.total > 0 ? Math.round((warm.done / warm.total) * 100) : 0;
    return (
      <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
        {t("بينزل")} {warm.label ? `— ${t(warm.label)}` : ""} ({pct}%)
        {warm.detail ? <span className="ms-1 font-normal text-muted-foreground">{warm.detail}</span> : null}
      </span>
    );
  }
  const failed = warm.failedLabels.length > 0 && !warm.running;
  // التفاصيل اللي بتتبعت للدعم: أرقام الخطوات وأسماء القوايم ونص السيرفر الخام — مش على الشاشة.
  const failedSteps = warm.failedSteps?.length
    ? warm.failedSteps.map((f) => `الخطوة ${f.n} — ${f.label}`)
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
        <button
          type="button"
          title={failedDetail}
          onClick={() => {
            void navigator.clipboard
              .writeText(failedDetail)
              .then(() => toast.success(t("الأسباب اتنسخت — ابعتها للدعم")))
              .catch(() => toast.error(t("مش قادر أنسخ — جرّب تاني")));
          }}
          className="mb-1 rounded-lg bg-destructive/10 px-2 py-1 text-start text-[11px] font-semibold text-destructive-deep"
        >
          {t("{n} حاجات لسه ما اترفعتش — اضغط تشوفها", {
            n: arabicCount(failedCount, "حاجة", "حاجتين", "حاجات"),
          })}
        </button>
      )}
    <Button
      size="sm"
      variant="outline"
      className="mt-1 h-7 gap-1 px-2 text-[11px]"
      disabled={!online}
      onClick={() => void startWarmUp(qc, user.id, { force: true })}
    >
      <CloudDownload className="size-3.5" />
      {what ? t("نزّل {what} دلوقتي", { what }) : t("نزّل دلوقتي")}
    </Button>
    </span>
  );
}
