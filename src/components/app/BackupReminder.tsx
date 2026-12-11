import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DatabaseBackup, X } from "lucide-react";
import { backupFile, saveLocalBackup, skippedTablesWarning } from "@/lib/backup";
import { shareOrDownloadFile } from "@/lib/share";
import { t } from "@/lib/i18n";
import { noteBackupTaken, shouldRemindAboutBackup, snoozeBackupReminder } from "@/lib/backup-reminder";

/**
 * تذكير أسبوعي: «خد نسخة من شغلك».
 *
 * نفس مسار النسخة اللي في شاشة النسخ الاحتياطي بالظبط — نفس الملف، نفس الحفظ على الموبايل، ونفس
 * المشاركة/التحميل — عشان ما يبقاش فيه ملفين بشكلين. الزرار واحد، والتذكير نفسه بيتقفل.
 */
export function BackupReminder({ userId, hasDocuments }: { userId: string; hasDocuments: boolean }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setShow(shouldRemindAboutBackup({ userId, now: Date.now(), hasDocuments }));
  }, [userId, hasDocuments]);

  if (!show) return null;

  const takeNow = async () => {
    setBusy(true);
    try {
      const { file, skipped, complete } = await backupFile();
      const warning = skippedTablesWarning(skipped);
      if (warning) toast.warning(warning, { duration: 12_000 });
      if (complete) {
        // The copy on the device first: a share sheet he closes still leaves him a file.
        await saveLocalBackup(file);
        toast.success(t("اتحفظت نسخة على الموبايل: {name}", { name: file.name }), { duration: 8000 });
        noteBackupTaken(userId);
        setShow(false);
      }
      // Then the sheet/download, which is how the file leaves the phone.
      const res = await shareOrDownloadFile(file);
      if (res === "shared" || res === "downloaded") toast.success(t("تم تجهيز النسخة"));
      if (!complete) {
        // Nothing was saved over a complete copy, and the reminder stays: he still has no copy.
        toast.warning(t("مفيش نت كفاية لنسخة كاملة — جرّب تاني لما الشبكة تبقى أحسن."), { duration: 12_000 });
      }
    } catch {
      toast.error(t("تعذر تجهيز النسخة الاحتياطية. تأكد من الاتصال."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-2 rounded-xl border border-primary/40 bg-primary/10 p-2.5 text-[12px] leading-relaxed" role="status">
      <div className="flex items-start gap-2">
        <DatabaseBackup className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="font-bold">{t("خد نسخة من شغلك")}</p>
          <p className="text-muted-foreground">
            {t("عدّى أسبوع. نزّل نسخة على الموبايل تحفظها على درايف أو واتساب، لو الموبايل ضاع أو اتغير.")}
          </p>
          <button
            type="button"
            className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-bold text-primary-foreground disabled:opacity-60"
            disabled={busy}
            onClick={() => void takeNow()}
          >
            <DatabaseBackup className="size-3.5" />
            {busy ? t("بنجهّز…") : t("خد نسخة دلوقتي")}
          </button>
        </div>
        <button
          type="button"
          aria-label={t("بعدين")}
          className="shrink-0 rounded p-1 text-muted-foreground"
          onClick={() => {
            snoozeBackupReminder(userId);
            setShow(false);
          }}
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
