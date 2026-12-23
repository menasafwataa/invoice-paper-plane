import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { usePendingWrites } from "@/lib/pending";
import type { QueuedWrite } from "@/lib/write-queue";

/**
 * «فيه حركة السيرفر رفضها» — بانر ثابت، مش توست.
 *
 * (٢٠ ديسمبر ٢٠٢٦) الحركة المرفوضة رفضًا دائمًا بقت تفضل في الطابور ومستنية تدخّل (`refused`)،
 * وما بقتش تتعاد لوحدها. لكن ده معناه إنها تقدر تقعد أيام لو صاحبها ما فتحش شاشة المستندات
 * المعلّقة — ونفس فقدان البيانات بصيغة أهدى. فالشاشة اللي بيشتغل عليها بتقولها.
 *
 * قواعد مقصودة:
 * - **بانر ثابت** في الشاشة (مش توست بيعدّي، ومش مودال بيقفل الشغل).
 * - **مرة واحدة في كل فتحة**: «إخفاء» بيتسجل في الجلسة (module flag) — ما بيفتحش تاني مع كل تنقلة،
 *   ويرجع مع أول فتحة جديدة للبرنامج.
 * - **ما بيعملش أي إعادة محاولة**: بيتكلم بس. المحاولة قرار صاحبه من شاشة المستندات.
 */
let hiddenForSession = false;

/** للحراس: تصفير قرار الإخفاء بين الحالات. */
export function resetRefusedBannerForTests(): void {
  hiddenForSession = false;
}

/** عدد الحركات المرفوضة رفضًا دائمًا — الحساب في مكان واحد. */
export function refusedWriteCount(writes: ReadonlyArray<QueuedWrite>): number {
  return writes.filter((w) => !!w?.refused).length;
}

export function RefusedWritesBanner() {
  // الصفوف المحلية (شركة مستخدم واحد) محفوظة على الجهاز ومش مستنية إرسال: مش بنعدّها هنا.
  const writes = usePendingWrites().filter((w) => !w.local);
  const [hidden, setHidden] = useState(hiddenForSession);
  const count = refusedWriteCount(writes);
  // الحركة اتحلّت (اتمسحت أو اتبعتت بعد «جرّب تاني»): البانر يمشي، والإخفاء ما يتسجلش —
  // عشان لو رجع رفض تاني في نفس الفتحة، البانر يرجع يتكلم.
  useEffect(() => {
    if (count === 0) setHidden(false);
  }, [count]);
  if (count === 0 || hidden) return null;

  return (
    <div
      role="status"
      className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive-deep"
    >
      <span className="flex items-center gap-1.5">
        <AlertTriangle className="size-4 shrink-0" />
        {t("{n} حركة السيرفر رفضها — مستنية تدخّل منك.", { n: String(count) })}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-[11px]"
          onClick={() => window.dispatchEvent(new Event("open-pending-writes"))}
        >
          {t("شوف")}
        </Button>
        <button
          type="button"
          aria-label={t("إخفاء")}
          className="px-1 text-sm leading-none"
          onClick={() => {
            hiddenForSession = true;
            setHidden(true);
          }}
        >
          ×
        </button>
      </span>
    </div>
  );
}
