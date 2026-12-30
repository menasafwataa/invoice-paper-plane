import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { COMPANY_ADMIN, deviceAllows } from "@/lib/role-gate";
import { PermissionGate } from "@/components/app/NotAllowed";
import { ChevronLeft, CloudDownload, FileUp, HardDriveDownload, Loader2, Lock, RefreshCw, Share2, Smartphone } from "lucide-react";
import {
  backupFile,
  deviceBackupFile,
  readItemsCoverage,
  invoiceLinesCoverage,
  repBackupFile,
  repOmittedCount,
  type BackupProgress,
  backupTableLabel,
  inspectBackup,
  listCloudBackups,
  listLocalBackups,
  partialBackupWarning,
  previewCountsOrNull,
  readBackupFile,
  readCloudBackup,
  readLocalBackup,
  restoreBackup,
  VoucherCheckUnavailableError,
  restoreFailureReason,
  restoreLineFor,
  foreignCompanyWarning,
  restoreLosses,
  saveLocalBackup,
  skippedTablesWarning,
  type BackupCopy,
  type BackupInspection,
  type RestoreLoss,
  newerThanFile,
  newerFileWarning,
  deviceBackupCoverage,
  tablesText,
  restoreCountLine,
} from "@/lib/backup";
import { backupNumbers } from "@/lib/backup-numbers";
import { isOfflineNow, readOfflineEntry } from "@/lib/offline-cache";
import { syncInvoiceLines, type LinesProgress } from "@/lib/lines-sync";
import { LINES_BEFORE_BACKUP_MS, withinDeadline } from "@/lib/lines-deadline";
import {
  downloadDriveBackup,
  driveConnect,
  driveDisconnect,
  driveFailureText,
  driveStatus,
  listDriveBackups,
  nativeDriveError,
  uploadToDrive,
  type DriveBackup,
  type DriveStatus,
} from "@/lib/drive";
import { shareOrDownloadFile } from "@/lib/share";
import { isPaid } from "@/lib/license";
import { isLocalOnly } from "@/lib/local-only";
import { autoBackupEnabled, runAutoBackup, setAutoBackupEnabled } from "@/lib/auto-backup";
import { restoreToDevice, type LocalRestoreResult } from "@/lib/restore-local";
import {
  clearBackupProgress,
  readBackupProgress,
  readBackupResult,
  writeBackupProgress,
  writeBackupResult,
  backupResultText,
  type BackupProgress as BackupProgressState,
  type BackupResult,
} from "@/lib/backup-progress";
import {
  clearRestoreStarted,
  markRestoreStarted,
  readRestoreProgress,
  readRestoreResult,
  readRestoreStarted,
  restoreProgressText,
  restoreResultText,
  type RestoreProgress,
  type RestoreResult,
  type RestoreStarted,
} from "@/lib/restore-progress";
import { localRestoreLine } from "@/lib/local-restore-line";
import { ProductsRestorePreview } from "@/components/app/ProductsRestorePreview";
import { itemsCoverage, itemsCoverageLine } from "@/lib/restore-items-check";
import { backupReminderState, lastBackupFileLine, markBackupFileSaved, type BackupReminderState } from "@/lib/backup-last-file";
import { lastAutoBackupAt, lastDriveError } from "@/lib/auto-backup";
import { activeCompanyId } from "@/lib/scope";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

import { t } from "@/lib/i18n";
import { isOnline, withDeadline } from "@/lib/offline-errors";
import { formatDateTime } from "@/lib/format";
import { useDenied } from "@/components/app/NotAllowed";
import { logBoundaryError } from "@/lib/boundary-log";
import { dismissLinesReview, visibleLinesReview, type LinesReviewRow } from "@/lib/lines-review";

/**
 * Drive is not wired up yet. Google Sign-In needs an Android OAuth client registered for this
 * package name and the pinned keystore's SHA-1; until that exists every tap on «اربط درايف» ends in a
 * red error the customer cannot do anything about. So the card and the button stay hidden, and the
 * manual copy - which never needed Drive - carries the screen on its own.
 */
// درايف مفعّل: النسخة اللي على نفس الموبايل مش حماية من ضياع الموبايل. الإضافة الأصلية
// (`driveStatus`/`driveConnect`/`driveUpload` في NativePrintPlugin) موجودة، وبتستخدم حساب جوجل
// بتاع صاحب الجهاز نفسه.
const DRIVE_READY = true;

