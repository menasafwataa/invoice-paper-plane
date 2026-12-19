import { t } from "@/lib/i18n";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";

/**
 * «القايمة لسه بتنزّل» — بدل ما شاشة تقول «٠ من ٠ — لا توجد بيانات — أضف أول عميل» وهي لسه بتنزّل.
 *
 * اللي بيقرا الشاشة بيفرق بين «مفيش» و«لسه ما وصلش»: الأول معناه إن البرنامج بايظ أو إن اللي حفظه
 * ضاع. وزرار التنزيل جنبها عشان ما يبقاش الكلام حيطة من غير حل.
 */
export function ListDownloading({ what }: { what: string }) {
  return (
    <div
      role="status"
      className="mt-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3 text-center"
    >
      <p className="text-xs font-bold text-primary">{t("{what} لسه بتنزّل على الموبايل — مش فاضية.", { what })}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        {t("اللي بتحفظه دلوقتي بيبان فوق فورًا، والباقي بيوصل لوحده.")}
      </p>
      <DownloadNowButton what={what} />
    </div>
  );
}
