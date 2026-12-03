import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CloudDownload, CloudUpload, Loader2, RefreshCw } from "lucide-react";
import { listBackups, previewRestore, restoreBackup, uploadBackup } from "@/lib/backup.functions";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

import { t } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/backup")({
  head: () => ({
    meta: [
      { title: "النسخ الاحتياطي — المندوب" },
      { name: "description", content: "رفع نسخة احتياطية من بياناتك إلى جوجل درايف واسترجاعها في أي وقت." },
      { property: "og:title", content: "النسخ الاحتياطي — المندوب" },
      { property: "og:description", content: "نسخ احتياطي واسترجاع عبر جوجل درايف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BackupPage,
});

interface BackupFile { id: string; name: string; createdTime: string; size: number }
const DAY = 24 * 60 * 60 * 1000;

function BackupPage() {
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const upload = useServerFn(uploadBackup);
  const list = useServerFn(listBackups);
  const restore = useServerFn(restoreBackup);
  const preview = useServerFn(previewRestore);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ incoming: Record<string, number>; current: Record<string, number> } | null>(null);
  const autoKey = `auto-backup:${user.id}`;
  const lastKey = `last-backup:${user.id}`;
  const [auto, setAuto] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [busy, setBusy] = useState<"upload" | "list" | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmFile, setConfirmFile] = useState<BackupFile | null>(null);
  const autoRan = useRef(false);

  const refresh = useCallback(async (quiet = false) => {
    setBusy("list");
    try {
      const f = await list();
      setFiles(f);
      if (!quiet && f.length === 0) toast(t("لا توجد نسخ احتياطية في جوجل درايف بعد"));
    } catch {
      if (!quiet) toast.error(t("تعذر جلب قائمة النسخ. تأكد من الاتصال."));
    } finally {
      setBusy(null);
    }
  }, [list]);

  const runBackup = useCallback(async (silent: boolean) => {
    setBusy("upload");
    try {
      await upload();
      const now = new Date().toISOString();
      localStorage.setItem(lastKey, now);
      setLast(now);
      if (!silent) toast.success(t("تم رفع نسخة احتياطية إلى جوجل درايف"));
      await refresh(true);
      return true;
    } catch {
      if (!silent) toast.error(t("تعذر إنشاء النسخة الاحتياطية. تحقق من الاتصال."));
      return false;
    } finally {
      setBusy(null);
    }
  }, [upload, lastKey, refresh]);

  useEffect(() => {
    const isAuto = localStorage.getItem(autoKey) === "1";
    const lastAt = localStorage.getItem(lastKey);
    setAuto(isAuto);
    setLast(lastAt);
    void refresh(true);
    if (isAuto && !autoRan.current && (!lastAt || Date.now() - new Date(lastAt).getTime() > DAY)) {
      autoRan.current = true;
      void runBackup(true);
    }
  }, [autoKey, lastKey, refresh, runBackup]);

  const toggleAuto = async (v: boolean) => {
    setAuto(v);
    localStorage.setItem(autoKey, v ? "1" : "0");
    if (v && (await runBackup(true))) toast.success(t("سيتم رفع نسخة تلقائية مرة يومياً عند فتح هذه الشاشة"));
  };

  // Step one: read the copy and show what it holds against what is there now. Nothing is changed.
  const startRestore = async (file: BackupFile) => {
    setPreviewing(file.id);
    try {
      setCounts(await preview({ data: { fileId: file.id } }));
      setConfirmFile(file);
    } catch {
      toast.error(t("تعذر قراءة النسخة. تأكد من الاتصال وصحة ملف النسخة."));
    } finally {
      setPreviewing(null);
    }
  };

  const doRestore = async (file: BackupFile) => {
    setRestoringId(file.id);
    try {
      const r = await restore({ data: { fileId: file.id } });
      await qc.invalidateQueries();
      toast.success(t("تم استرجاع البيانات بنجاح ({restored} سجل)", { restored: r.restored }));
    } catch {
      toast.error(t("تعذر استرجاع النسخة. تأكد من الاتصال وصحة ملف النسخة."));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div>
      <PageHeader back title={t("النسخ الاحتياطي")} subtitle={t("جوجل درايف")} />
      <div className="rounded-xl border border-border bg-card p-4 shadow-card">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <p className="font-bold">{t("نسخ احتياطي تلقائي")}</p>
            <p className="text-xs text-muted-foreground">{t("رفع نسخة تلقائية مرة يومياً عند فتح هذه الشاشة")}</p>
          </div>
          <Switch checked={auto} onCheckedChange={toggleAuto} aria-label={t("نسخ احتياطي تلقائي")} />
        </div>
        {last && <p className="mt-2 text-xs text-muted-foreground">{t("آخر نسخة من هذا الجهاز:")} {formatDateTime(new Date(last).toISOString())}</p>}
      </div>

      <Button size="xl" className="mt-3 w-full" onClick={() => runBackup(false)} disabled={busy !== null}>
        {busy === "upload" ? <Loader2 className="animate-spin" /> : <CloudUpload />}  {t("رفع نسخة الآن")}
      </Button>
      <Button variant="outline" className="mt-2 w-full" onClick={() => refresh(false)} disabled={busy !== null}>
        <RefreshCw className={busy === "list" ? "animate-spin" : ""} />  {t("تحديث قائمة النسخ")}
      </Button>

      <p className="mt-3 rounded-xl bg-warning-soft p-3 text-xs text-accent-foreground">
        
        {t("نصيحة: ارفع نسخة جديدة قبل استرجاع نسخة قديمة حتى لا تفقد بياناتك الأخيرة.")}
      </p>

      <h2 className="mt-4 mb-2 font-bold">{t("النسخ المتاحة للاسترجاع")}</h2>
      <div className="space-y-2">
        {files?.map((f) => (
          <div key={f.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{formatDateTime(f.createdTime)}</p>
              <p className="truncate text-[11px] text-muted-foreground" dir="ltr">{f.name}</p>
            </div>
            <Button variant="info" size="sm" onClick={() => void startRestore(f)} disabled={restoringId !== null || previewing !== null}>
              {restoringId === f.id || previewing === f.id ? <Loader2 className="animate-spin" /> : <CloudDownload />}  {t("استرجاع")}
            </Button>
          </div>
        ))}
        {files && files.length === 0 && <EmptyState>{t("لا توجد نسخ بعد — اضغط «رفع نسخة الآن»")}</EmptyState>}
        {!files && busy === "list" && <EmptyState>{t("جارٍ التحميل...")}</EmptyState>}
      </div>

      <ConfirmDialog
        open={!!confirmFile}
        onOpenChange={(o) => { if (!o) { setConfirmFile(null); setCounts(null); } }}
        title={t("استرجاع نسخة")}
        description={
          <div className="space-y-2 text-start">
            <p>{t("سيتم استبدال البيانات الحالية ببيانات نسخة {date}.", { date: confirmFile ? formatDateTime(confirmFile.createdTime) : "" })}</p>
            {counts && (
              <table className="w-full text-xs">
                <thead><tr className="text-muted-foreground"><th className="text-start font-normal"></th><th className="font-normal">{t("الآن")}</th><th className="font-normal">{t("في النسخة")}</th></tr></thead>
                <tbody>
                  {([["products", "الأصناف"], ["customers", "العملاء"], ["suppliers", "الموردين"], ["invoices", "الفواتير"], ["payments", "السندات"], ["expenses", "المصروفات"]] as const).map(([k, label]) => (
                    <tr key={k}><td className="text-start">{t(label)}</td><td className="text-center">{counts.current[k] ?? 0}</td><td className="text-center font-bold">{counts.incoming[k] ?? 0}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="font-bold">{t("هذا الإجراء لا يمكن التراجع عنه. هل أنت متأكد؟")}</p>
          </div>
        }
        confirmLabel={t("استرجاع")}
        onConfirm={() => confirmFile && doRestore(confirmFile)}
      />
    </div>
  );
}
