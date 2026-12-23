import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { t } from "@/lib/i18n";
import { useOnlineNow } from "@/lib/offline-status";
import { isNotLoaded } from "@/lib/offline-cache";
import { isLocalOnly } from "@/lib/local-only";
import { screenText } from "@/lib/screen-text";

/**
 * What a list says when the device has nothing saved for it and the server could not answer.
 *
 * The list itself comes back empty in that case so the screen can still open, and an empty list
 * printed as «لا توجد فواتير» is a plain lie: the man reads it as "I made no sales". This says
 * the truth and gives one way forward.
 */
/** سبب الفشل بكلام مقروء، من غير أسماء تقنية. */
function reasonOf(error: unknown, online: boolean): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  /**
   * **«محتاجة نت» مش «مفيش نت»** (١٩ ديسمبر ٢٠٢٦): `NeedsConnectionError` بتتقال كمان لما الجهاز
   * متصل والطلب ما ردّش — فالشاشة كانت بتقول للواحد إن النت مقطوع وهو متصل، فيروح يصلّح شبكة سليمة.
   * متصل ⇒ «البيانات لسه ما نزلتش على الموبايل»، أوفلاين ⇒ «مفيش اتصال بالنت».
   */
  if (/needs connection|needs-connection/i.test(text)) {
    return online ? t("البيانات لسه ما نزلتش على الموبايل") : t("مفيش اتصال بالنت");
  }
  if (/timeout|deadline|aborted/i.test(text)) return t("السيرفر ما ردّش في الوقت — الشبكة بطيئة");
  if (/permission|denied|42501|403/i.test(text)) return t("السيرفر رفض القراءة (صلاحيات)");
  if (/relation|does not exist|42P01|404/i.test(text)) return t("الجدول مش موجود على السيرفر");
  // **آخر سطر ما يطبعش النص الخام** (٢٣ ديسمبر ٢٠٢٦): كان بيرجّع `text.slice(0, 120)` زي ما هو،
  // فأي رسالة إنجليزي من السيرفر كانت بتظهر تحت «مفيش حاجة نزلت».
  return screenText(text, t("سبب غير معروف"));
}

export function NotLoadedState({ what, queryKey }: { what: string; queryKey?: string[] }) {
  /**
   * **مفيش «ما نزلتش» على جهاز صاحبه** (٢٣ ديسمبر ٢٠٢٦): في الوضع المحلي الجهاز هو المصدر — القايمة
   * الفاضية معناها «مفيش»، مش «لسه ما نزلتش». الرسالة كانت بتقول لصاحب المحل إن برنامجه ناقص.
   */
  if (isLocalOnly()) return null;
  const qc = useQueryClient();
  const online = useOnlineNow();
  const [busy, setBusy] = useState(false);
  // سبب آخر محاولة، مكتوب على الشاشة. «مفيش حاجة اتنزلت» من غير سبب بيسيب المستخدم يخبط في نفس
  // الحيطة: مينا دوس «حمّلها دلوقتي» وما نزلش حاجة وما شافش أي رسالة (15 ديسمبر 2026).
  const [reason, setReason] = useState<string | null>(null);
  const retry = async () => {
    setBusy(true);
    setReason(null);
    try {
      // ممنوع نسكت: المحاولة ممكن تفضل شغالة دقايق على شبكة بطيئة (قوايم من غير مهلة)، فبنقول
      // «بيحاول» على طول، وبنستنى ٢٠ ثانية بالكتير وبعدها بنقول الشبكة بطيئة والمحاولة مكمّلة.
      const attempt = qc.invalidateQueries(queryKey ? { queryKey } : undefined);
      const capped = await Promise.race([
        attempt.then(() => "done" as const),
        new Promise<"slow">((r) => setTimeout(() => r("slow"), 20000)),
      ]);
      if (capped === "slow") {
        setReason(t("الشبكة بطيئة — المحاولة لسه شغالة في الخلفية"));
        return;
      }
      // النتيجة بتتقري من الكاش بعد المحاولة: invalidation مش بترجّع الأخطاء في النسخة دي.
      // القراءة اللي بترجع فاضية من غير خطأ بتسجّل القايمة «مش متحمّلة»: ده الفشل اللي المستخدم
      // لازم يشوف سببه، مش نفس الرسالة تاني.
      if (queryKey && isNotLoaded(String(queryKey[0]))) {
        setReason(
          online
            ? t("المحاولة خلصت من غير ما القايمة توصل — السيرفر ما ردّش أو الشبكة قطعت في النص")
            : t("مفيش اتصال بالنت"),
        );
      }
      const queries = qc.getQueryCache().findAll(queryKey ? { queryKey } : undefined);
      const failed = queries.find((q) => q.state.error);
      if (failed) setReason(reasonOf(failed.state.error, online));
      else if (queries.length === 0) setReason(t("مفيش طلب اتبعت — القايمة دي مش مربوطة بقراءة"));
      else if (queries.every((q) => q.state.data === undefined)) setReason(t("السيرفر رجّع قايمة فاضية"));
    } catch (e) {
      setReason(reasonOf(e, online));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      role="status"
      className="my-3 rounded-xl border border-dashed border-warning/60 bg-warning/10 p-4 text-center"
    >
      <WifiOff className="mx-auto mb-1.5 size-5 text-warning-deep" />
      <p className="text-sm font-bold text-warning-deep">
        {t("{what} لسه مش متحمّلة على الموبايل", { what })}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("محتاجة نت مرة واحدة عشان تنزل، وبعد كده بتفتح من غير نت.")}
      </p>
      {busy && (
        <p className="mt-2 text-[11px] font-semibold text-primary">
          {t("بيحاول ينزّل {what}…", { what })}
        </p>
      )}
      {reason && (
        <p className="mt-2 rounded-lg bg-destructive/10 px-2 py-1.5 text-[11px] font-semibold text-destructive-deep">
          {t("آخر محاولة فشلت: {reason}", { reason })}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="mt-2.5 gap-1.5"
        disabled={busy}
        onClick={() => void retry()}
      >
        <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
        {online ? t("حمّلها دلوقتي") : t("لما الشبكة ترجع")}
      </Button>
      {/* The retry above only asks for this one list again. On a slow link that read times out again,
          so the same line carries the download that walks every list with a long deadline. */}
      <DownloadNowButton />
    </div>
  );
}
