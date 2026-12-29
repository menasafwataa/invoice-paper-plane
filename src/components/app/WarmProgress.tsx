import { RefreshCw } from "lucide-react";
import { useWarmState } from "@/lib/warmup";
import { t } from "@/lib/i18n";
import { noticeFadeClass, useTransientNotice } from "@/components/app/TransientNotice";

/**
 * A slim line while the device fills itself, instead of a screen that blocks on it.
 *
 * The first download is real work, but it is not a reason to hold a list behind a bare spinner:
 * the list paints from whatever is already here, and this says what is still coming.
 */
export function WarmProgress() {
  const warm = useWarmState();
  /**
   * **الشريط ما يفضلش على الشاشة** (مينا ١٠ ديسمبر، و٢٩ ديسمبر في سكرين شوت): «خليها تظهر لمدة
   * ثانيتين وتختفي». الشريط ده كان بيفضل ظاهر **طول التحميل** — دقايق — فوق كل شاشة. دلوقتي بيظهر
   * ثانيتين لما التحميل يبدأ، ويختفي، ويرجع بس لو التحميل بدأ من جديد بعد ما وقف.
   */
  const { shown, fading } = useTransientNotice(!!warm.running);
  if (!shown) return null;
  // نفس الرقم اللي الكارت بيعرضه. قبل كده الشريط كان بيعد الخطوة اللي شغّالة (done + 1) والكارت
  // بيعد اللي خلص (done)، فالاتنين كانوا يظهروا 26 و25 في نفس اللحظة — وده اللي مينا شافه.
  const step = Math.min(warm.done, warm.total);
  return (
    <div role="status" className={`mb-2 flex items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-[11px] text-muted-foreground ${noticeFadeClass(fading)}`}>
      <RefreshCw className="size-3 shrink-0 animate-spin" />
      <span className="font-semibold">{t("بيانات الموبايل: {n} من {m}", { n: step, m: warm.total })}</span>
      {warm.label ? <span className="truncate">— {t(warm.label)}</span> : null}
      {warm.detail ? <span className="truncate text-muted-foreground">· {warm.detail}</span> : null}
    </div>
  );
}