export const Route = createFileRoute("/_authenticated/backup")({
  head: () => ({
    meta: [
      { title: "النسخ الاحتياطي — المندوب" },
      { name: "description", content: "نسخة احتياطية من بياناتك على جهازك أو درايف، واسترجاعها في أي وقت." },
      { property: "og:title", content: "النسخ الاحتياطي — المندوب" },
      { property: "og:description", content: "نسخ احتياطي على جهازك أو درايف واسترجاع في أي وقت." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // بوابة الصلاحية: «النسخ الاحتياطي والاستعادة» مفتاح في شاشة الصلاحيات. مقفول = الشاشة ما
  // بتفتحش وبتقول السبب — مش أزرار مخفية وقايمة فاضية. (الفلتر اللي تحت بيفرّق نسخة المندوب من نسخة الشركة.)
  component: () => (
    <PermissionGate permission="backup">
      <BackupPage />
    </PermissionGate>
  ),
});

const DAY = 24 * 60 * 60 * 1000;

function formatSize(bytes: number): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} ${t("ميجا")}` : `${Math.max(1, Math.round(bytes / 1024))} ${t("كيلو")}`;
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * النسخة الاحتياطية: صلاحية «النسخ الاحتياطي والاستعادة».
 */
function BackupPage() {
  const denied = useDenied("backup", "النسخ الاحتياطي");
  if (denied) return denied;
  return <BackupPageBody />;
}

function BackupPageBody() {
  const { user } = Route.useRouteContext();
  // المندوب بياخد نسخة **من شغله هو** — مش نسخة الشركة الكاملة (أرصدة عملاء تانيين وتكاليف).
  // قرار مينا ١٨ ديسمبر ٢٠٢٦: «نسخة من شغلك انت — مش فيها بيانات الشركة».
  const repScope = !deviceAllows(user?.id ?? null, COMPANY_ADMIN);
  const qc = useQueryClient();
  const driveKey = `last-drive-backup:${user.id}`;
  const driveConnectKey = `drive-connect-error:${user.id}`;
  const paid = isPaid();
  const [auto, setAuto] = useState(false);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [lastDrive, setLastDrive] = useState<string | null>(null);
  /**
   * **قايمة النسخ اللي على درايف** (٣٠ ديسمبر ٢٠٢٦، مينا: «استرجاع بقائمة النسخ من درايف»).
   * `null` = ما اتحمّلتش بعد، `[]` = اتقرأت ومفيش نسخ. ما بتتحمّلش لوحدها: اللي بيفتحها زرار، عشان
   * فتح الشاشة ما يستناش شبكة.
   */
  const [driveCopies, setDriveCopies] = useState<DriveBackup[] | null>(null);
  /** سبب فشل قراءة القايمة — بيتعرض، مش فشل صامت. */
  const [driveListError, setDriveListError] = useState<string | null>(null);
  /** سبب فشل آخر رفع تلقائي على درايف (مسجّل في `auto-backup.ts` وكان ما بيتعرضش). */
  const [driveError, setDriveError] = useState<string | null>(null);
  /**
   * **سبب فشل ربط درايف** (٣٠ ديسمبر ٢٠٢٦). كان `catch` بيلغي السبب ويقول «جرّب تاني»؛ الرقم
   * اللي جوجل بترجعه (١٠ = DEVELOPER_ERROR مثلًا) هو اللي بيقول الإعداد الغلط فين.
   */
  const [driveConnectError, setDriveConnectError] = useState<string | null>(null);
  const [local, setLocal] = useState<BackupCopy[]>([]);
  const [cloud, setCloud] = useState<BackupCopy[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<"share" | "auto" | "list" | "drive" | "driveList" | "server" | "lines" | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  // نتيجة الاسترجاع على الموبايل: بيفضل على الشاشة عشان يقول اللي رجع واللي ناقص.
  const [localRestore, setLocalRestore] = useState<LocalRestoreResult | null>(null);
  const [restoreProgress, setRestoreProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  /** صفوف استرجاع اترفضت لغياب بنودها (٢٨ ديسمبر ٢٠٢٦). */
  const [rejectedRows, setRejectedRows] = useState<LinesReviewRow[]>([]);
  const [confirm, setConfirm] = useState<{ parsed: object; label: string; partial: string | null; company: string | null; newer: string | null } | null>(null);
  /** الفحص فشل: الملف مستني قرار المستخدم — «جرّب تاني» أو «كمّل على مسؤوليتي». */
  const [askNoCheck, setAskNoCheck] = useState<object | null>(null);
  // What the last restore could not bring back. It stays on the screen until he dismisses it: a
  // restore that lost rows must not look like one that worked.
  const [restoreLoss, setRestoreLoss] = useState<RestoreLoss[]>([]);
  const [resume, setResume] = useState<RestoreProgress | null>(null);
  /** آخر استرجاع محفوظ على الجهاز: بيفضل بعد ما التوست يمشي (٢٨ ديسمبر ٢٠٢٦). */
  const [lastRestore, setLastRestore] = useState<RestoreResult | null>(null);
  /** دوسة «استرجاع» بتبان من أول لحظة، مش بعد أول جدول (٢٨ ديسمبر ٢٠٢٦). */
  const [started, setStarted] = useState<RestoreStarted | null>(null);
  /** حالة النسخة الاحتياطية محفوظة: بتفضل لو خرجت من الشاشة ورجعت (٢٨ ديسمبر ٢٠٢٦). */
  const [savedProgress, setSavedProgress] = useState<BackupProgressState | null>(null);
  const [lastBackup, setLastBackup] = useState<BackupResult | null>(null);
  const backupStartedAt = useRef<number>(0);
  /** صفوف كل جدول في النسخة الجارية — مجموعها هو رقم «آخر نسخة». */
  const backupRowsByTable = useRef<Map<string, number>>(new Map());
  const resumeRef = useRef<HTMLInputElement>(null);
  // آخر مرة نزّل ملف نسخة فعلًا (مش نسخة داخلية). رقم بيتقرا من التخزين العادي، وبيتحدث بعد كل تنزيل.
  const [lastFileTick, setLastFileTick] = useState(0);
  const lastFileLine = useMemo(
    () => lastBackupFileLine(user.id, (ms) => formatDateTime(new Date(ms).toISOString())),
    // lastFileTick مش مستخدم جوه الحساب: هو اللي بيخلي السطر يتقرا تاني بعد كل تنزيل.
    [user.id, lastFileTick],
  );
  // التذكير بيتحسب من آخر **تنزيل** (مش مشاركة): أسبوع من غير ملف على الجهاز = تنبيه.
  /**
   * **التذكير الأسبوعي ما يطلعش على جهاز لسه مفتوح** (٢٣ ديسمبر ٢٠٢٦، ٢٩٨): كان بيطلع «عدّى أسبوع»
   * على جهاز عمره دقيقتين لأن آخر تنزيل = «ولا مرة». التذكير معناه «عندك شغل ومفيش نسخة»، مش
   * «لسه ما بدأتش».
   */
  /**
   * **جهاز جديد ≠ «عدّى أسبوع»** (٢٦ ديسمبر ٢٠٢٦، مراجعة على نفس الباندل): أول مرة يفتح، التذكير
   * كان بيقول «عدّى أسبوع من غير ما تنزّل نسخة» وده كلام مش صحيح — هو لسه ما نزّلش ولا مرة. الجملة
   * بقت على قد الحالة.
   *
   * **والبوابة اللي كانت مكتوبة كانت ميتة** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧): `lastFileLine` مش بيتساوي `null` أبدًا
   * دايمًا صح لأن السطر بيرجع جملة مش `null`، فالتذكير كان بيطلع على جهاز/بروفايل جديد مفيهوش ولا
   * نسخة. الحساب بقى في `backupReminderState` (بيقرا هل فيه ملف طلّعه المستخدم أو نسخة على الجهاز).
   */
  const reminder = useMemo<BackupReminderState>(
    () => backupReminderState(user.id, { localCopies: local.length }),
    [user.id, lastFileTick, local.length],
  );
  const [reportMissing, setReportMissing] = useState(false);
  // The file read on the phone itself: what it holds, and whether the restore can run at all.
  const [fileInfo, setFileInfo] = useState<{ label: string; info: BackupInspection; offline: boolean; parsed: object } | null>(null);
  const [counts, setCounts] = useState<{
    incoming: Record<string, number>;
    current: Record<string, number>;
    conflicts?: Record<string, number>;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  /**
   * أرقام آخر نسخة على الموبايل (صفوف + مجاميع فلوس لكل جدول). «شكلها تمام» مش تحقق: الرقم اللي
   * بيتقارن هو عدد الصفوف ومجموع كل عمود فلوس (م١ من خطة «محلي بالكامل»).
   */
  const [newestNumbers, setNewestNumbers] = useState<Record<string, number> | null>(null);
  const [newestRows, setNewestRows] = useState<number | null>(null);
  // How far the copy has got. Without this the button was a spinner with no end and no message, on
  // ten thousand invoices that is minutes of not knowing whether anything is happening.
  const [progress, setProgress] = useState<{ table: string; rows: number; done: number; total: number } | null>(null);
  // The phone has never downloaded a whole table: the copy is short, and the server one is offered
  // as a separate, explicit button. It is never taken behind his back.
  const [serverCopy, setServerCopy] = useState(false);
  /** عدد الحركات القديمة اللي مالهاش مالك ومش داخلة في نسخة المندوب. */
  const [omitted, setOmitted] = useState(0);
  // How much of the paper the phone actually holds: invoices with lines out of all invoices. The
  // file says the same thing, but he must see it before he takes the copy, not after.
  const [lines, setLines] = useState<{ covered: number; total: number } | null>(null);
  // Live progress of the line download: rows in hand, invoices covered, and the server's count.
  const [lineProgress, setLineProgress] = useState<LinesProgress | null>(null);
  const syncing = useRef(false);
  const stopLines = useRef(false);
  const autoRan = useRef(false);
  const [cloudMissing, setCloudMissing] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (quiet = false) => {
    setBusy("list");
    try {
      const mine = await listLocalBackups();
      setLocal(mine);
      // Old copies on the account are read-only now; when they cannot be reached, the list is just the phone's.
      let theirs: BackupCopy[] = [];
      try {
        theirs = await listCloudBackups();
        setCloudMissing(false);
      } catch {
        // القايمة تفضل نسخ الجهاز، بس الشاشة لازم تقول إن نسخ الحساب مش ظاهرة — مش تعرضها ناقصة
        // وتسيبه يفتكر إن دي كل نسخه (P71).
        theirs = [];
        setCloudMissing(true);
      }
      setCloud(theirs);
      setLoaded(true);
    } catch {
      if (!quiet) toast.error(t("تعذر قراءة النسخ المحفوظة على الجهاز — افتح الشاشة تاني"));
    } finally {
      setBusy(null);
    }
  }, []);

  /**
   * The server copy, on demand only. The device is the first answer; this button exists for the phone
   * that has never downloaded a whole table, and it says what it is before it runs.
   */
  const [incompleteNote, setIncompleteNote] = useState<string | null>(null);
  /** آخر محاولة نسخة: ناجحة ولا فاشلة وليه — بتتعرض على الشاشة. */
  const [lastAttempt, setLastAttempt] = useState<{ at: number; ok: boolean; why?: string } | null>(null);
  /**
   * **سطر ثابت بيقول البنود واقفة فين** (٢٤ ديسمبر ٢٠٢٦، قرار مينا: «أي شرط بيمنع مينا من حاجة لازم
   * يقول له ليه على الشاشة بشكل ثابت»). قبل كده التنزيل كان بيقفل الزرار، والرسالة توست بيختفي.
   */
  const [linesNote, setLinesNote] = useState<string | null>(null);
  /**
   * **حالة الاكتمال ظاهرة دايمًا** (٢٢ ديسمبر ٢٠٢٦، طلب مينا): قبل كده `complete` كانت في الملف بس،
   * واللي بيبعت نسخة ناقصة ما كانش شايف إنها ناقصة. السطر ده بيقرا الجداول (قراءة بس، من غير بناء
   * ملف ولا ضغط) ويقول: كاملة، ولا ناقصة واسم كل جدول ناقص.
   */
  const [coverage, setCoverage] = useState<{ missing: string[]; serverOnly: string[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void deviceBackupCoverage()
      .then((c) => {
        if (alive) setCoverage(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const makeFromServer = useCallback(async () => {
    setBusy("server");
    setIncompleteNote(null);
    /**
     * **النسخة بتقول إنها بدأت من أول لحظة** (٢٨ ديسمبر ٢٠٢٦، مينا: «سواء رافع نسخة أو تنزيل نسخة
     * عشان نعرف وصل لحد فين»). نفس شكل الاسترجاع: مفتاح `backup-progress-v1` بيتكتب أول سطر وبيتحدّث
     * مع كل جدول، و`backup-result-v1` بيفضل بعد الخلاص.
     */
    backupStartedAt.current = Date.now();
    backupRowsByTable.current = new Map();
    const start = { at: Date.now(), state: "starting" as const, table: "", rows: 0, done: 0, total: 0 };
    writeBackupProgress(user.id, start);
    setSavedProgress(start);
    let lastTable = "";
    try {
      const { file, skipped, device, missing, complete } = await backupFile((p) => {
        lastTable = p.table;
        backupRowsByTable.current.set(p.table, p.rows);
        setProgress({ table: p.table, rows: p.rows, done: p.tablesDone, total: p.tablesTotal });
        const live = { at: Date.now(), state: "running" as const, table: p.table, rows: p.rows, done: p.tablesDone, total: p.tablesTotal };
        writeBackupProgress(user.id, live);
        setSavedProgress(live);
      });
      const warning = skippedTablesWarning(skipped);
      if (warning) toast.warning(warning, { duration: 12_000 });
      if (complete) {
        await saveLocalBackup(file);
        await refresh(true);
        setServerCopy(false);
        toast.success(t("اتحفظت نسخة على الموبايل: {name}", { name: file.name }), { duration: 8000 });
      } else {
        const parts: string[] = [];
        if (missing.length) parts.push(t("ناقص خالص: {tables}", { tables: tablesText(missing) }));
        if (device.length) parts.push(t("من آخر نسخة على الموبايل: {tables}", { tables: tablesText(device) }));
        /**
         * **التحذير بيفضل على الشاشة، مش توست بيختفي** (٢٢ ديسمبر ٢٠٢٦): مينا بعت نسخة ناقصة وهو
         * مش شايف إنها ناقصة — `complete:false` كانت في الملف بس.
         */
        setIncompleteNote(t("نسخة ناقصة — {parts}", { parts: parts.join(" · ") }));
        toast.warning(t("نسخة ناقصة — {parts}", { parts: parts.join(" · ") }), { duration: 20_000 });
      }
      setSaving(true);
      const res = await shareOrDownloadFile(file);
      setSaving(false);
      if (res === "shared" || res === "downloaded") {
        // التنزيل دليل إن الملف بقى في مكان يقدر يرجّعه منه؛ المشاركة لأ — بتسجل «طلّعتها» بس،
        // والتذكير الأسبوعي بيفضل محسوب من آخر تنزيل.
        markBackupFileSaved(user.id, res === "downloaded" ? "download" : "share");
        setLastFileTick((n2) => n2 + 1);
        setLastAttempt({ at: Date.now(), ok: true });
        setLastAttempt({ at: Date.now(), ok: true });
        /**
         * **سجل «آخر نسخة» بالعدد** (٢٨ ديسمبر ٢٠٢٦): «تم» بلا رقم مش دليل. الرقم مجموع صفوف
         * الجداول اللي اتعملت، وعددها، والحكم: كاملة ولا ناقصة.
         */
        const totalRows = [...backupRowsByTable.current.values()].reduce((sum, n) => sum + n, 0);
        const done: BackupResult = {
          at: Date.now(),
          ms: Date.now() - backupStartedAt.current,
          rows: totalRows,
          tables: backupRowsByTable.current.size,
          ok: complete,
          stoppedOn: complete ? null : (missing[0] ?? device[0] ?? lastTable ?? null),
        };
        writeBackupResult(user.id, done);
        setLastBackup(done);
        clearBackupProgress(user.id);
        setSavedProgress(null);
        toast.success(t("تم تجهيز النسخة"));
      }
    } catch {
      setSaving(false);
      toast.error(t("تعذر تجهيز النسخة من السيرفر. اتأكد من الاتصال وجرّب تاني — مفيش حاجة اتغيرت."));
      const stopped: BackupResult = {
        at: Date.now(),
        ms: Date.now() - backupStartedAt.current,
        rows: 0,
        tables: 0,
        ok: false,
        stoppedOn: lastTable || null,
      };
      writeBackupResult(user.id, stopped);
      setLastBackup(stopped);
      clearBackupProgress(user.id);
      setSavedProgress(null);
    } finally {
      setProgress(null);
      setBusy(null);
    }
  }, [refresh, user.id]);

  /** الملف اللي بيتعمل: نسخة الشركة للمالك/المدير، ونسخة المندوب لشغله هو بس. */
  const buildForScope = useCallback(
    async (onProgress: (p: BackupProgress) => void) => {
      if (repScope && user?.id) return repBackupFile(user.id, onProgress);
      /**
       * **البنود كلها قبل بناء الملف** (٢٣ ديسمبر ٢٠٢٦، ٣٠٤): الميرور على الجهاز فيه بنود الفواتير
       * اللي اتفتحت بس (٢٠٠٠ من ١٠٧٣٤ في نسخة مينا). هنا بنكمّل الباقي من السيرفر صفحة ورا صفحة،
       * والشاشة بتقول «بنجهّز البنود». لو النت قطع، الملف بيطلع بالناقص والميتا بتقول الرقم.
       */
      /**
       * **النسخة ما بتنزّلش حاجة** (٢٣ ديسمبر ٢٠٢٦، مينا: «نسخة بتفشل من غير نت مش نسخة»). البنود
       * بتتنزّل في مسار التنزيل الأساسي (`warmup`). هنا بنقرا التغطية من الجهاز: لو لسه ناقصة،
       * الشاشة تقول «جرّب بعد شوية» بدل ما تلمس السيرفر أو تدّعي الكمال.
       */
      const coverage = readItemsCoverage(user?.id);
      /**
       * **الملف بيطلع في كل الحالات** (٢٦ ديسمبر ٢٠٢٦): الشرط اللي كان هنا بيرمي استثناء لما البنود
       * ناقصة، والنتيجة على جهاز سيرفره ميت كانت **صفر نسخة** كل مرة. النقص بيتقال في الميتا وعلى
       * الشاشة بالرقم؛ منع الملف مش حماية، و«مفيش نسخة» أسوأ من نسخة ناقصة (قرار مينا، ٢٤ ديسمبر).
       */
      return deviceBackupFile(onProgress, coverage.expected);
    },
    [repScope, user?.id],
  );

  /** Builds the file, keeps a copy on the device and hands it to the share sheet. */
  const makeAndShare = useCallback(async () => {
    /**
     * **أول حاجة: أثر مرئي قبل أي `await`** (٣٠ ديسمبر ٢٠٢٦، مينا على 1.9.471: «بدوس على الزرار
     * الأخضر ولا أي حاجة خالص»). أول `await` في المسار كان قراءة جدولين كاملين على الجهاز
     * (`invoiceLinesCoverage` → ٢١٥٠٩ فاتورة + ٦٥٣٢٤ بند)، وقبلها ماكانش فيه أي حالة على الشاشة —
     * فتليفون بطيء أو ذاكرة WebView مشدودة = دوسة بلا أي أثر. الزرار بقى يدخل «شغال» في أول سطر،
     * وبعدها بنسيب فريم يتصوّر قبل أي شغل تقيل، فالسبينر يبان مهما كان البناء طويل.
     */
    setLastAttempt(null);
    setBusy("share");
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    /**
     * **نسخة ناقصة البنود ممنوعة وإحنا أونلاين** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): ملف فيه ٢٠٠٠ بند
     * لـ١٠٧٣٤ فاتورة كان بيتنزّل وبيقول «تمت». لو فيه نت: بنكمّل التنزيل الأول، ولو لسه ناقص
     * **مفيش ملف**. ولو مفيش نت: الملف بيتنزّل بتحذير — منع النسخة على جهاز بلا نت معناه صفر نسخة.
     */
    const online = typeof navigator === "undefined" || navigator.onLine;
    if (online) {
      let total = 0;
      let covered = 0;
      try {
        /**
         * **العدّاد من نفس مصدر الملف** (٢٨ ديسمبر ٢٠٢٦): كان `linesOnDevice` (مرآة التقارير)،
         * والملف بيتبني من `deviceRows`. الرقم بقى واحد من الاتنين، ومصدره `invoiceLinesCoverage`
         * اللي بتقرا نفس اللي الملف بيقراه — فمفيش «١٠٤٥٦ من ١٠٨٣٧» والملف شايل غير كده.
         */
        const cov = await invoiceLinesCoverage(user?.id).catch(() => ({ invoices: 0, covered: 0, rows: 0 }));
        total = cov.invoices;
        covered = cov.covered;
      } catch {
        /* القياس فشل: منمنعش النسخة عشان قراءة ناقصة */
      }
      if (total > 0 && covered < total) {
        /**
         * **بنكمّل البنود، ولو ما كمّلتش الملف بيطلع برضه** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): الشرط كان
         * بيرجع **بلا ملف** لما التغطية أقل من عدد الفواتير. مينا كان عنده ١٠٣٨٨ من ١٠٧٣٤، فالشرط
         * بيتحقق دايمًا، والزرار بقى ما بيعملش حاجة والرسالة توست بيختفي. مفيش نسخة أسوأ بكتير من
         * نسخة ناقصة — والحماية مكانها فحص البنود قبل الاستعادة، مش منع التصدير.
         */
        setBusy("lines");
        setLinesNote(
          t("بننزّل بنود الفواتير: {covered} من {total} — التنزيل شغال", {
            covered: String(covered),
            total: String(total),
          }),
        );
        /**
         * **زرار واحد يوقف الاتنين، والتنزيل ما يمسكش النسخة** (٢٦ ديسمبر ٢٠٢٦): النداء ده كان بلا
         * `shouldStop`، فـ«إيقاف» كان بيحط العلامة ومسار التنزيل التاني بس هو اللي بيقراها. وكمان
         * `syncing` ما كانش بيتحط، فالزرار كان بيبدأ تنزيل تاني بدل ما يوقف اللي شغال.
         *
         * وسقف ٥ ثواني: السيرفر ميت = كل صفحة بتفشل وبتعيد، والشاشة تقعد على «بنجهّز البنود» بلا
         * ملف. بعد السقف الملف بيطلع بالبنود اللي على الجهاز والتنزيل بيكمّل في الخلفية.
         */
        syncing.current = true;
        stopLines.current = false;
        let timedOut = false;
        try {
          const work = syncInvoiceLines({
            onProgress: (p: LinesProgress) => setLineProgress(p),
            shouldStop: () => stopLines.current,
          })
            .catch(() => undefined)
            .finally(() => {
              syncing.current = false;
            });
          timedOut = !(await withinDeadline(work, LINES_BEFORE_BACKUP_MS, () => {
            stopLines.current = true;
          }));
        } finally {
          // الزرار يفضل «شغال» لحد آخر المسار: رجوعه لـnull هنا كان بيطلّع السبينر والنص
          // والنسخة لسه بتتبني، فالضغطة الجاية تبدأ مسار تاني.
          setBusy("share");
          setLineProgress(null);
        }
        await measureLines();
        // نفس المصدر: العدّاد بعد المحاولة من الملف نفسه، مش من مرآة تانية.
        const after = (await invoiceLinesCoverage(user?.id).catch(() => ({ invoices: 0, covered: 0, rows: 0 }))).covered;
        setLinesNote(
          after < total
            ? timedOut
              ? t(
                  "التنزيل ما خلصش في ٥ ثواني ({covered} من {total} فاتورة) — النسخة هتطلع بالبنود اللي على الجهاز، والتنزيل بيكمّل في الخلفية.",
                  { covered: String(after), total: String(total) },
                )
              : t(
                  "النسخة فيها {covered} فاتورة من {total} ببنود على الجهاز — الباقي ({missing}) فواتير مستوردة من البرنامج القديم ملهاش بنود من الأصل، مفيش حاجة بتتنزّل.",
                  {
                    covered: String(after),
                    total: String(total),
                    missing: String(Math.max(0, total - after)),
                  },
                )
            : null,
        );
      }
    }
    setBusy("share");
    /**
     * **العدّاد بيتكتب من مسار التنزيل كمان** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة على ff55ebda: الملف بينزل
     * والشاشة بتقول «آخر نسخة»، ومفتاح `backup-progress-v1` و`backup-result-v1` مش موجودين خالص).
     * الكتابة كانت في مسار السيرفر بس (`makeFromServer`)، والزرار اللي مينا بيدوسه بيمشي من هنا.
     * بقى المسارين بيكتبوا نفس المفاتيح بنفس الشكل.
     */
    backupStartedAt.current = Date.now();
    backupRowsByTable.current = new Map();
    const started = { at: Date.now(), state: "starting" as const, table: "", rows: 0, done: 0, total: 0 };
    writeBackupProgress(user.id, started);
    setSavedProgress(started);
    let lastTable = "";
    try {
      const { file, skipped, device, missing, pendingUnread, complete } = await buildForScope((p) => {
        lastTable = p.table;
        backupRowsByTable.current.set(p.table, p.rows);
        setProgress({ table: p.table, rows: p.rows, done: p.tablesDone, total: p.tablesTotal });
        const live = { at: Date.now(), state: "running" as const, table: p.table, rows: p.rows, done: p.tablesDone, total: p.tablesTotal };
        writeBackupProgress(user.id, live);
        setSavedProgress(live);
      });
      setServerCopy(!complete);
      /**
       * **البنود في الملف اللي طلع**: نفس الدالة اللي شاشة الاستعادة بتستخدمها، فالسطر واحد في
       * المكانين. التحذير بيفضل على الشاشة، والملف بيتنزّل زي ما هو.
       */
      const cov = itemsCoverage(file);
      if (!cov.ok) {
        setLinesNote(`${itemsCoverageLine(cov)} ${t("جرّب تصدّر تاني بعد شوية.")}`);
        toast.warning(itemsCoverageLine(cov), { duration: 20_000 });
      }
      // شفافية نسخة المندوب: الصفوف اللي اتشالت لأنها مالهاش مالك بتتقال بالرقم، مش بتختفي في صمت.
      if (repScope) setOmitted(await repOmittedCount(file));
      // A table this account does not have is left out of the file. That is said here, loudly,
      // instead of being left in _meta where nobody reads it.
      const warning = skippedTablesWarning(skipped);
      if (warning) toast.warning(warning, { duration: 12_000 });
      if (complete) {
        // The copy on the device is the one that survives a share sheet the customer closes, so it is
        // saved first and named out loud. The share sheet is the second step, not the only way to keep
        // the file. That is the difference between «اتحفظت نسخة» and «مفيش حفظ».
        await saveLocalBackup(file);
        await refresh(true);
        toast.success(t("اتحفظت نسخة على الموبايل: {name}", { name: file.name }), { duration: 8000 });
        // «كاملة» هنا معناها كاملة **لبيانات الموبايل**. جداول الشركة والأعضاء وسجل النشاط
        // مالهاش وجود على الموبايل، فبتتقال بالاسم بدل ما حد يفتكر إن الملف رجّع الشركة
        // وأعضاءها (١٨ ديسمبر ٢٠٢٦).
        if (!repScope) {
          toast.info(t("النسخة كاملة لبيانات الموبايل. بيانات الشركة والأعضاء على السيرفر مش في نسخة الموبايل."), {
            duration: 10_000,
          });
        }
      } else {
        // Nothing is saved over a complete copy: this file is short, and the phone's list must not
        // lose the last good backup to it. He is told exactly what is short, in the street, instead
        // of finding out months later that his only backup was missing a table.
        const parts: string[] = [];
        // الطابور مش مقروء: المستندات اللي لسه ما اتبعتتش مش جوه الملف، والملف بيتعلّم ناقص.
        if (pendingUnread) parts.push(t("المستندات اللي لسه ما اتبعتتش مش جوه الملف (الطابور مش مقروء)"));
        if (missing.length) parts.push(t("مفيش نسخة كاملة على الجهاز: {tables}", { tables: missing.join("، ") }));
        if (device.length) parts.push(t("من آخر نسخة على الموبايل: {tables}", { tables: device.join("، ") }));
        // **السبب الحقيقي، مش «مفيش نت» على طول** (١٩ ديسمبر ٢٠٢٦): الرسالة كانت بتقول «مفيش نت»
        // وهو أونلاين، فالمستخدم يدوّر على الشبكة والمشكلة إن الجداول ما نزلتش على الموبايل. نص
        // غلط بيخلي أي رسالة تانية ما تتوثقش.
        toast.warning(
          t("نسخة ناقصة — {why}. {parts}. مش هتتحفظ في التطبيق عشان ما تمسحش نسخة كاملة، وهتتبعت كملف.", {
            why: isOnline() ? t("البيانات لسه ما نزلتش على الموبايل") : t("مفيش نت"),
            parts: parts.join(" · "),
          }),
          { duration: 20_000 },
        );
      }
      setSaving(true);
      const res = await shareOrDownloadFile(file);
      setSaving(false);
      if (res === "shared" || res === "downloaded") {
        // التنزيل دليل إن الملف بقى في مكان يقدر يرجّعه منه؛ المشاركة لأ — بتسجل «طلّعتها» بس،
        // والتذكير الأسبوعي بيفضل محسوب من آخر تنزيل.
        markBackupFileSaved(user.id, res === "downloaded" ? "download" : "share");
        setLastFileTick((n2) => n2 + 1);
        setLastAttempt({ at: Date.now(), ok: true });
        /**
         * **سجل «آخر نسخة» بالعدد** (٢٨ ديسمبر ٢٠٢٦): الرقم مجموع صفوف الجداول اللي اتعملت، وعددها،
         * والحكم كاملة ولا ناقصة — والعدّاد الجاري بيتشال بعد ما النتيجة تتسجل.
         */
        const totalRows = [...backupRowsByTable.current.values()].reduce((sum, n2) => sum + n2, 0);
        const done: BackupResult = {
          at: Date.now(),
          ms: Date.now() - backupStartedAt.current,
          rows: totalRows,
          tables: backupRowsByTable.current.size,
          ok: complete,
          stoppedOn: complete ? null : (missing[0] ?? device[0] ?? lastTable ?? null),
        };
        writeBackupResult(user.id, done);
        setLastBackup(done);
        clearBackupProgress(user.id);
        setSavedProgress(null);
        toast.success(t("تم تجهيز النسخة"));
      } else {
        /**
         * **«مافيش ملف ومافيش رسالة» أسوأ من الفشل نفسه** (٢٤ ديسمبر ٢٠٢٦، مينا: بيدوس «نسخة
         * احتياطية» ومفيش حاجة بتنزل). `shareOrDownloadFile` بترجّع «اتلغت» أو «محتاجة ضغطة تانية»
         * أو «فشلت»، والمسار ده كان بيسيب الشاشة زي ما هي — يعني ضغط زرار ولا حصل حاجة.
         */
        const why =
          res === "cancelled"
            ? t("المشاركة اتلغت — مفيش ملف نزل. دوس تاني واختار مكان الحفظ.")
            : res === "needs-tap"
              ? t("المشاركة محتاجة ضغطة تانية على الزرار — مفيش ملف نزل لسه.")
              : t("المشاركة فشلت — مفيش ملف نزل. جرّب تاني.");
        setLastAttempt({ at: Date.now(), ok: false, why });
        toast.error(why, { duration: 20_000 });
      }
    } catch (e) {
      /**
       * **الفشل بيتقال على الشاشة، مش في توست بيختفي** (٢٣ ديسمبر ٢٠٢٦، ٣٠٠): الزرار كان بيتدوس
       * ومفيش أي أثر — لا نسخة ولا رسالة. سبب المحاولة بيتسجل ويظهر، عشان ما يبقاش فشل صامت.
       */
      setSaving(false);
      /**
       * **المستخدم ما يشوفش اسم إنجليزي** (٢٣ ديسمبر ٢٠٢٦): الرسالة عربية، والتفصيل التقني كود صغير
       * في الآخر — بيتقال للي بيسأل، مش في وش التاجر.
       */
      const raw = e instanceof Error ? e.message : String(e);
      const code = (e instanceof Error ? e.name : "Error") || "Error";
      setLastAttempt({ at: Date.now(), ok: false, why: `${t("خطأ غير متوقع")} (${code})` });
      // الفشل بيتسجل كمان، عشان «آخر نسخة» ما تفضلش بتاعة محاولة قديمة ناجحة.
      const stopped: BackupResult = {
        at: Date.now(),
        ms: Date.now() - backupStartedAt.current,
        rows: 0,
        tables: 0,
        ok: false,
        stoppedOn: lastTable || null,
      };
      writeBackupResult(user.id, stopped);
      setLastBackup(stopped);
      clearBackupProgress(user.id);
      setSavedProgress(null);
      // التفصيل بيتسجل في الكونسول للتشخيص، مش على الشاشة.
      console.error("backup failed:", raw, e);
      toast.error(t("تعذر تجهيز النسخة الاحتياطية — جرّب تاني. مفيش حاجة اتغيرت."), { duration: 20_000 });
    } finally {
      setProgress(null);
      setBusy(null);
    }
  }, [refresh]);

  /**
   * The paid automatic copy: once a day, on the device, and in Drive when the account is linked.
   * Runs when the screen opens, because the app has no background job.
   */
  const runDaily = useCallback(async () => {
    // النسخة تأمين مش ميزة مدفوعة: في الوضع المحلي بتشتغل من غير ترخيص (٢٣ ديسمبر ٢٠٢٦).
    if (!isPaid() && !isLocalOnly()) return;
    setBusy("auto");
    try {
      // النسخة على الجهاز بقت من مسار واحد مع اللي بيشتغل أول ما البرنامج يفتح: نفس القرار ونفس
      // الوقت المسجّل، فمافيش نسختين في يوم واحد ولا نسخة ناقصة بتدخل ليستة الاسترجاع.
      // نسخة الجهاز ونسخة درايف بقوا في مسار واحد (`runAutoBackup`): نفس القرار، ونفس منع التكرار.
      // **التلقائية ليها سقف** (٣٠ ديسمبر ٢٠٢٦): بتبني ١٠٣ ألف سجل و٦٫٨٥ ميجا وترفع على درايف؛
      // لو أي نداء شبكة علّق، `busy` يفضل "auto" — والسقف بيضمن إنها تخلص وتسيب الزرار.
      const local = await withDeadline(runAutoBackup(user.id), 30_000).catch(() => null);
      // عدّت المهلة: مفيش نسخة تلقائية في الفتحة دي، والزرار بره الموضوع أصلاً.
      if (!local) return;
      if (local.drive?.uploaded) {
        setLastDrive(new Date().toISOString());
        setDriveError(null);
        setDriveCopies(null);
      }
      if (!local.ran && !local.drive?.uploaded) return;
      await refresh(true);
    } catch {
      // Quiet: a failed automatic copy must not nag; the buttons are still there.
    } finally {
      setBusy(null);
    }
  }, [refresh, user.id]);

  const measureLines = useCallback(async () => {
    // Never leave the block unknown: a read that throws must not hide the button that fixes it.
    let total = 0;
    let covered = 0;
    try {
      // نفس مصدر الملف (٢٨ ديسمبر ٢٠٢٦): العدّاد اللي على الشاشة واللي في الملف رقم واحد.
      const cov = await invoiceLinesCoverage(user?.id).catch(() => ({ invoices: 0, covered: 0, rows: 0 }));
      total = cov.invoices;
      covered = cov.covered;
    } catch {
      /* the numbers stay zero, and the screen still offers the download */
    }
    setLines({ covered, total });
  }, []);

  useEffect(() => {
    void measureLines();
  }, [measureLines]);

  /**
   * Downloads the lines in small pages, saving as it goes, and can be stopped and carried on.
   * The old button asked for the whole list in one request: one failed page started it again from
   * the beginning, and the screen spun for hours with no number on it.
   */
  const refreshLines = useCallback(async () => {
    if (syncing.current) {
      stopLines.current = true;
      return;
    }
    syncing.current = true;
    stopLines.current = false;
    setBusy("lines");
    setLineProgress({ rows: 0, invoices: 0, total: 0, done: false });
    try {
      const result = await syncInvoiceLines({
        onProgress: (p: LinesProgress) => setLineProgress(p),
        shouldStop: () => stopLines.current,
      });
      await measureLines();
      if (result.stopped) toast.warning(t("التنزيل وقف. اللي نزل محفوظ، والزرار بيكمّل من عنده."));
      else toast.success(t("بنود الفواتير نزلت: {n} صف", { n: String(result.rows) }));
    } catch {
      await measureLines();
      toast.error(t("التنزيل وقف عند صفحة مارجعتش. اللي نزل محفوظ — دوس تاني وكمّل من عنده."));
    } finally {
      syncing.current = false;
      setBusy(null);
      setLineProgress(null);
    }
  }, [measureLines]);

  useEffect(() => {
    const isAuto = isPaid() && autoBackupEnabled(user.id);
    setAuto(isAuto);
    setLastDrive(localStorage.getItem(driveKey));
    setDriveError(lastDriveError(user.id));
    setDriveConnectError(localStorage.getItem(driveConnectKey));
    void refresh(true);
    void driveStatus().then(setDrive);
    if (isPaid() && !autoRan.current) {
      autoRan.current = true;
      void runDaily();
    }
  }, [driveConnectKey, driveKey, refresh, runDaily, user.id]);

  const toggleAuto = (v: boolean) => {
    setAuto(v);
    setAutoBackupEnabled(user.id, v);
    if (v) {
      toast.success(t("هتتحفظ نسخة على الجهاز كل يوم لما تفتح الشاشة"));
      void runDaily();
    }
  };

  const connectDrive = async () => {
    setBusy("drive");
    try {
      const st = await driveConnect();
      setDrive(st);
      if (st.connected) {
        setDriveConnectError(null);
        try {
          localStorage.removeItem(driveConnectKey);
        } catch {
          /* التخزين رفض: الرسالة هتفضل ظاهرة لحد ما تنجح محاولة */
        }
        toast.success(t("تم ربط درايف"));
      }
    } catch (e) {
      // **السبب الحقيقي بيتقال ويتسجل** (٣٠ ديسمبر ٢٠٢٦): «جرّب تاني» من غير رقم جوجل مش تشخيص.
      const reason = driveFailureText(e) || (await nativeDriveError()) || t("سبب غير معروف");
      setDriveConnectError(reason);
      try {
        localStorage.setItem(driveConnectKey, reason);
      } catch {
        /* التخزين رفض: السطر على الشاشة كفاية */
      }
      logBoundaryError(new Error(`drive connect: ${reason}`), "drive-connect");
      toast.error(`${t("تعذر ربط درايف")} — ${reason}`, { duration: 12_000 });
    } finally {
      setBusy(null);
    }
  };

  const disconnectDrive = async () => {
    await driveDisconnect();
    setDrive({ connected: false, email: "" });
  };

  const sendToDriveNow = async () => {
    setBusy("drive");
    try {
      const { file, skipped, complete } = await backupFile();
      if (!complete) {
        // A short copy never leaves for the cloud as if it were the book.
        toast.warning(t("النسخة ناقصة — مش هترفع على درايف. جرّب تاني والنت شغال."), { duration: 12_000 });
        return;
      }
      await saveLocalBackup(file);
      await uploadToDrive(file);
      const now = new Date().toISOString();
      localStorage.setItem(driveKey, now);
      setLastDrive(now);
      // The same words the share button uses: a copy on Drive that is missing a table says so.
      const warning = skippedTablesWarning(skipped);
      if (warning) toast.warning(warning, { duration: 12_000 });
      // الرفع نجح: سبب الفشل القديم بيتشال، والقايمة بتتقري من جديد في المرة الجاية.
      setDriveError(null);
      setDriveCopies(null);
      await refresh(true);
      toast.success(t("تم رفع النسخة على درايف"));
    } catch {
      toast.error(t("تعذر الرفع على درايف. اتأكد من النت ومن ربط الحساب."));
    } finally {
      setBusy(null);
    }
  };

  /**
   * قايمة النسخ اللي على درايف. قراءة بس، وما بتحصلش لوحدها: زرار الشاشة هو اللي بيناديها.
   *
   * فشلها بيتقال: قبل كده أي فشل في مسار درايف كان بيتسجل في السجل وبس، والشاشة تقول «متصل»
   * ومفيش قايمة ومحدش عارف ليه.
   */
  const loadDriveCopies = async () => {
    setBusy("driveList");
    setDriveListError(null);
    try {
      const files = await withDeadline(listDriveBackups(), 20_000);
      if (files === null) {
        setDriveCopies(null);
        setDriveListError(t("درايف ما ردّش — جرّب تاني والنت شغال"));
        return;
      }
      setDriveCopies(files);
    } catch (e) {
      setDriveCopies(null);
      setDriveListError(String((e as { message?: string } | null)?.message ?? e ?? ""));
    } finally {
      setBusy(null);
    }
  };

  /** Step one: read the copy and show what it holds against what is there now. Nothing is changed. */
  const startRestore = async (id: string, read: () => Promise<object>, label: string) => {
    setRestoring(id);
    try {
      const parsed = await read();
      // What the file holds is read here, on the phone, before anything asks the server.
      const offline = isOfflineNow();
      setFileInfo({ label, info: inspectBackup(parsed), offline, parsed });
      if (offline) {
        toast.warning(t("الملف اتقرأ على الموبايل. الاسترجاع نفسه محتاج نت — الملف بيفضل على الموبايل زي ما هو، ومفيش حاجة اتغيرت."), { duration: 12_000 });
        return;
      }
      // A server that cannot answer the comparison must not take the restore away with it.
      const comparison = await previewCountsOrNull(parsed);
      setCounts(comparison);
      if (!comparison) toast.warning(t("مقارنة النسخة باللي عندك مش متاحة دلوقتي — الملف نفسه اتقرأ على الموبايل، والاسترجاع هيمشي."), { duration: 12_000 });
      setConfirm({
        parsed,
        label,
        partial: partialBackupWarning(parsed),
        company: foreignCompanyWarning(parsed, activeCompanyId()),
        newer: newerFileWarning(newerThanFile(parsed, await deviceDocs()), t),
      });
    } catch (e) {
      toast.error(`${t("تعذر قراءة النسخة")}: ${restoreFailureReason(e)}`, { duration: 12_000 });
    } finally {
      setRestoring(null);
    }
  };

  /**
   * الاسترجاع على الموبايل: بيكتب في مرايا الجهاز بس، من غير ولا صف على السيرفر.
   *
   * ده اللي بيخلي «البيانات ترجع على الموبايل» حقيقة: الملف هو المصدر، والشاشات بتقرا من المرايا
   * اللي اتكتبت هنا. الاسترجاع على السيرفر فضل زرار منفصل، مش الطريق الافتراضي.
   */
  useEffect(() => {
    const read = () => {
      setResume(readRestoreProgress(user.id));
      setLastRestore(readRestoreResult(user.id));
      setStarted(readRestoreStarted(user.id));
      // **حالة النسخة بتفضل بعد الخروج من الشاشة** (٢٨ ديسمبر ٢٠٢٦): كانت `useState` وتضيع.
      setSavedProgress(readBackupProgress(user.id));
      setLastBackup(readBackupResult(user.id));
    };
    read();
    window.addEventListener("restore-progress-change", read);
    return () => window.removeEventListener("restore-progress-change", read);
  }, [user.id]);

  const resumeRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !resume) return;
    setRestoring("resume");
    try {
      const parsed = await readBackupFile(file);
      const r = await restoreToDevice(parsed, { userId: user.id, only: resume.remaining, label: resume.label });
      setLocalRestore(r);
      await qc.invalidateQueries();
      await refresh(true);
      const left = readRestoreProgress(user.id);
      setResume(left);
      if (!left) toast.success(t("الاسترجاع كمّل — {n} سجل", { n: String(r.totalRows) }));
      else
        toast.warning(
          t("كمّل {n} جدول، وفاضل {m}", { n: String(r.written.length), m: String(left.remaining.length) }),
          { duration: 14_000 },
        );
    } catch (err) {
      toast.error(`${t("تعذر الاسترجاع على الموبايل")}: ${restoreFailureReason(err)}`, { duration: 14_000 });
      // فشل = مفيش استرجاع شغال: العلامة تتشال، والنتيجة ما اتكتبتش.
      clearRestoreStarted(user.id);
      setStarted(null);
    } finally {
      setRestoring(null);
      setRestoreProgress(null);
    }
  };

  const restoreOnPhone = async () => {
    if (!fileInfo?.parsed) return;
    setRestoring("phone");
    // **العلامة قبل أي شغل**: الدوسة لازم تبان من أول لحظة، حتى لو أول جدول بيتكتب بعد دقيقة.
    markRestoreStarted(user.id, "device");
    setStarted(readRestoreStarted(user.id));
    setRestoreProgress({ done: 0, total: 1, label: t("بدأ الاسترجاع") });
    try {
      /**
       * **الزرار الكبير بيكمّل، ما بيعيدش** (٢٨ ديسمبر ٢٠٢٦): كان بينادي `restoreToDevice` بلا
       * `only`، فأي قفلة في النص (OOM على تليفون مينا) كانت بتخلي المحاولة اللي بعدها تعيد كل حاجة
       * من الأول وتقفل في نفس النقطة. دلوقتي لو فيه تقدّم محفوظ، بيكتب الجداول اللي فاضلة بس.
       */
      const left = readRestoreProgress(user.id);
      const r = await restoreToDevice(fileInfo.parsed, {
        userId: user.id,
        ...(left ? { only: left.remaining, label: left.label } : {}),
        onProgress: (done, total, table) => setRestoreProgress({ done, total, label: table }),
      });
      setLocalRestore(r);
      /**
       * **الملف القديم مفيهوش حركات مخزون** (٢٤ ديسمبر ٢٠٢٦): بنشتقها من بنود الفواتير، والرقم
       * بيتقال — مش صفر بصمت.
       */
      if ((r.movementsDerived ?? 0) > 0) {
        toast.info(
          t("الملف مفيهوش حركات مخزون — اشتقيت {n} حركة من بنود الفواتير.", { n: String(r.movementsDerived ?? 0) }),
          { duration: 20_000 },
        );
      }
      await qc.invalidateQueries();
      await refresh(true);
      // الحكم بالأرقام مش بالاكتمال: `complete` يعني الجداول موجودة، و`verified` يعني اللي اتكتب
      // هو اللي في الملف. التلخيص الأخضر بيتقال على التاني بس (٢٠ ديسمبر ٢٠٢٦).
      const line = localRestoreLine(r);
      /**
       * **«نجحت» ممنوعة لو الفواتير رجعت بلا بنودها** (٢٤ ديسمبر ٢٠٢٦): ملف مينا كان فيه ٢٠٠٠ بند
       * لـ١٠٧٣٤ فاتورة، والاسترجاع كان بيقول «البيانات رجعت». الورق بيقول النجاح، والحقيقة إن ٩٠٠٠
       * فاتورة رجعت فاضية — والبرنامج محلي، فالملف ده أمانه الوحيد.
       */
      const parsedInvoices = Array.isArray((fileInfo.parsed as { invoices?: unknown[] })?.invoices)
        ? ((fileInfo.parsed as { invoices: Array<{ id?: string }> }).invoices)
        : [];
      const parsedLines = Array.isArray((fileInfo.parsed as { invoice_items?: unknown[] })?.invoice_items)
        ? ((fileInfo.parsed as { invoice_items: Array<{ invoice_id?: string }> }).invoice_items)
        : [];
      const linesByInvoice = new Set(parsedLines.map((l) => l?.invoice_id).filter(Boolean) as string[]);
      const withLines = parsedInvoices.filter((i) => i?.id && linesByInvoice.has(i.id)).length;
      const withoutLines = Math.max(parsedInvoices.length - withLines, 0);
      if (line === "verified" && withoutLines > 0) {
        toast.warning(
          t("رجعت {n} سجل — بس {withLines} فاتورة ببنودها و{withoutLines} من غير بنود. الفواتير دي هتفتح فاضية.", {
            n: String(r.totalRows),
            withLines: String(withLines),
            withoutLines: String(withoutLines),
          }),
          { duration: 20_000 },
        );
      } else if (line === "verified") {
        toast.success(t("البيانات رجعت على الموبايل ({n} سجل)", { n: String(r.totalRows) }));
      } else if (line === "not-landed") {
        /**
         * **اللي في الملف وما نزلش** (٢٧ ديسمبر ٢٠٢٦): بالاسم والعدد، مش «تم» ولا «ناقص في الملف».
         */
        const gaps = [...r.notLanded, ...r.failed]
          .map((g) => `${backupTableLabel(g.table)}: ${g.rows}`)
          .join("، ");
        toast.warning(t("رجعت {n} سجل — ودي جداول في الملف ما نزلتش: {list}", { n: String(r.totalRows), list: gaps }), {
          duration: 20_000,
        });
      } else if (line === "missing") {
        toast.warning(
          t("رجعت {n} سجل، والملف مش شايل: {list}", {
            n: String(r.totalRows),
            list: r.missing.map((m) => backupTableLabel(m)).join("، "),
          }),
          { duration: 14_000 },
        );
      } else {
        toast.warning(
          t("رجعت {n} سجل، بس مش مطابقة للي في الملف — الفروق تحت", { n: String(r.totalRows) }),
          { duration: 14_000 },
        );
      }
    } catch (e) {
      toast.error(`${t("تعذر الاسترجاع على الموبايل")}: ${restoreFailureReason(e)}`, { duration: 14_000 });
    } finally {
      setRestoring(null);
    }
  };

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRestoring("file");
    try {
      const parsed = await readBackupFile(file);
      // The file he picked is on the phone: its tables and counts are read with no network at all.
      const offline = isOfflineNow();
      setFileInfo({ label: file.name, info: inspectBackup(parsed), offline, parsed });
      if (offline) {
        toast.warning(t("الملف اتقرأ على الموبايل. الاسترجاع نفسه محتاج نت — الملف بيفضل على الموبايل زي ما هو، ومفيش حاجة اتغيرت."), { duration: 12_000 });
        return;
      }
      const comparison = await previewCountsOrNull(parsed);
      setCounts(comparison);
      if (!comparison) toast.warning(t("مقارنة النسخة باللي عندك مش متاحة دلوقتي — الملف نفسه اتقرأ على الموبايل، والاسترجاع هيمشي."), { duration: 12_000 });
      // A file taken without a connection restores what it has and nothing else; that is said before
      // he taps «استرجاع», not discovered later.
      setConfirm({
        parsed,
        label: file.name,
        partial: partialBackupWarning(parsed),
        company: foreignCompanyWarning(parsed, activeCompanyId()),
        // **الملف أقدم من شغله** (٢٠ ديسمبر ٢٠٢٦): الاسترجاع بيمسح اللي بعده، فبنقولها قبل الضغط.
        newer: newerFileWarning(newerThanFile(parsed, await deviceDocs()), t),
      });
    } catch (e) {
      toast.error(`${t("تعذر قراءة النسخة")}: ${restoreFailureReason(e)}`, { duration: 12_000 });
    } finally {
      setRestoring(null);
    }
  };

  /**
   * المستندات اللي على الموبايل دلوقتي — من مخزن الجهاز، مش من الشبكة، عشان المقارنة تشتغل
   * حتى لو النت فصل بعد قراءة الملف.
   */
  const deviceDocs = async () => {
    const rows = async (name: string) =>
      ((await readOfflineEntry<Array<{ id?: string | null; created_at?: string | null }>>(name).catch(() => undefined)) ?? []);
    return { invoices: await rows("invoices"), payments: await rows("payments") };
  };

  const doRestore = async (
    parsed: object | undefined = confirm?.parsed,
    opts: { proceedWithoutVoucherCheck?: boolean } = {},
  ) => {
    if (!parsed) return;
    /**
     * **الشركة المحلية: الاسترجاع على الجهاز، مش على السيرفر** (٢٨ ديسمبر ٢٠٢٦، البوابة: تدوس
     * «استرجاع» في نافذة التأكيد وما يتكتبش أي حاجة ٥٠ ثانية). زرار النافذة كان بينادي
     * `restoreBackup` — الاسترجاع على **السيرفر** — والشركة المحلية مالهاش سيرفر يكتب فيه: الطلب
     * بيفضل معلّق، ومفيش `restore-progress-v1` ولا `restore-result-v1` ولا رسالة. المسار الصح
     * محليًا هو `restoreToDevice` (نفس زرار «استرجاع» اللي في لوحة الملف).
     */
    if (isLocalOnly()) {
      setConfirm(null);
      setCounts(null);
      await restoreOnPhone();
      return;
    }
    markRestoreStarted(user.id, "server");
    setStarted(readRestoreStarted(user.id));
    try {
      setRestoreProgress({ done: 0, total: 1, label: t("بدأ الاسترجاع") });
      const r = await restoreBackup(parsed, setRestoreProgress, opts);
      await qc.invalidateQueries();
      await refresh(true);
      /**
       * **الصفوف اللي اترفضت لغياب بنودها** (٢٨ ديسمبر ٢٠٢٦): الحارس في `writeQueueRows` ما بيكتبش
       * فاتورة بإجمالي وصفر بند. الفاتورة دي **مش موجودة** في البرنامج بعد الاسترجاع، فلازم الشاشة
       * تقولها بالاسم — فاتورة تختفي في السكوت أسوأ من فاتورة ناقصة.
       */
      try {
        const review = visibleLinesReview(user.id);
        if (review.length) setRejectedRows(review);
      } catch {
        /* التقرير مساعد */
      }
      const losses = restoreLosses(r);
      setRestoreLoss(losses);
      // No report is not the same as nothing lost: the database answered with a bare count, so the
      // screen says the count is all we have instead of letting it read like a clean restore.
      setReportMissing(Boolean(r.reportUnavailable) && losses.length === 0);
      // Clean means the database said nothing failed and nothing is missing. Anything else is
      // «خلص، بس…» — never a plain success over a restore that lost a table.
      const line = restoreLineFor(r);
      if (line === "clean") {
        /**
         * **الأعداد اللي رجعت، مش رقم واحد** (٢٥ ديسمبر ٢٠٢٦): «تم استرجاع ٤ سند · ٥٧ صنف · ١٢ فاتورة».
         * الرقم الواحد ما بيفرّقش بين عيب كتابة وعيب قراءة؛ ده بيفرّق.
         */
        const what = restoreCountLine(r.counts);
        toast.success(
          what
            ? t("تم استرجاع البيانات بنجاح — {what}", { what })
            : t("تم استرجاع البيانات بنجاح ({restored} سجل)", { restored: r.restored }),
        );
      } else {
        const lostRows = losses.reduce((sum, x) => sum + x.rows, 0);
        toast.warning(
          line === "no-report"
            ? t("اتسترجع {restored} سجل، بس مفيش تقرير كامل من السيرفر — راجع التفاصيل تحت الزرار", {
                restored: String(r.restored),
              })
            : line === "lost-count"
              ? t("اتسترجع {restored} سجل، بس {lost} سجل مارجعش — التفاصيل تحت الزرار", {
                  restored: String(r.restored),
                  lost: String(lostRows),
                })
              : t("اتسترجع {restored} سجل، بس فيه حاجات مارجعتش — التفاصيل تحت الزرار", {
                  restored: String(r.restored),
                }),
          { duration: 12_000 },
        );
      }
      // A restore that could not leave its own guard behind says so here: the next run of the same
      // file would duplicate the account's documents.
      if (r.warning) toast.warning(t(r.warning), { duration: 20_000 });
      const mergedTotal = Object.values(r.merged ?? {}).reduce((sum, n) => sum + Number(n || 0), 0);
      if (mergedTotal > 0) {
        toast.warning(t("{n} اسم مكرر اتدمج مع اللي موجود، وحركاته اتربطت بيه", { n: String(mergedTotal) }), { duration: 12_000 });
      }
      const skippedTotal = Object.values(r.skipped ?? {}).reduce((sum, n) => sum + Number(n || 0), 0);
      if (skippedTotal > 0) {
        const invoices = Number(r.skipped?.["invoices"] ?? 0);
        toast.warning(
          t("اتخطى {n} سجل كان موجود عندك بالفعل{inv}", {
            n: String(skippedTotal),
            inv: invoices > 0 ? ` — ${t("منهم {n} فاتورة", { n: String(invoices) })}` : "",
          }),
          { duration: 12_000 },
        );
      }
      setConfirm(null);
      setCounts(null);
      clearRestoreStarted(user.id);
      setStarted(null);
    } catch (e) {
      // **الفحص ما اتنفذش ⇒ وقوف، مش «كمّل وخلاص»**: لو قراءة السندات فشلت، الاسترجاع ما بيكملش
      // (كان بيكمّل بالملف كامل والسندات تتكتب مرتين من غير ما حد يقول).
      if (e instanceof VoucherCheckUnavailableError) {
        setAskNoCheck(parsed);
        return;
      }
      // The dialog stays open: he reads the reason and tries again without picking the file again.
      const at = e as { doneSteps?: number; totalSteps?: number; step?: string };
      const where = at?.step ? ` — ${t("وقف عند")} ${t(at.step.replace(/ \(\d+\/\d+\)$/, ""))}${at.doneSteps ? `. ${t("اللي اتسجل قبله فضل في حسابك، وإعادة الاسترجاع بتكمّل الباقي")}` : ""}` : "";
      toast.error(`${t("تعذر استرجاع النسخة")}: ${restoreFailureReason(e)}${where}`, { duration: 14_000 });
    } finally {
      setRestoreProgress(null);
    }
  };

  const rows: Array<[string, string]> = [
    ["products", "الأصناف"],
    ["customers", "العملاء"],
    ["suppliers", "الموردين"],
    ["invoices", "الفواتير"],
    ["payments", "السندات"],
    ["expenses", "المصروفات"],
  ];

  const newest = local[0];
  const lastAuto = lastAutoBackupAt(user.id);
  // أرقام الملف اللي في إيده: بتتعرض جنب عدد صفوف كل جدول قبل أي استرجاع.
  const fileNumbers = useMemo(() => (fileInfo?.parsed ? backupNumbers(fileInfo.parsed) : null), [fileInfo?.parsed]);
  /**
   * **البنود قبل الاستعادة** (٢٤ ديسمبر ٢٠٢٦): المخزون بيتحسب من البنود، فنسخة رؤوسها كاملة وبنودها
   * ناقصة بترجّع أرصدة صح ومخزون غلط. الفحص بيتقرا من الملف نفسه، والرقمين بيتقالوا قبل الضغط.
   */
  const confirmItems = useMemo(() => (confirm?.parsed ? itemsCoverage(confirm.parsed) : null), [confirm?.parsed]);
  const fileItems = useMemo(() => (fileInfo?.parsed ? itemsCoverage(fileInfo.parsed) : null), [fileInfo?.parsed]);

  // أرقام آخر نسخة على الموبايل، من غير ما يفتحها: بتقرا الملف مرة واحدة وتتحسب.
  useEffect(() => {
    let alive = true;
    if (!newest) {
      setNewestNumbers(null);
      setNewestRows(null);
      return undefined;
    }
    void (async () => {
      try {
        const parsed = await readBackupFile(await readLocalBackup(newest.id));
        const n = backupNumbers(parsed);
        if (alive) {
          setNewestNumbers(n.money);
          setNewestRows(n.totalRows);
        }
      } catch {
        if (alive) {
          setNewestNumbers(null);
          setNewestRows(null);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [newest?.id]);
  const driveOn = !!drive?.connected;

  // بوابة الدور: المندوب ما بياخدش نسخة كاملة ولا بيرجّعها. الزرار بيتقفل هنا **قبل** ما يتدوس،
  // والدور المش معروف = مقفول (مش مفتوح).
  return (
    <div>
      {incompleteNote && (
        <div className="mb-3 rounded-xl border border-warning/50 bg-warning/10 p-3">
          <p className="text-xs font-bold text-warning-deep">{incompleteNote}</p>
        </div>
      )}
      {/**
        * **في الوضع المحلي مفيش «ناقص»** (٢٣ ديسمبر ٢٠٢٦، ٢٩٨): الجهاز هو المصدر، وسطر واحد بيقول كده
        * بدل بانر برتقالي بيعدّ ٢٠ جدول سيرفر مش موجود أصلًا ويخلي النسخة تبان مستحيلة.
        */}
      {coverage && isLocalOnly() && (
        <div className="mb-3 rounded-xl border border-success/50 bg-success/10 p-3" role="status">
          <p className="text-xs font-bold text-success">{t("النسخة بتشمل بياناتك الأساسية — ولو فيه حاجة ناقصة هتشوفها قبل ما ترجّع")}</p>
        </div>
      )}
      {coverage && !isLocalOnly() && (
        <div
          className={`mb-3 rounded-xl border p-3 ${coverage.missing.length === 0 ? "border-success/50 bg-success/10" : "border-warning/50 bg-warning/10"}`}
          role="status"
        >
          <p className={`text-xs font-bold ${coverage.missing.length === 0 ? "text-success" : "text-warning-deep"}`}>
            {coverage.missing.length === 0
              ? t("نسخة الجهاز: كاملة ✓ — كل جداول البرنامج موجودة على الموبايل")
              : t("نسخة الجهاز: ناقصة — ناقص: {tables}", { tables: coverage.missing.join(" · ") })}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("النسخة اليومية التلقائية بتتحفظ لما تكون كاملة. الجداول اللي على السيرفر بس (زي الشركة والأدوار) مالهاش وجود على الموبايل ومش بتنقص النسخة.")}
          </p>
        </div>
      )}
      <PageHeader back title={t("النسخ الاحتياطي")} subtitle={repScope ? t("نسخة من شغلك انت") : t("على جهازك أو درايف")} />

      {repScope && (
        <div className="mb-2 rounded-xl border border-info/50 bg-info/10 p-3" role="status">
          <p className="text-sm font-bold text-info">{t("دي نسخة من شغلك انت")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("فيها فواتيرك وسنداتك ومصروفاتك وعهدتك وعملاؤك اللي تعاملت معاهم — ومش فيها بيانات الشركة ولا عملاء تانيين.")}
          </p>
        </div>
      )}

      {/* The phone's own mirror is the source of the lines when there is no connection, so the
          backup is complete offline. What is left here is the fact, and a repair button for a copy
          that is still short - never «نزّل البنود الأول» as a condition for taking a backup. */}
      {lines && lines.total > 0 && (
        <div className="mb-2 rounded-xl border border-border bg-card p-3" role="status">
          <p className="text-xs font-semibold text-muted-foreground">
            {lines.covered >= lines.total
              ? t("بنود الفواتير في النسخة: من الموبايل — {n} فاتورة كاملة", { n: String(lines.covered) })
              : t("بنود الفواتير في النسخة: من الموبايل لـ{covered} فاتورة من {total}، والباقي من السيرفر لما النت يكون موجود", {
                  covered: String(lines.covered),
                  total: String(lines.total),
                })}
          </p>
          {lineProgress && (
            <div className="mt-2">
              <p className="text-xs font-semibold">
                {t("نزل {rows} صف من {total} — بنود {invoices} فاتورة", {
                  rows: String(lineProgress.rows),
                  total: lineProgress.total ? String(lineProgress.total) : "؟",
                  invoices: String(lineProgress.invoices),
                })}
              </p>
              {lineProgress.retrying && (
                <p className="mt-1 text-xs font-semibold text-warning-deep">
                  {t("الشبكة وقعت — بيحاول تاني من نفس المكان. اللي نزل محفوظ، والزرار بيوقف.")}
                </p>
              )}
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{
                    width: `${lineProgress.total ? Math.min(100, Math.round((lineProgress.rows / lineProgress.total) * 100)) : 8}%`,
                  }}
                />
              </div>
            </div>
          )}
          {lines.covered < lines.total && (
            <Button variant="outline" className="mt-2 w-full" onClick={() => void refreshLines()} disabled={busy !== null && busy !== "lines"}>
              {busy === "lines" ? <Loader2 className="animate-spin" /> : <RefreshCw />}{" "}
              {busy === "lines" ? t("إيقاف (اللي نزل محفوظ)") : t("نزّل بنود الفواتير الناقصة")}
            </Button>
          )}
        </div>
      )}

      {lastAttempt && (
        <p className={`mb-2 rounded-lg border p-2 text-xs font-semibold ${lastAttempt.ok ? "border-success/50 bg-success/10 text-success" : "border-destructive/40 bg-destructive/10 text-destructive-deep"}`}>
          {lastAttempt.ok
            ? t("آخر محاولة: نجحت — {time}", { time: formatDateTime(new Date(lastAttempt.at).toISOString()) })
            : t("آخر محاولة: فشلت — {why}", { why: lastAttempt.why ?? "—" })}
        </p>
      )}
      {linesNote && (
        <p className="mb-2 rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs font-semibold leading-relaxed text-warning-deep-foreground" role="status">
          {linesNote}
        </p>
      )}
      {/* **الزرار بيتقفل على عمليته هو بس** (٣٠ ديسمبر ٢٠٢٦): `busy !== null` كان بيقفله والنسخة
        التلقائية شغالة، ولما التلقائية تعلّق على نداء شبكة الزرار يفضل مقفول طول الجلسة. */}
      <Button size="xl" className="w-full" onClick={() => void makeAndShare()} disabled={busy === "share"}>
        {busy === "share" || saving ? <Loader2 className="animate-spin" /> : <Share2 />}  {t("نسخة احتياطية")}
      </Button>
      {/* سطر ثابت: «آخر نسخة نزّلتها» أو إنه لسه ما نزّلش. النسخ اللي تحت جوه التطبيق مش بديل عنه. */}
      <p className="mt-2 text-center text-xs font-semibold leading-relaxed text-muted-foreground" role="status">
        {lastFileLine}
      </p>
      {lastBackup && (
        <p className="mt-1 text-center text-xs leading-relaxed text-muted-foreground" role="status" data-testid="last-backup">
          {backupResultText(lastBackup)}
        </p>
      )}
      {reminder !== "none" && (
        <p className="mt-1 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-center text-xs font-semibold leading-relaxed text-warning-deep-foreground">
          {reminder === "never"
            ? t("لسه ما نزّلتش نسخة على ملف — نزّل أول واحدة، النسخ اللي جوه التطبيق بتتمسح مع بيانات الموقع.")
            : t("عدّى أسبوع من غير ما تنزّل نسخة على ملف — نزّل واحدة النهاردة، النسخ اللي جوه التطبيق بتتمسح مع بيانات الموقع.")}
        </p>
      )}
      {/**
        * **حالة النسخة ظاهرة بره أي نافذة وبعد الخروج من الشاشة** (٢٨ ديسمبر ٢٠٢٦، مينا: «سواء رافع
        * نسخة أو تنزيل نسخة عشان نعرف وصل لحد فين»): نفس شكل الاسترجاع — شريط بالنسبة المئوية، سطر
        * حالة (بدأت/شغالة/وقفت على إيه)، وسطر «آخر نسخة» بيفضل مكتوب.
        */}
      {(progress || savedProgress) ? (
        (() => {
          const p = progress
            ? { state: "running" as const, table: progress.table, rows: progress.rows, done: progress.done, total: progress.total }
            : savedProgress!;
          const pct = p.total > 0 ? Math.min(100, Math.round((p.done / Math.max(1, p.total)) * 100)) : 0;
          const stateLine =
            p.state === "starting"
              ? t("النسخة بدأت — بنقرا أول جدول")
              : p.state === "stopped"
                ? t("النسخة وقفت على {table}", { table: t(backupTableLabel(p.table) ?? p.table) })
                : t("النسخة شغالة: {table} — {rows} صف", {
                    table: t(backupTableLabel(p.table) ?? p.table),
                    rows: String(p.rows),
                  });
          return (
            <div className="mt-2 rounded-lg bg-muted px-3 py-2" role="status" aria-live="polite" data-testid="backup-running">
              <p className="text-xs font-semibold">{stateLine}</p>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-border">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("جدول {done} من {total} — {pct}% · سيب الشاشة مفتوحة لحد ما تخلص", {
                  done: String(p.done),
                  total: String(p.total),
                  pct: String(pct),
                })}
              </p>
            </div>
          );
        })()
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("هيتبعت لواتساب أو درايف أو تتحفظ على الموبايل. مش بتتحمل على حسابك — ونسخة بتفضل جوه التطبيق تحت «النسخ المتاحة للاسترجاع».")}
        </p>
      )}

      {omitted > 0 && (
        <p className="mt-2 rounded-lg bg-muted px-2 py-1.5 text-xs text-muted-foreground" role="status">
          {t("{n} حركة قديمة مالهاش مالك مش داخلة في نسختك", { n: String(omitted) })}
        </p>
      )}

      {serverCopy && (
        <Button
          variant="outline"
          className="mt-2 w-full"
          onClick={() => void makeFromServer()}
          disabled={busy !== null || saving}
        >
          {busy === "server" ? <Loader2 className="animate-spin" /> : <CloudDownload />}  {t("نسخة من السيرفر")}
        </Button>
      )}

      {reportMissing && (
        <div className="mt-3 rounded-xl border border-amber-500/60 bg-amber-500/10 p-4" role="status">
          <p className="font-bold text-amber-700">{t("الاسترجاع خلص، بس قاعدة البيانات مابعتهاش تقرير")}</p>
          <p className="mt-1 text-xs leading-relaxed">
            {t("النسخة اللي على القاعدة لسه ماحدّثتش، فمقدرناش نتأكد إن كل حاجة رجعت — الأرقام اللي فوق هي كل اللي عندنا. اتأكد من المخازن وأرصدتها.")}
          </p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setReportMissing(false)}>
            {t("تمام")}
          </Button>
        </div>
      )}

      {rejectedRows.length > 0 && (
        <div className="mt-3 rounded-xl border border-warning/60 bg-warning/10 p-4" role="status">
          <p className="font-bold text-warning-deep">
            {t("دول {n} فاتورة بلا بنود ومحتاجة مراجعة. المستندات دي متسجلة بإجماليها وطرفها — البنود بس هي الناقصة.", { n: String(rejectedRows.length) })}
          </p>
          <ul className="mt-2 space-y-0.5 text-xs leading-relaxed">
            {rejectedRows.slice(0, 10).map((r) => (
              <li key={`${r.number ?? ""}-${r.at ?? ""}-${r.total}`} className="flex items-center justify-between gap-2">
                <span className="font-semibold">{r.number ?? t("بلا رقم")}</span>
                <span>{r.total.toFixed(2)}</span>
              </li>
            ))}
            {rejectedRows.length > 10 && (
              <li className="text-muted-foreground">{t("و{n} غيرهم", { n: String(rejectedRows.length - 10) })}</li>
            )}
          </ul>
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              // «تم» بيقفل العرض بس — الصفوف بتفضل في `lines-review-v1:<user>`.
              dismissLinesReview(user.id);
              setRejectedRows([]);
            }}
          >
            {t("تم، كمّل")}
          </Button>
        </div>
      )}

      {restoreLoss.length > 0 && (
        <div className="mt-3 rounded-xl border border-destructive/60 bg-destructive/5 p-4" role="alert">
          <p className="font-bold text-destructive-deep">{t("الاسترجاع خلص، بس فيه حاجات مارجعتش")}</p>
          <ul className="mt-2 space-y-1 text-xs leading-relaxed">
            {restoreLoss.map((l) => (
              <li key={l.table}>
                <span className="font-semibold">{l.label}:</span>{" "}
                {l.rows > 0 ? t("{n} سجل", { n: String(l.rows) }) : t("مارجعش")}
                {l.reason ? ` — ${l.reason}` : ""}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("الباقي اتسجل. الحاجات دي لسه في ملف النسخة اللي معاك.")}
          </p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setRestoreLoss([])}>
            {t("تمام")}
          </Button>
        </div>
      )}

      {paid || isLocalOnly() ? (
        <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t("نسخة تلقائية على الجهاز")}</p>
              <p className="text-xs text-muted-foreground">{t("مرة كل يوم لما تفتح الشاشة — من الموبايل، من غير نت")}</p>
            </div>
            <Switch
              checked={auto}
              onCheckedChange={(on) => {
                toggleAuto(on);
                // **التشغيل الفوري** (٣٠٠): التوجل كان بيفتح وما بيعملش نسخة غير تاني يوم.
                if (on) void runDaily();
              }}
              aria-label={t("نسخة تلقائية على الجهاز")}
            />
          </div>
          {newest && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("آخر نسخة على الجهاز:")} {formatDateTime(newest.createdTime)} · {formatSize(newest.size)}
            </p>
          )}
          {/**
           * **حالة النسخة باينة، مش مخمّنة** (٢٣ ديسمبر ٢٠٢٦): آخر نسخة ناجحة، عدد النسخ المحفوظة،
           * وتحذير لو آخر نسخة أقدم من ٢٤ ساعة. النسخة هي التأمين الوحيد في برنامج محلي.
           */}
          <p className="mt-1 text-xs text-muted-foreground">
            {t("آخر نسخة تلقائية:")}{" "}
            {lastAuto ? formatDateTime(new Date(lastAuto).toISOString()) : t("لسه مفيش")}
            {" · "}
            {t("عدد النسخ المحفوظة: {n}", { n: String(local.length) })}
          </p>
          {lastAuto !== null && Date.now() - lastAuto > 24 * 60 * 60 * 1000 && (
            <p className="mt-1 text-xs font-semibold text-destructive-deep">
              {t("آخر نسخة أقدم من ٢٤ ساعة — اعمل نسخة دلوقتي من الزرار تحت")}
            </p>
          )}
          {newest && newestRows !== null && (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t("أرقام النسخة:")} {t("{n} سجل", { n: String(newestRows) })}
              {newestNumbers && Object.keys(newestNumbers).length > 0 && (
                <span dir="ltr" className="tabular-nums">
                  {" · "}
                  {Object.entries(newestNumbers)
                    .map(([key, value]) => `${key}: ${value}`)
                    .join(" · ")}
                </span>
              )}
            </p>
          )}
        </div>
      ) : (
        <Link to="/settings" search={{ sec: "general" }} className="mt-3 block">
          <div className="rounded-xl border border-dashed border-border bg-card p-4 shadow-card">
            <p className="flex items-center gap-2 font-bold">
              <Lock className="size-4 shrink-0 text-muted-foreground" />
              {t("نسخة تلقائية على الجهاز")}
            </p>
            <p className="text-xs text-muted-foreground">{t("مرة كل يوم لما تفتح الشاشة — من الموبايل، من غير نت")}</p>
            <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-primary">
              {t("بتفتح بالتفعيل — اضغط هنا")}
              <ChevronLeft className="size-3.5 ltr:rotate-180" />
            </p>
          </div>
        </Link>
      )}

      {DRIVE_READY ? (
        <div className="mt-2 rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t("درايف")}</p>
              <p className={`text-xs text-muted-foreground${driveOn ? " truncate" : ""}`} dir={driveOn ? "ltr" : "rtl"}>
                {driveOn ? drive?.email : t("اربط حساب جوجل مرة واحدة، وارفع نسخة بإيدك وقت ما تحب")}
              </p>
            </div>
            {driveOn ? (
              <Button variant="outline" size="sm" className="shrink-0" onClick={() => void disconnectDrive()}>
                {t("فصل")}
              </Button>
            ) : (
              <Button size="sm" className="shrink-0" onClick={() => void connectDrive()} disabled={busy !== null}>
                {busy === "drive" ? <Loader2 className="animate-spin" /> : null}  {t("اربط درايف")}
              </Button>
            )}
          </div>
          {!driveOn && driveConnectError && (
            <p className="mt-2 rounded-lg bg-destructive/10 p-2 text-xs font-semibold leading-relaxed text-destructive-deep">
              {t("آخر محاولة ربط فشلت:")} <span dir="ltr">{driveConnectError}</span>
            </p>
          )}
          {driveOn && (
            <>
              {lastDrive && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("آخر نسخة على درايف:")} {formatDateTime(lastDrive)}
                </p>
              )}
              <Button variant="outline" className="mt-2 w-full" onClick={() => void sendToDriveNow()} disabled={busy !== null}>
                {busy === "drive" ? <Loader2 className="animate-spin" /> : <CloudDownload />}  {t("نسخة على درايف الآن")}
              </Button>
              {/**
               * **سبب فشل الرفع التلقائي بيتعرض** (٣٠ ديسمبر ٢٠٢٦). `auto-backup.ts` بيسجل السبب
               * في `drive-last-error` من ٢٩ ديسمبر، وماكانش في شاشة بتقراه: الشاشة تقول «متصل»
               * ومفيش ملف على درايف ومحدش يعرف ليه.
               */}
              {driveError && (
                <p className="mt-1 text-xs font-semibold text-destructive">
                  {t("آخر محاولة رفع على درايف فشلت:")} <span dir="ltr">{driveError}</span>
                </p>
              )}
              <Button
                variant="outline"
                className="mt-2 w-full"
                onClick={() => void loadDriveCopies()}
                disabled={busy !== null || restoring !== null}
              >
                {busy === "driveList" ? <Loader2 className="animate-spin" /> : <RefreshCw />}  {t("النسخ اللي على درايف")}
              </Button>
              {driveListError && (
                <p className="mt-1 text-xs font-semibold text-destructive">
                  {t("تعذر قراءة النسخ من درايف:")} <span dir="ltr">{driveListError}</span>
                </p>
              )}
              {driveCopies !== null && driveCopies.length === 0 && !driveListError && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("مفيش نسخ على درايف لسه — اضغط «نسخة على درايف الآن».")}
                </p>
              )}
              {/**
               * **قايمة النسخ على درايف للاسترجاع** (٣٠ ديسمبر ٢٠٢٦، مينا). كل سطر بيمشي على نفس
               * طريق نسخ الجهاز بالحرف: `startRestore` بيقرا الملف، بيفحصه (`inspectBackup`: صفوف
               * كل جدول + مجاميع الفلوس)، وبيفتح نافذة التأكيد — ومفيش كتابة قبل ما المستخدم يوافق.
               */}
              {driveCopies !== null && driveCopies.length > 0 && (
                <div className="mt-2 space-y-2">
                  {driveCopies.map((c) => (
                    <div key={c.id} className="flex items-center gap-2 rounded-xl border border-border bg-background p-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-sm font-semibold">
                          <CloudDownload className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{formatDateTime(c.createdTime)}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t("على درايف")} {c.size ? `· ${formatSize(c.size)}` : ""}
                          {c.name.includes("-partial") ? ` · ${t("نسخة ناقصة")}` : ""}
                        </p>
                      </div>
                      <Button
                        variant="info"
                        size="sm"
                        className="shrink-0"
                        onClick={() =>
                          void startRestore(`drive:${c.id}`, () => downloadDriveBackup(c.id, c.name).then(readBackupFile), c.name)
                        }
                        disabled={restoring !== null}
                      >
                        {restoring === `drive:${c.id}` ? <Loader2 className="animate-spin" /> : <HardDriveDownload />}  {t("استرجاع")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {/**
           * **السطر بيتبع الحالة** (٢٨ ديسمبر ٢٠٢٦، البوابة): كان بيقول «النسخة التلقائية شغالة: مرة
           * كل يوم لوحدها» والحساب مش مربوط أصلًا والزرار لسه «اربط درايف» — وعد بحاجة مش شغالة.
           * نفس قاعدة «مفيش رسالة بتقول حاجة مش حقيقية».
           */}
          {!driveOn ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("اربط درايف عشان النسخة التلقائية تشتغل لوحدها كل يوم.")}
            </p>
          ) : paid || isLocalOnly() ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("النسخة التلقائية على درايف شغالة: مرة كل يوم لوحدها.")}
            </p>
          ) : (
            <Link
              to="/settings"
              search={{ sec: "general" }}
              className="mt-2 flex items-center gap-1 text-xs font-semibold text-primary"
            >
              <Lock className="size-3.5 shrink-0" />
              {t("التلقائي بيتفتح بالتفعيل — النسخة اليدوية شغالة")}
              <ChevronLeft className="size-3.5 ltr:rotate-180" />
            </Link>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("درايف جاي قريب — دلوقتي استخدم نسخة الموبايل أو واتساب. النسخة اليدوية شغالة من غير درايف.")}
        </p>
      )}

      <Button variant="outline" className="mt-2 w-full" onClick={() => pickRef.current?.click()} disabled={busy !== null || restoring !== null}>
        {restoring === "file" ? <Loader2 className="animate-spin" /> : <FileUp />}  {t("استرجاع من ملف")}
      </Button>
      <input
        ref={pickRef}
        type="file"
        accept=".gz,.json,application/gzip,application/json"
        className="hidden"
        onChange={(e) => void onPick(e)}
      />
      <p className="mt-2 text-xs text-muted-foreground">{t("اختار نسخة من ملفات الموبايل أو من درايف.")}</p>

      {/**
        * **حالة الاسترجاع ظاهرة بره نافذة التأكيد** (٢٨ ديسمبر ٢٠٢٦، البوابة: ٥٠ ثانية والشاشة ما
        * بتتغيرش). العدّاد كان بيتعرض **جوه** النافذة بس — والنافذة بتتقفل أول ما الشغل يبدأ،
        * فالمستخدم ما يشوفش أي حاجة. الشريط ده بيفضل على الشاشة من أول دوسة.
        */}
      {(restoring !== null || (started && !lastRestore)) && (
        <div className="mt-2 rounded-xl border border-primary/40 bg-primary-soft p-3" data-testid="restore-running">
          <p className="text-xs font-bold">
            {restoring !== null
              ? t("الاسترجاع شغال…")
              : t("الاسترجاع بدأ {d} — لسه ما خلصش", { d: formatDateTime(new Date(started!.at).toISOString()) })}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {restoreProgress
              ? `${restoreProgress.done}/${restoreProgress.total}${restoreProgress.label ? ` · ${restoreProgress.label}` : ""}`
              : t("بنقرا الملف ونكتب على الجهاز…")}
          </p>
        </div>
      )}

      {/**
        * **آخر استرجاع بيفضل مكتوب** (٢٨ ديسمبر ٢٠٢٦): التوست بيمشي في ٢٠ ثانية، والحالة بتتشال أول ما
        * يخلص — فالشاشة كانت ترجع زي ما كانت وما حدش يعرف الاسترجاع جرى ولا لأ. السطر ده بيفضل.
        */}
      {lastRestore && !resume && (
        <p className="mt-2 rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-5 text-muted-foreground" data-testid="last-restore">
          {restoreResultText(lastRestore)}
        </p>
      )}
      {resume && (
        <div className="mt-2 rounded-xl border border-warning/40 bg-warning-soft p-3">
          <p className="text-xs font-bold text-accent-foreground">
            {t("الاسترجاع اللي قبل كده ما كمّلش — {state}", { state: restoreProgressText(resume) })}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t("اختار نفس الملف تاني، وهنكتب الجداول اللي فاضلة بس — اللي اتكتب ما بيتكررش.")}
          </p>
          <Button
            variant="outline"
            className="mt-2 w-full"
            onClick={() => resumeRef.current?.click()}
            disabled={restoring !== null}
          >
            {restoring === "resume" ? <Loader2 className="animate-spin" /> : <FileUp />}  {t("كمّل الاسترجاع")}
          </Button>
          <input
            ref={resumeRef}
            type="file"
            accept=".gz,.json,application/gzip,application/json"
            className="hidden"
            onChange={(e) => void resumeRestore(e)}
          />
        </div>
      )}

      <p className="mt-3 rounded-xl bg-warning-soft p-3 text-xs text-accent-foreground">
        {t("نصيحة: ارفع نسخة جديدة قبل استرجاع نسخة قديمة حتى لا تفقد بياناتك الأخيرة.")}
      </p>

      <div className="mt-4 mb-2 flex items-center justify-between">
        <h2 className="font-bold">{t("النسخ المتاحة للاسترجاع")}</h2>
        <Button variant="ghost" size="sm" onClick={() => void refresh(false)} disabled={busy !== null}>
          <RefreshCw className={busy === "list" ? "animate-spin" : ""} />
        </Button>
      </div>

      <div className="space-y-2">
        {local.map((c) => (
          <div key={c.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3.5 shadow-card">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <Smartphone className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{formatDateTime(c.createdTime)}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {t("على الموبايل")} {c.size ? `· ${formatSize(c.size)}` : ""}
                {" · "}
                {t("بتتمسح مع بيانات الموقع — نزّلها على ملف عشان تفضل")}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() =>
                void readLocalBackup(c.id)
                  .then((f) => shareOrDownloadFile(f))
                  .then((res) => {
                    if (res === "shared" || res === "downloaded") {
                      markBackupFileSaved(user.id, res === "downloaded" ? "download" : "share");
                      setLastFileTick((n2) => n2 + 1);
                    }
                  })
              }
              aria-label={t("مشاركة")}
            >
              <Share2 />
            </Button>
            <Button
              variant="info"
              size="sm"
              className="shrink-0"
              onClick={() => void startRestore(c.id, () => readLocalBackup(c.id).then(readBackupFile), c.name)}
              disabled={restoring !== null}
            >
              {restoring === c.id ? <Loader2 className="animate-spin" /> : <HardDriveDownload />}  {t("استرجاع")}
            </Button>
          </div>
        ))}

        {cloudMissing && (
          <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs font-semibold text-warning-deep-foreground">
            {isLocalOnly()
              ? t("نسخ الحساب مش متاحة في الوضع المحلي — اللي فوق دي نسخ الجهاز.")
              : t("نسخ الحساب مش ظاهرة دلوقتي — اللي فوق دي نسخ الجهاز بس. افتح الشاشة وانت متصل عشان تشوفهم.")}
          </p>
        )}

        {cloud.map((c) => (
          <div key={c.id} className="flex items-center gap-2 rounded-xl border border-dashed border-border bg-card p-3.5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <CloudDownload className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{formatDateTime(c.createdTime)}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {t("على الحساب — نسخة قديمة، مش بتتحدث")} {c.size ? `· ${formatSize(c.size)}` : ""}
              </p>
            </div>
            <Button
              variant="info"
              size="sm"
              className="shrink-0"
              onClick={() => void startRestore(c.id, () => readCloudBackup(c.id), c.name)}
              disabled={restoring !== null}
            >
              {restoring === c.id ? <Loader2 className="animate-spin" /> : <CloudDownload />}  {t("استرجاع")}
            </Button>
          </div>
        ))}

        {loaded && local.length === 0 && cloud.length === 0 && (
          <EmptyState>{t("مفيش نسخ لسه — دوس «نسخة احتياطية»")}</EmptyState>
        )}
        {!loaded && busy === "list" && <EmptyState>{t("جارٍ التحميل...")}</EmptyState>}
      </div>

      {fileInfo && (
        <div className="mt-3 rounded-xl border border-border bg-card p-3 text-xs shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">{t("الملف اللي في إيدك")}</span>
            <Button size="sm" variant="ghost" onClick={() => setFileInfo(null)}>
              {t("قفل")}
            </Button>
          </div>
          <p className="truncate text-xs text-muted-foreground" dir="ltr">{fileInfo.label}</p>
          <p className="mt-1 leading-relaxed">
            {t("تاريخ النسخة:")}{" "}
            <b>{fileInfo.info.exportedAt ? formatDateTime(fileInfo.info.exportedAt) : t("غير مكتوب في الملف")}</b>
            {" — "}
            {t("الجداول:")} <b>{fileInfo.info.tables.length}</b>
            {" — "}
            {t("السجلات:")} <b>{fileInfo.info.totalRows}</b>
          </p>
          <table className="mt-2 w-full">
            <tbody>
              {fileInfo.info.tables.map((row) => (
                <tr key={row.table}>
                  <td className="py-0.5 text-start">{backupTableLabel(row.table)}</td>
                  <td className="py-0.5 text-center font-bold">{row.rows}</td>
                  <td className="py-0.5 text-end tabular-nums" dir="ltr">
                    {Object.entries(fileNumbers?.money ?? {})
                      .filter(([key]) => key.startsWith(`${row.table}.`))
                      .map(([key, value]) => `${key.slice(row.table.length + 1)}: ${value}`)
                      .join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {fileInfo.info.warning && (
            <p className="mt-2 text-xs font-semibold leading-relaxed text-warning-deep">{fileInfo.info.warning}</p>
          )}
          {fileItems && !fileItems.ok && (
            <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs font-bold leading-relaxed text-destructive-deep">
              {itemsCoverageLine(fileItems)}
            </p>
          )}
          <ProductsRestorePreview parsed={fileInfo.parsed} />
          <Button className="mt-2 w-full" size="sm" onClick={() => void restoreOnPhone()} disabled={restoring === "phone"}>
            {restoring === "phone" ? <Loader2 className="animate-spin" /> : <HardDriveDownload />}
            {t("رجّع النسخة على الموبايل")}
          </Button>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t("من غير سيرفر: الملف بيتكتب على الجهاز، والشاشات بتقرا منه.")}
          </p>
          {localRestore && (
            <div className="mt-2 rounded-lg bg-muted p-2 text-xs leading-relaxed">
              <p className="font-bold">
                {t("رجعت {n} سجل على الموبايل", { n: String(localRestore.totalRows) })}
              </p>
              {localRestore.missing.length > 0 && (
                <p className="font-semibold text-warning-deep">
                  {t("ناقص في الملف: {list}", { list: localRestore.missing.map((m) => backupTableLabel(m)).join("، ") })}
                </p>
              )}
              {/*
                اللي في الملف وما نزلش: الاسم والعدد. ده اللي كان بيتقال «تم» وهو ناقص.
              */}
              {[...localRestore.notLanded, ...localRestore.failed].length > 0 && (
                <p className="font-semibold text-destructive-deep">
                  {t("في الملف وما نزلش: {list}", {
                    list: [...localRestore.notLanded, ...localRestore.failed]
                      .map((g) => `${backupTableLabel(g.table)} (${g.rows})`)
                      .join("، "),
                  })}
                </p>
              )}
              {Object.keys(localRestore.cleaned).length > 0 && (
                <p className="text-muted-foreground">
                  {t("اتشال في التنضيف: {list}", {
                    list: Object.entries(localRestore.cleaned)
                      .map(([table, n]) => `${backupTableLabel(table)} (${n})`)
                      .join("، "),
                  })}
                </p>
              )}
              {localRestore.skipped.length > 0 && (
                <p className="text-muted-foreground">
                  {t("اتخطى (مالوش مكان على الجهاز): {list}", { list: localRestore.skipped.map((m) => backupTableLabel(m)).join("، ") })}
                </p>
              )}
              {/*
                الحكم بالأرقام: اللي على الجهاز بعد الاسترجاع مقابل اللي في الملف — أعداد صفوف ومجاميع
                فلوس، مش «شكلها تمام». أي فرق بيتقال بالاسم والقيمتين.
              */}
              {localRestore.verified ? (
                <p className="font-semibold text-success">
                  {t("مطابق: {n} سجل و{cols} عمود فلوس — نفس أرقام الملف بالحرف", {
                    n: String(localRestore.fileNumbers.totalRows),
                    cols: String(Object.keys(localRestore.fileNumbers.money).length),
                  })}
                </p>
              ) : (
                <div className="font-semibold text-destructive-deep">
                  <p>{t("مش مطابق — دي الفروق بين الملف واللي على الجهاز:")}</p>
                  <ul className="mt-0.5 space-y-0.5">
                    {localRestore.diffs.slice(0, 12).map((line) => (
                      <li key={line} dir="ltr" className="tabular-nums">{line}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!askNoCheck}
        destructive={false}
        onOpenChange={(o) => {
          if (!o) setAskNoCheck(null);
        }}
        title={t("مش قادر أتأكد من السندات")}
        description={
          <div className="space-y-2 text-start">
            <p>
              {t("قراءة السندات اللي على حسابك فشلت — مش قادر أعرف أنهي سند موجود بالفعل. لو كمّلت، ممكن السندات تتكتب مرتين.")}
            </p>
            <p className="text-xs text-muted-foreground">{t("الأفضل تجرّب تاني والنت شغال.")}</p>
            <button
              type="button"
              className="text-xs font-semibold text-destructive-deep underline"
              onClick={() => {
                const pending = askNoCheck;
                setAskNoCheck(null);
                if (pending) void doRestore(pending, { proceedWithoutVoucherCheck: true });
              }}
            >
              {t("كمّل على مسؤوليتي — عارف إن ممكن يتكرر")}
            </button>
          </div>
        }
        confirmLabel={t("جرّب تاني")}
        onConfirm={() => {
          const pending = askNoCheck;
          setAskNoCheck(null);
          if (pending) void doRestore(pending);
        }}
      />

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => {
          if (!o) {
            setConfirm(null);
            setCounts(null);
          }
        }}
        title={t("استرجاع نسخة")}
        description={
          <div className="space-y-2 text-start">
            <p>{isLocalOnly()
              ? t("هيضيف من النسخة اللي مش موجود عندك، ويسيب اللي عندك زي ما هو. مش هيتمسح أي شيء — ومن غير نت.")
              : t("هيضيف من النسخة اللي مش موجود عندك، ويسيب اللي عندك زي ما هو. مش هيتمسح أي شيء. محتاج نت عشان يرجع البيانات على حسابك.")}</p>
            <p className="truncate text-xs text-muted-foreground" dir="ltr">{confirm?.label}</p>
            {counts && (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="text-start font-normal"></th>
                    <th className="font-normal">{t("الآن")}</th>
                    <th className="font-normal">{t("في النسخة")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([k, label]) => (
                    <tr key={k}>
                      <td className="text-start">{t(label)}</td>
                      <td className="text-center">{counts.current[k] ?? 0}</td>
                      <td className="text-center font-bold">{counts.incoming[k] ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {Number(counts?.conflicts?.["invoices_by_number"] ?? 0) > 0 && (
              <p className="text-xs font-semibold leading-relaxed text-warning-deep">
                {t("{n} فاتورة في النسخة رقمها موجود عندك بالفعل — هتتخطى هي وبنودها.", { n: String(counts?.conflicts?.["invoices_by_number"] ?? 0) })}
              </p>
            )}
            {confirm?.partial && (
              <p className="text-xs font-semibold leading-relaxed text-warning-deep">{confirm.partial}</p>
            )}
            {confirmItems && !confirmItems.ok && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs font-bold leading-relaxed text-destructive-deep">
                {itemsCoverageLine(confirmItems)}
              </p>
            )}
            {confirm?.newer && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs font-bold leading-relaxed text-destructive-deep">{confirm.newer}</p>
            )}
            {confirm?.company && (
              <p className="text-xs font-semibold leading-relaxed text-warning-deep">{confirm.company}</p>
            )}
            {restoreProgress && (
              <div className="space-y-1" aria-live="polite">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((restoreProgress.done / Math.max(restoreProgress.total, 1)) * 100)}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {restoreProgress.done}/{restoreProgress.total} {restoreProgress.label ? `· ${t(restoreProgress.label.replace(/ \(\d+\/\d+\)$/, ""))}` : ""}
                </p>
              </div>
            )}
            <p className="font-bold">{t("هذا الإجراء لا يمكن التراجع عنه. هل أنت متأكد؟")}</p>
          </div>
        }
        confirmLabel={t("استرجاع")}
        onConfirm={() => void doRestore()}
      />
    </div>
  );
}
