import { showsQueueWords } from "@/lib/local-only";
import { Switch } from "@/components/ui/switch";
import { rememberLock } from "@/lib/settings-fallback";
import { askConfirm } from "@/components/app/ask-confirm";
import { PendingScreen } from "@/components/app/PendingScreen";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { activeCompanyId } from "@/lib/scope";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState, useRef, useMemo, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Building2,
  Bell,
  Sparkles,
  Tag,
  Headset,
  Info,
  MessageCircle,
  Facebook,
  SlidersHorizontal,
  ClipboardList,
  Lock,
  LockOpen,
  Printer,
  ShieldCheck,
  Trash2,
  Coins,
  Languages,
  LogOut,
  MonitorSmartphone,
  Moon,
  Percent,
  Save,
  Sun,
  UserCog,
  Link2,
  ChevronLeft,
  RefreshCw,
  Gauge,
  Mail,
  TriangleAlert,
} from "lucide-react";
import {
  deleteMyAccount,
  logoUrl,
  mirrorSettingsOnDevice,
  saveSettings,
  setNotifyThresholds,
  installStatsQuery,
  settingsQuery,
  teamQuery,
  saveCompanyLogo,
  uploadLogo,
} from "@/lib/data";
import { flushSettings, queueSettings } from "@/lib/settings-sync";
import type { AppSettings } from "@/lib/types";
import { isNetworkFailure, isOnline, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { writeOrQueue } from "@/lib/write-queue";
import { dropPendingLogo, getPendingLogo, putPendingLogo } from "@/lib/pending-logo";
import { rememberPendingLogoFile, setPendingLogo, shareOrDownloadFile } from "@/lib/share";
import {
  getLogoSize,
  getPaper,
  getPrintRoute,
  getTextSize,
  PAPERS,
  setLogoSize,
  setPaper,
  setPrintRoute,
  setTextSize,
  SIZES,
  type Paper,
  type PrintRoute,
  type SizeStep,
} from "@/lib/print-settings";
import { rawbtSupported } from "@/lib/rawbt";
import { canSeeInstallStats, installStats } from "@/lib/install-stats";
import { printerLabel, savedPrinterConfig, type SavedPrinter } from "@/lib/receipt-printer";
import { useNotLoaded } from "@/lib/offline-status";
import { DangerFlow } from "@/components/app/DangerFlow";
import {
  CLEAR_COPY_WARNINGS,
  CLEAR_COPY_WORD,
  DELETE_ACCOUNT_WARNINGS,
  DELETE_ACCOUNT_WORD,
} from "@/lib/danger-warnings";
import { backupFile, saveLocalBackup } from "@/lib/backup";
import { DeleteDataDialog } from "@/components/app/DeleteDataDialog";
import { mayPush } from "@/lib/local-only";
import { OrderLinkCard } from "@/components/app/OrderLinkCard";
import { PrinterDialog } from "@/components/app/PrinterDialog";
import { SubscriptionCard } from "@/components/app/SubscriptionCard";
import { hashPin } from "@/lib/pin";
import { clearOfflineMirror, lastLiveAtSnapshot } from "@/lib/offline-cache";
import { appBuildId } from "@/lib/offline-routes";
import { APP_VERSION_NAME } from "@/lib/about";
import { readQueue } from "@/lib/offline-queue";
import { isLocalOnly } from "@/lib/local-only";
import { auditInvoicesWithoutParty, partyAuditLine } from "@/lib/party-audit";
import { docCountsQuery, invoicesQuery, partiesQuery } from "@/lib/data";
import { readWrites } from "@/lib/write-queue";
import { openWhatsapp, rememberLogoFile } from "@/lib/share";
import { navReport, navStats, readNavList, type NavEntry, screenName } from "@/lib/nav-timing";
import { readAppMemory, readPeak } from "@/lib/memory-usage";
import { openExternal } from "@/lib/native-bridge";
import { featureUnlocked } from "@/lib/license";
import { PUBLIC_ORDER_LIVE, publicOrderLink } from "@/lib/public-order";

/** Technical support WhatsApp (the app owner's number). */
const SUPPORT_WHATSAPP = "+201227525066";
// صفحة البرنامج على فيسبوك. لينك شير مش لينك الصفحة الدائم، بس هو اللي عندنا.
/** The program's support inbox, next to WhatsApp and Facebook. */
const SUPPORT_EMAIL = "almandoubapp@gmail.com";
import { getLang, SELECTABLE_LANGUAGES, setLang, t, type Lang } from "@/lib/i18n";
import { LanguageValue } from "@/components/app/LanguageValue";
import { userMessage } from "@/lib/user-error";
import { supabase } from "@/integrations/supabase/client";
import { lockNow } from "@/lib/lock";
import { getTheme, setTheme, subscribeTheme, type Theme } from "@/lib/theme";
import {
  CURRENCY_CODES,
  currencyName,
  defaultCurrencySymbol,
  codeForSymbol,
} from "@/lib/currencies";
import { formatDateLong, formatDateTime } from "@/lib/format";
import { buildInfo, buildLabelOf, buildTimeLabel } from "@/lib/build-info";
import { FACEBOOK_PAGE_URL } from "@/lib/about";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TeamSection } from "@/components/app/TeamSection";
import {
  clearCrashLog,
  memoryNow,
  readCrashLog,
  readMemoryLog,
  type CrashEntry,
} from "@/lib/crash-log";
import { clearStocktakeTrace, readStocktakeTrace, stocktakeTraceText } from "@/lib/stocktake-trace";
import { readScreenCost, screenCostText } from "@/lib/screen-cost";
import { clearLaunchLog, readLaunchLog, type LaunchEntry } from "@/lib/launch-log";
import { PermissionsSection } from "@/components/app/PermissionsSection";
import { useSignOut } from "@/hooks/use-sign-out";
import { useAllowed, useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "الإعدادات — المندوب" },
      {
        name: "description",
        content: "اللغة والعملة والحماية وبيانات الشركة والمندوب ونوع التسعير وتذييل الفاتورة.",
      },
      { property: "og:title", content: "الإعدادات — المندوب" },
      { property: "og:description", content: "إعدادات اللغة والعملة والحماية والشركة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // الشاشة ترسم من الجهاز فورًا، والقراءتين بيكمّلوا في الخلفية (قاعدة مينا: مفيش انتظار نت قبل الرسم).
  loader: ({ context: { queryClient } }) => {
    void queryClient.ensureQueryData(settingsQuery()).catch(() => null);
    void queryClient.ensureQueryData(teamQuery()).catch(() => null);
  },
  validateSearch: (search: Record<string, unknown>) => ({
    sec: typeof search["sec"] === "string" ? (search["sec"] as string) : undefined,
  }),
  /**
   * **الإعدادات ما تبقاش فاضية وهي بتحمّل** (٢٣ ديسمبر ٢٠٢٦): الأقسام بتقرا بـ`useSuspenseQuery`،
   * ومن غير شاشة انتظار على المسار كانت بتعرض بياض لحد ما الإعدادات توصل — بالظبط على
   * `settings?sec=account` اللي المراجع وقف عليه.
   */
  pendingComponent: PendingScreen,
  component: SettingsPage,
});

/** Settings home: one tile per section; tapping a tile opens that section's page. */
const SECTIONS = [
  {
    key: "general",
    title: "عام",
    sub: "اللغة والمظهر والعملة",
    icon: SlidersHorizontal,
    tile: "bg-tile-1",
  },
  {
    key: "account",
    title: "حسابك",
    // «اربط بريدك» تحت بريد مربوط بالفعل تناقض؛ الوصف بيقول اللي جواه بدل ما يطلب حاجة.
    sub: "البريد والجهاز",
    icon: UserCog,
    tile: "bg-tile-2",
  },
  {
    key: "company",
    title: "الشركة والفريق",
    sub: "الشركة والمندوب والفريق",
    icon: Building2,
    tile: "bg-tile-3",
  },
  {
    key: "permissions",
    title: "الصلاحيات",
    sub: "مين يشوف إيه ويعمل إيه",
    icon: ShieldCheck,
    tile: "bg-tile-3",
  },
  {
    key: "printing",
    title: "الطباعة",
    sub: "مقاس الورق وتذييل الفاتورة",
    icon: Printer,
    tile: "bg-tile-5",
  },
  {
    key: "security",
    title: "الأمان",
    sub: "قفل البرنامج والخصوصية",
    icon: Lock,
    tile: "bg-tile-7",
  },
  // **«قياسات التنقل» مش مكانها إعدادات التاجر** (٢٣ ديسمبر ٢٠٢٦): أداة قياس بتلخبطه. الشاشة
  // نفسها لسه على مسارها للمطوّر، بس مفيش مربع بيوصلها من الإعدادات.
  {
    // **مربع لوحده على الشبكة الرئيسية** (٢٠ ديسمبر ٢٠٢٦، مينا: البرنامج بيقفل وهو بيكتب). اللي
    // بيقول «البرنامج بيقفل» لازم يلاقي السجل في ضغطة واحدة، مش جوّا «عام» ولا «الدعم».
    key: "errors",
    title: "سجل الأخطاء",
    sub: "لو البرنامج قفل أو عمل حاجة غريبة",
    icon: TriangleAlert,
    tile: "bg-tile-7",
  },
  {
    key: "support",
    title: "الدعم والخصوصية",
    sub: "الدعم الفني وبياناتك",
    icon: Headset,
    tile: "bg-tile-9",
  },
] as const;

const LOCK_TIMEOUTS = [-1, 0, 1, 5, 15, 30] as const;
const PIN_RE = /^\d{4,8}$/;

function Section({
  icon,
  title,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">
        {icon}
        {title}
      </div>
      {hint && <p className="-mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      {children}
    </section>
  );
}

/**
 * قياس التنقل على موبايله هو: آخر/متوسط/أسوأ زمن لكل شاشة من آخر 50 تنقل.
 *
 * الأرقام دي بتتسجل في الخلفية (نداءين وقت لكل تنقل، وكتابة مؤجّلة واحدة) — مفيش أي عمل على مسار
 * الرسم. النص بيتنسخ أو بيتشارك عشان يتبعت زي ما هو.
 */
function NavTimingPanel() {
  const [rows, setRows] = useState<NavEntry[]>(() => readNavList());
  const stats = navStats(rows);
  const report = navReport(rows);
  const [copied, setCopied] = useState(false);
  /**
   * **الرقم اللي مينفعش يتقدّر من عندنا** (٢٠ ديسمبر ٢٠٢٦، طلب مينا): عدد الصفوف المحمّلة في الذاكرة
   * وحجم الذاكرة، من جهازه هو. الصفوف بتتحسب من كاش الاستعلامات — كل قايمة محمّلة بطولها.
   */
  const qc = useQueryClient();
  const loaded = useMemo(() => {
    const perList: Array<{ key: string; rows: number }> = [];
    let total = 0;
    for (const q of qc.getQueryCache().getAll()) {
      if (!Array.isArray(q.state.data)) continue;
      const n = (q.state.data as unknown[]).length;
      if (n === 0) continue;
      perList.push({ key: String(q.queryKey[0] ?? "?"), rows: n });
      total += n;
    }
    perList.sort((a, b) => b.rows - a.rows);
    return { total, perList: perList.slice(0, 6) };
  }, [qc, rows]);
  const heap = (() => {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
    const used = mem?.usedJSHeapSize;
    return typeof used === "number" ? Math.round((used / 1024 / 1024) * 10) / 10 : null;
  })();
  const [pss, setPss] = useState<number | null>(null);
  const [peak, setPeak] = useState<number>(() => readPeak());
  useEffect(() => {
    let alive = true;
    void readAppMemory().then((mb) => {
      if (!alive || mb === null) return;
      setPss(mb);
      setPeak(readPeak());
    });
    return () => {
      alive = false;
    };
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error(t("تعذر النسخ — اكتب الأرقام من الشاشة"));
    }
  };
  return (
    <Section
      icon={<Gauge className="size-5 text-primary" />}
      title={t("قياسات التنقل")}
      hint={t("آخر 50 تنقل على الموبايل ده — من لحظة الضغط لحد أول رسم للشاشة الجديدة")}
    >
      {/* الصفوف المحمّلة والذاكرة: الأرقام اللي بتقول الوزن من الجهاز نفسه. */}
      <div className="mb-2 space-y-1 rounded-xl bg-secondary/40 p-3 text-xs">
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{t("صفوف محمّلة في الذاكرة")}</span>
          <span className="font-semibold tabular-nums" dir="ltr">
            {loaded.total.toLocaleString("en-US")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{t("ذاكرة مستخدمة")}</span>
          <span className="font-semibold tabular-nums" dir="ltr">
            {heap === null ? t("المتصفح مش بيقولها") : `${heap} MB`}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{t("ذاكرة البرنامج")}</span>
          <span className="font-semibold tabular-nums" dir="ltr">
            {pss === null ? t("مش متاحة برّه التطبيق") : `${pss} MB`}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">{t("أعلى ذاكرة من آخر فتحة")}</span>
          <span className="font-semibold tabular-nums" dir="ltr">
            {peak > 0 ? `${peak} MB` : t("—")}
          </span>
        </div>
        {loaded.perList.map((l) => (
          <div
            key={l.key}
            className="flex items-center justify-between gap-3 text-muted-foreground"
          >
            <span dir="ltr">{l.key}</span>
            <span className="tabular-nums" dir="ltr">
              {l.rows.toLocaleString("en-US")}
            </span>
          </div>
        ))}
      </div>
      {stats.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("لسه مفيش تنقلات متسجلة — افتح كام شاشة وارجع هنا")}
        </p>
      ) : (
        <div className="space-y-2">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-start">{t("الشاشة")}</th>
                <th className="py-1 text-center">{t("آخر (مللي ثانية)")}</th>
                <th className="py-1 text-center">{t("متوسط (مللي ثانية)")}</th>
                <th className="py-1 text-center">{t("أسوأ (مللي ثانية)")}</th>
                <th className="py-1 text-center">{t("مرات")}</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.screen} className="border-t border-border/60">
                  <td className="py-1 text-start font-semibold">{screenName(s.screen)}</td>
                  <td className="py-1 text-center tabular-nums">{s.last}</td>
                  <td className="py-1 text-center font-bold tabular-nums">{s.avg}</td>
                  <td className="py-1 text-center tabular-nums">{s.worst}</td>
                  <td className="py-1 text-center tabular-nums">{s.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">
            {t(
              "الأرقام بالمللي ثانية — أقل = أسرع. متوسط أعلى من 1000 يعني الشاشة دي بتاخد أكتر من ثانية على الموبايل ده.",
            )}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => setRows(readNavList())}>
              <RefreshCw /> {t("تحديث")}
            </Button>
            <Button onClick={() => void copy()}>{copied ? t("اتنسخت") : t("انسخ الأرقام")}</Button>
          </div>
        </div>
      )}
    </Section>
  );
}

/**
 * **سجل الأخطاء** (٢٠ ديسمبر ٢٠٢٦، مينا: «بكتب الفاتورة ويطلع منها»).
 *
 * البرنامج كان بيقفل من غير أثر: مفيش حاجة على الجهاز تقول إيه اللي حصل ولا في أي شاشة. السجل ده
 * محلي بحت — آخر ٢٠ خطأ، ومعاهم الشاشة والوقت وذاكرة الـWebView — وبيتشال بزرار.
 */
function CrashLogBlock() {
  const [rows, setRows] = useState<CrashEntry[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => setRows(readCrashLog()), []);
  const memory = memoryNow();
  /**
   * **عدّاد الذاكرة كل دقيقة** (٢٢ ديسمبر ٢٠٢٦، مينا: البرنامج بيطلع من نفسه وبيتقفل). الهدف اللي
   * اتفقنا عليه **أقل من ٥٠ ميجا**؛ السطور دي بتقول الرقم الحقيقي من جهازه كل دقيقة وآخر شاشة كان
   * عليها، عشان لو النظام قتل البرنامج نعرف كان واقف على كام.
   */
  const memRows = readMemoryLog();
  const peak = memRows.reduce((max, r) => Math.max(max, r.peakMB || 0, r.usedMB || 0), 0);
  /**
   * **النسخ بياخد كل حاجة مع بعض** (٢٢ ديسمبر ٢٠٢٦): الخطأ + ذاكرة آخر ٤٠ قياس + سجل إعادة
   * التشغيل (آخر شاشة ومسودة مفتوحة) + علامة الموت. مينا بيبعت نص واحد ونشوف السبب من جهازه بدل
   * ما نسأله «كان على أنهي شاشة».
   */
  const text = [
    rows
      .map(
        (r) =>
          `${new Date(r.at).toLocaleString("en-GB")} · ${r.kind} · ${r.screen ?? "—"}\n${r.message}${r.stack ? `\n${r.stack}` : ""}`,
      )
      .join("\n\n") || "مفيش أخطاء مسجلة",
    "",
    "— الذاكرة —",
    memRows
      .slice(0, 12)
      .map(
        (r) =>
          `${new Date(r.at).toLocaleString("en-GB")} · ${r.usedMB} / ${r.limitMB} ${t("ميجا")} · ${t("الذروة")} ${r.peakMB} · ${r.screen ?? "—"}`,
      )
      .join("\n") || "مفيش قياسات",
    "",
    "— إعادة التشغيل —",
    readLaunchLog()
      .slice(-10)
      .map(
        (r) =>
          `${new Date(r.at).toLocaleString("en-GB")} · ${r.kind} · ${r.screen || "—"}${r.draft ? " · draft" : ""}`,
      )
      .join("\n") || "مفيش سطور",
  ].join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text || "مفيش أخطاء مسجلة");
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error(t("تعذر النسخ — اكتب الرسالة من الشاشة"));
    }
  };
  return (
    <Section
      icon={<TriangleAlert className="size-5 text-primary" />}
      title={t("سجل الأخطاء")}
      hint={t("آخر 20 خطأ على الموبايل ده — بيتسجلوا على الجهاز وبس، ومش بيتبعتوا لأي مكان")}
    >
      <div className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-secondary/40 p-3 text-xs">
        <span className="text-muted-foreground">{t("ذاكرة البرنامج")}</span>
        <span className="font-semibold tabular-nums" dir="ltr">
          {memory ? `${memory.usedMB} / ${memory.limitMB} MB` : t("المتصفح مش بيقولها")}
        </span>
      </div>
      {memRows.length > 0 && (
        <div className="mb-2 rounded-xl border border-border p-2 text-xs">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-semibold">
              {t("عدّاد الذاكرة كل دقيقة")} ·{" "}
              <span dir="ltr">
                {t("الذروة")} {Math.round(peak * 10) / 10} MB
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard
                  .writeText(
                    memRows
                      .map(
                        (r) =>
                          `${new Date(r.at).toLocaleTimeString("en-GB")} · ${r.usedMB} MB · ${t("الذروة")} ${r.peakMB} · ${r.screen ?? "—"}`,
                      )
                      .join("\n"),
                  )
                  .then(() => toast.success(t("اتنسخ")))
                  .catch(() => toast.error(t("تعذر النسخ — اكتب الرسالة من الشاشة")));
              }}
            >
              {t("انسخ")}
            </Button>
          </div>
          <p className="text-muted-foreground">
            {t("الهدف: أقل من 50 ميجا. الرقم بيتقاس كل دقيقة وآخر شاشة معاه.")}
          </p>
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-xs" dir="ltr">
            {memRows
              .slice(0, 12)
              .map(
                (r) =>
                  `${new Date(r.at).toLocaleTimeString("en-GB")} · ${r.usedMB} MB · ${t("الذروة")} ${r.peakMB} · ${r.screen ?? "—"}`,
              )
              .join("\n")}
          </pre>
        </div>
      )}
      <div className="mb-2 rounded-xl border border-border p-2 text-xs">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="font-semibold">{t("تتبع الجرد")}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void navigator.clipboard
                .writeText(stocktakeTraceText() || t("مفيش تتبع جرد مسجل"))
                .then(() => toast.success(t("اتنسخ")))
                .catch(() => toast.error(t("تعذر النسخ — اكتب الرسالة من الشاشة")));
            }}
          >
            {t("انسخ")}
          </Button>
        </div>
        <p className="text-muted-foreground">
          {t(
            "آخر خطوات الجرد على الجهاز: الإدخال · التغييرات · الاعتماد · الكتابة · القراءة بعد الكتابة",
          )}
        </p>
        {readStocktakeTrace().length > 0 && (
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-xs" dir="ltr">
            {readStocktakeTrace()
              .slice(-8)
              .map((r) => `st:${r.step} · ${r.text}`)
              .join("\n")}
          </pre>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() => {
            clearStocktakeTrace();
            toast.success(t("اتمسح"));
          }}
        >
          {t("امسح التتبع")}
        </Button>
      </div>
      {readScreenCost().length > 0 && (
        <div className="mb-2 rounded-xl border border-border p-2 text-xs">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-semibold">{t("قياسات الشاشات")}</span>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(screenCostText())
                    .then(() => toast.success(t("اتنسخ")))
                    .catch(() => toast.error(t("تعذر النسخ — اكتب الرسالة من الشاشة")));
                }}
              >
                {t("انسخ")}
              </Button>
              {/*
                **مشاركة القياس** (٢٢ ديسمبر ٢٠٢٦): النسخ لوحده ما بيفيدش من على الموبايل. الزرار ده
                بيبعت نفس النص على واتساب/أي حاجة — عشان الأرقام توصل من جهازه هو، مش تقدير من عندنا.
              */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const text = screenCostText();
                  if (!text) {
                    toast.error(t("مفيش قياسات لسه — افتح كام شاشة وجرّب"));
                    return;
                  }
                  void shareOrDownloadFile(
                    new File([text], "screen-cost.txt", { type: "text/plain" }),
                  )
                    .then((how) => {
                      if (how === "downloaded") toast.success(t("تم تنزيل الملف"));
                    })
                    .catch(() => toast.error(t("تعذر الإرسال — جرّب «انسخ»")));
                }}
              >
                {t("شارك")}
              </Button>
            </div>
          </div>
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-xs" dir="ltr">
            {readScreenCost()
              .slice(-6)
              .map((r) => `${r.screen} · ${r.text}`)
              .join("\n")}
          </pre>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("مفيش أخطاء مسجلة")}</p>
      ) : (
        <div className="space-y-2">
          {rows
            .slice(-5)
            .reverse()
            .map((r) => (
              <div
                key={`${r.at}-${r.message.slice(0, 12)}`}
                className="rounded-xl border border-border p-2 text-xs"
              >
                <p className="text-muted-foreground" dir="ltr">
                  {new Date(r.at).toLocaleString("en-GB")} · {r.screen ?? "—"}
                </p>
                <p className="mt-1 font-semibold break-words">{r.message}</p>
              </div>
            ))}
          <p className="text-xs text-muted-foreground">
            {t("المعروض آخر 5 من {n}", { n: String(rows.length) })}
          </p>
        </div>
      )}
      <LaunchLogList />
      <div className="mt-2 flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void copy()}
          disabled={rows.length === 0}
        >
          {copied ? t("اتنسخ") : t("انسخ السجل")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            clearCrashLog();
            setRows([]);
          }}
          disabled={rows.length === 0}
        >
          {t("امسح السجل")}
        </Button>
      </div>
    </Section>
  );
}

/**
 * **سجل إعادة التشغيل** (٢٠ ديسمبر ٢٠٢٦): «البرنامج بيطلع من الفاتورة لوحده» وسجل الأخطاء فاضي —
 * يعني الخروج مش استثناء، أندرويد بيقتل الـWebView. السطور دي بتقول آخر شاشة كان فيها ومسودة كانت
 * مفتوحة ولا لأ، عشان السبب يتحدد من جهازه.
 */
function LaunchLogList() {
  const [rows, setRows] = useState<LaunchEntry[]>([]);
  useEffect(() => setRows(readLaunchLog()), []);
  const word: Record<LaunchEntry["kind"], string> = {
    start: "بداية",
    hidden: "خبْو",
    visible: "رجوع",
    keyboard: "كيبورد",
  };
  return (
    <div className="mt-3 border-t border-border pt-2">
      <p className="mb-1 text-xs font-bold">{t("سجل إعادة التشغيل")}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("مفيش سطور لسه")}</p>
      ) : (
        <div className="space-y-1">
          {rows
            .slice(-8)
            .reverse()
            .map((r) => (
              <p key={`${r.at}-${r.kind}`} className="text-xs text-muted-foreground" dir="ltr">
                {new Date(r.at).toLocaleString("en-GB")} · {word[r.kind]} · {r.screen || "—"}
                {r.draft ? " · draft" : ""}
              </p>
            ))}
        </div>
      )}
      <Button
        variant="outline"
        size="sm"
        className="mt-2"
        onClick={() => {
          clearLaunchLog();
          setRows([]);
        }}
        disabled={rows.length === 0}
      >
        {t("امسح سجل التشغيل")}
      </Button>
    </div>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <h2 className="px-1 pt-3 text-xs font-bold text-muted-foreground">{children}</h2>;
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function timeoutLabel(m: number) {
  if (m === -1) return t("عند إعادة فتح البرنامج فقط");
  if (m === 0) return t("فور الخروج من البرنامج");
  return t("بعد {n} دقيقة بدون استخدام", { n: String(m) });
}

/** Manager notification thresholds (admins only; hidden for reps and older databases). */
function NotifySection() {
  const { data } = useQuery(teamQuery());
  const qc = useQueryClient();
  const me = data?.me ?? null;
  const company = data?.company ?? null;
  const isAdmin = me?.role === "owner" || me?.role === "manager";
  const [over, setOver] = useState(0);
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  if (!isAdmin || !company) return null;
  if (!loaded) {
    setOver(Number(company.notify_invoice_over ?? 5000));
    setPct(Number(company.notify_discount_pct ?? 3));
    setLoaded(true);
  }

  const save = async () => {
    setBusy(true);
    try {
      const how = await writeOrQueue({
        op: "notify_thresholds",
        args: {
          companyId: company.id,
          invoiceOver: Math.max(over, 0),
          discountPct: Math.min(Math.max(pct, 0), 100),
        },
      });
      // الحفظ اتم على الجهاز خلاص: تحديث القايمة بيمشي في الخلفية، والزرار ما يستناش الشبكة.
      void qc.invalidateQueries({ queryKey: ["team"] });
      toast.success(
        how === "queued"
          ? showsQueueWords()
            ? t("التنبيهات اتحفظت على الموبايل — هتتبعت لوحدها")
            : t("التنبيهات اتحفظت على الجهاز")
          : t("تم حفظ التنبيهات"),
      );
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ — جرّب تاني"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center gap-2 font-bold">
        <Bell className="size-5 text-warning-deep" /> {t("تنبيهات المدير")}
      </div>
      <p className="-mt-1.5 text-xs text-muted-foreground">
        {t("يصلك تنبيه في شاشة التنبيهات عند تجاوز هذه الحدود. صفر يعني إيقاف التنبيه.")}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("فاتورة بيع أكبر من")} htmlFor="ntf-over">
          <NumberField id="ntf-over" value={over} onValue={setOver} />
        </Field>
        <Field label={t("خصم ٪ أكبر من")} htmlFor="ntf-pct">
          <NumberField id="ntf-pct" value={pct} onValue={setPct} />
        </Field>
      </div>
      <Button variant="outline" className="w-full" onClick={save} disabled={busy}>
        {busy ? "..." : t("حفظ التنبيهات")}
      </Button>
    </section>
  );
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * الإعدادات: صلاحية «الإعدادات».
 */
function SettingsPage() {
  const denied = useDenied("settings", "الإعدادات");
  if (denied) return denied;
  return <SettingsPageBody />;
}

function SettingsPageBody() {
  const { data: s } = useSuspenseQuery(settingsQuery());
  // «مش منزّلة» ≠ «إعدادات فاضية»: الفرق ده هو الفرق بين حفظ صح ومسح إعدادات.
  const settingsMissing = useNotLoaded("settings");
  const { user } = Route.useRouteContext();
  const { sec } = Route.useSearch();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const signOut = useSignOut();
  // Every field read from the row has a fallback: a row written by an older version, or one the
  // offline copy holds without a column, must not turn saving into a crash the toast calls a failure.
  const { data: adsTeam } = useQuery(teamQuery());
  const isOwner = adsTeam?.me?.role === "owner";
  // اللوجو واحد للشركة، فبيظبطه المالك أو المدير. لو الدور لسه ما اتعرفش (أوفلاين من غير نسخة
  // فريق) الحقل **مقفول**، مش مفتوح: قبل كده كان `!me` بيفتحه لأي حد، والحفظ بيترفض على السيرفر
  // بعد ما المستخدم يعدّل — «مش متاح دلوقتي» أصدق من تعديل مصيره الرفض.
  // القاعدة: صلاحية مش معروفة = مرفوضة.
  const canEditLogo = adsTeam?.me?.role === "owner" || adsTeam?.me?.role === "manager";
  const [storeName, setStoreName] = useState(s.store_name ?? "");
  // على الجهاز مش على السيرفر: بيتحفظ في localStorage وقت الخروج من الخانة.
  const [phone, setPhone] = useState(s.phone ?? "");
  const [address, setAddress] = useState(s.address ?? "");
  const [currencyCode, setCurrencyCode] = useState(
    s.currency_code ?? codeForSymbol(s.currency ?? ""),
  );
  const [currency, setCurrency] = useState(s.currency ?? "");
  const [countryCode, setCountryCode] = useState(s.whatsapp_country_code ?? "20");
  const [footer, setFooter] = useState(s.invoice_footer ?? "");
  const [pricingMode, setPricingMode] = useState(s.pricing_mode ?? "party");
  const [repName, setRepName] = useState(s.rep_name ?? "");
  const [repPhone, setRepPhone] = useState(s.rep_phone ?? "");
  const [logoPath, setLogoPath] = useState(s.logo_path ?? "");
  const [logoBusy, setLogoBusy] = useState(false);
  // A logo picked on this phone that has not reached the server yet: the picture is shown from the
  // device itself, so the screen answers in the same tap it was chosen in.
  const [pendingLogoUrl, setPendingLogoUrl] = useState<string | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const hasPin = !!s.app_pin_hash;
  const [lockOn, setLockOn] = useState(hasPin);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPin2, setNewPin2] = useState("");
  const [lockTimeout, setLockTimeout] = useState(s.lock_timeout_minutes ?? -1);
  const [pinForDelete, setPinForDelete] = useState(s.pin_for_delete ?? false);
  const [saving, setSaving] = useState(false);
  const [langBusy, setLangBusy] = useState(false);
  const [paper, setPaperState] = useState<Paper>(getPaper());
  // The invoice's own text and logo size: the sheet is read from arm's length in a shop.
  const [textSize, setTextSizeState] = useState<SizeStep>(getTextSize());
  const [logoSize, setLogoSizeState] = useState<SizeStep>(getLogoSize());

  // The picture waiting on this phone, if there is one. It is re-read whenever the queue moves, so
  // the moment the upload lands the screen goes back to the company's own logo.
  useEffect(() => {
    let alive = true;
    const read = () => {
      void getPendingLogo(user.id, activeCompanyId()).then((file) => {
        if (!alive) return;
        if (!file) {
          setPendingLogoUrl(null);
          return;
        }
        setPendingLogoUrl((old) => old ?? URL.createObjectURL(file));
      });
    };
    read();
    window.addEventListener("oqueue-change", read);
    return () => {
      alive = false;
      window.removeEventListener("oqueue-change", read);
    };
  }, [user.id]);

  const pickLogo = async (file: File) => {
    setLogoBusy(true);
    try {
      // The picture stays on the device first: a shop with no signal still sets its logo, and the
      // upload runs behind it. The honest word comes only if the upload finally cannot go.
      await putPendingLogo(user.id, file, activeCompanyId());
      // The paper uses this picture from now on, before any upload: a logo set with no signal still
      // shows on the invoice printed five minutes later.
      await rememberPendingLogoFile(file);
      setPendingLogoUrl(URL.createObjectURL(file));
      const how = await writeOrQueue({
        op: "logo",
        args: { userId: user.id, companyId: activeCompanyId() ?? undefined },
      });
      toast.success(
        how === "queued"
          ? t("الشعار اتحفظ على الموبايل — هيترفع لوحده أول ما الشبكة ترجع")
          : t("اتحفظ الشعار — هيظهر على كل الفواتير المطبوعة"),
      );
      // نفس القاعدة: الشعار اتحفظ على الجهاز، والتحديث مش شرط لرجوع الزرار.
      void qc.invalidateQueries({ queryKey: ["settings"] });
    } catch (e) {
      toast.error(userMessage(e, t("تعذر حفظ الشعار على الموبايل")));
    } finally {
      setLogoBusy(false);
    }
  };

  const removeLogo = async () => {
    setLogoBusy(true);
    try {
      // Off the screen at once; the server hears about it in the background.
      await dropPendingLogo(user.id, activeCompanyId());
      setPendingLogo(null);
      setPendingLogoUrl(null);
      setLogoPath("");
      const how = await writeOrQueue({
        op: "logo_remove",
        args: { userId: user.id, companyId: activeCompanyId() ?? undefined },
      });
      toast.success(
        how === "queued"
          ? t("الشعار اتشال من الموبايل — هيتشال من السيرفر لوحده")
          : t("اتشال الشعار"),
      );
      void qc.invalidateQueries({ queryKey: ["settings"] });
    } catch (e) {
      toast.error(userMessage(e, t("تعذر شيل الشعار")));
    } finally {
      setLogoBusy(false);
    }
  };
  const [receiptPrinter, setReceiptPrinter] = useState<SavedPrinter | null>(() =>
    savedPrinterConfig(),
  );
  const [printerOpen, setPrinterOpen] = useState(false);
  const [route, setRouteState] = useState<PrintRoute>(() => getPrintRoute());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const build = buildInfo();
  /**
   * «كاملة» أو «فرق» + العدد — من `delta-diag` اللي المزامنة بتكتبه على الجهاز.
   * الفرق اللي بيتكتب في الإعدادات عمدًا: أي شك في قايمة ناقصة يتقرا من الموبايل نفسه.
   */
  const lastSyncLabel = () => {
    try {
      const raw = localStorage.getItem("delta-diag:v1");
      if (!raw) return "";
      const d = JSON.parse(raw) as {
        at?: number;
        kind?: string;
        reason?: string;
        saved?: number;
        count?: number | null;
        added?: number;
      };
      if (!d || typeof d.at !== "number") return "";
      // تاريخ وساعة المزامنة بنفس شكل باقي البرنامج: القاهرة وأرقام لاتينية. `toLocaleString("ar-EG")`
      // كان بيرجّع ٠١٢٣ (أرقام عربية) وبيقرا الوقت بتوقيت الموبايل، فالسطر الوحيد ده كان بيخالف كل
      // سطر تاريخ تاني في الشاشة — والفرق اللي بيتقرا هنا هو اللي بيقول إن فيه قايمة ناقصة (١٩ ديسمبر ٢٠٢٦).
      const when = formatDateTime(new Date(d.at).toISOString());
      const count = typeof d.count === "number" ? d.count : Number(d.saved ?? 0);
      // **«0 · كاملة» تناقض** (٢٣ ديسمبر ٢٠٢٦): صفر حركة مش «مزامنة كاملة». العدد صفر بيقول
      // الحقيقة بكلمة واحدة، والعدد ما بيتكررش في سطر تاني.
      const what =
        count === 0
          ? t("مفيش حاجة اتزامنت")
          : d.kind === "unchanged"
            ? t("فرق — مفيش جديد")
            : d.kind === "merged"
              ? t("فرق — جديد {n}", { n: String(d.added ?? 0) })
              : t("كاملة");
      const rows = count > 0 ? ` · ${count}` : "";
      return `${when} · ${what}${rows}`;
    } catch {
      return "";
    }
  };
  /**
   * عدد الفواتير اللي على الجهاز — عدّاد تشخيص بس. في الوضع المحلي الكويري ده بيقرا من الجهاز
   * ومش بينادي السيرفر، فالسطر ما بيبطّأش الشاشة.
   */
  /**
   * **نفس مصدر عدّاد المستندات** (٢٥ ديسمبر ٢٠٢٦، vc287): كان بياخد `invoicesQuery()` — القايمة
   * المحفوظة، واللي في الطابور مش جوّاها — فشاشة الدعم كانت تقول «٠ فاتورة» والقايمة فيها ١٢.
   * `docCountsQuery` بيقرا من `readAll` (المحفوظ + الطابور)، ونفس الدالة بتغذّي شاشة العملاء.
   */
  const docCountsQ = useQuery(docCountsQuery());
  const deviceInvoiceCount = docCountsQ.data?.invoices;
  /**
   * **فحص الفواتير اللي من غير طرف** (٢٠ ديسمبر ٢٠٢٦): مسار التعديل كان ممكن يحفظ فاتورة بـparty_id
   * فاضي. الرقم ده من الجهاز، والإصلاح قرار مينا — الفحص ما بيغيّرش أي حاجة.
   */
  // نفس قايمة الفواتير اللي الشاشة بتقراها للفحص ده (قراءة بس، مش عدّاد).
  const invoicesQ = useQuery(invoicesQuery());
  const customersQ = useQuery(partiesQuery("customers"));
  const suppliersQ = useQuery(partiesQuery("suppliers"));
  const partyAudit = useMemo(
    () =>
      auditInvoicesWithoutParty(invoicesQ.data ?? [], [
        ...(customersQ.data ?? []),
        ...(suppliersQ.data ?? []),
      ]),
    [invoicesQ.data, customersQ.data, suppliersQ.data],
  );
  const commit = build.commit;
  const builtAt = buildTimeLabel(build);
  /**
   * **«غير معروف» مكانش إجابة** (٢٠ ديسمبر ٢٠٢٦): لما البناء ما يكتبش الـcommit (نسخة الويب من
   * Lovable، أو APK قديم)، السطور التلاتة كانت تقول «غير معروف» — يعني أي حد بيسأل «أنا على أنهي
   * نسخة» ما يلاقيش إجابة.
   *
   * دلوقتي كل سطر بيقول حاجة صحيحة من الجهاز:
   * - النسخة: رقم `VERSION_NAME` اللي البرنامج نفسه اتبنى منه، والـcommit جنبه لو موجود.
   * - البناء: وقت البناء لو البناء كتبه، وإلا **اسم ملف الباندل** (`/assets/index-XXXX.js`) اللي
   *   بيتغير مع كل نشر — ده اللي بيقول للدعم أنهي نسخة بالظبط.
   * - آخر مزامنة: مزامنة الفرق لو حصلت، وإلا آخر مرة السيرفر رد فيها على قراءة من الجهاز.
   */
  const versionLabel = commit ? `${APP_VERSION_NAME} (${commit})` : APP_VERSION_NAME;
  const bundle = appBuildId();
  // **نفس علامة البناء اللي في «عن البرنامج»** (٢٣ ديسمبر ٢٠٢٦): الشاشتين كانوا بيقولوا حاجتين
  // مختلفتين — «البناء 18a3830» هنا واسم الباندل هناك، فالمراجع ما يعرفش هو على أنهي بناء.
  /**
   * **اسم الباندل بيتعرض مع الهاش، مش بدله** (٢٧ ديسمبر ٢٠٢٦، الوالد: «رقم الهاش في شاشة الإعدادات
   * مش بيتغير مع كل نشرة — لسه بيقول daf8dec على bundle index-7qgPLxC5.js»).
   *
   * الهاش بيتحسب وقت البناء، والصفحة اللي في المتصفح ممكن تكون محمّلة من نشر أقدم — فالرقم يبان
   * غلط وهو صح. اسم ملف الباندل هو **اللي شغال دلوقتي على الجهاز** فعلًا، فبيتعرض جنب الهاش
   * دايمًا، ومين ما يقرأ السطر يعرف النشرة بالظبط.
   */
  const buildHead =
    (typeof __BUILD__ !== "undefined" && __BUILD__ ? __BUILD__ : "") || builtAt || "";
  const buildLabel = buildLabelOf(buildHead, bundle);
  const syncLabel = (() => {
    const delta = lastSyncLabel();
    if (delta) return delta;
    const live = lastLiveAtSnapshot();
    return live > 0 ? formatDateTime(new Date(live).toISOString()) : "";
  })();
  // عدد الأجهزة اللي فتحت البرنامج: نفس مصدر شاشة الأجهزة القديمة، رقم واحد بلا تفاصيل.
  // الحساب على device_id مختلف، مش على عدد الصفوف، عشان الجهاز اللي اتحدّث ما يتعدّش مرتين.
  // نفس صلاحية كارت «الأجهزة» القديم: صاحب الحساب أو المدير.
  // صاحب الحساب بس — نفس قاعدة شاشة الأجهزة (P38).
  const canSeeDevices = canSeeInstallStats(adsTeam?.me?.role);
  const { data: installRows } = useQuery({ ...installStatsQuery(), enabled: !!canSeeDevices });
  // تلات أرقام بس: الأجهزة، عدد الإصدارات، وتاريخ آخر فتح. مفيش أسماء ولا صفوف ورا أي رقم.
  // الصفوف بترجع فاضية لو القاعدة رفضت القراءة، فالفاضي معناه «مش عارف» — بنعرض ولا حاجة بدل صفر كداب.
  const deviceStats = useMemo(() => installStats(installRows ?? []), [installRows]);
  // مسار التحذيرات الخمسة لأزرار المسح: "clear" أو "account".
  const [danger, setDanger] = useState<null | "clear" | "account">(null);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => "system" as Theme);

  const THEMES: Array<[Theme, string, ReactNode]> = [
    ["light", "فاتح", <Sun key="l" className="size-4" />],
    ["dark", "داكن", <Moon key="d" className="size-4" />],
    ["system", "تلقائي", <MonitorSmartphone key="s" className="size-4" />],
  ];

  const changeLanguage = async (code: Lang) => {
    setLangBusy(true);
    const patch = { language: code };
    // The language is this phone's own setting: it changes now and is sent when it can be.
    qc.setQueryData(settingsQuery().queryKey, { ...s, language: code });
    await setLang(code);
    // The server hears about it in the background: a phone setting never waits on a request.
    // A change the device could not store is still sent this session; saying so is what keeps
    // «اتحفظ» from being a promise the phone cannot keep after a restart.
    if (!queueSettings(user.id, patch))
      toast.warning(
        t("اللغة اتغيرت، بس الجهاز مش قادر يحفظ التغيير بعد ما تقفل البرنامج — جرّب تاني."),
      );
    /**
     * **اللغة على قاعدة الجهاز كمان** (٢٦ ديسمبر ٢٠٢٦): الحفظ الرئيسي في الشاشة بيكتب المرآة
     * (`mirrorSettingsOnDevice`)، ومسار اللغة كان بيكتب الباتش المعلّق بس. في الوضع المحلي مفيش
     * سيرفر ياخد الباتش، فاللغة ترجع للأول بعد الريلود زي ما حصل مع العملة.
     */
    await mirrorSettingsOnDevice(user.id, patch).catch(() => false);
    void flushSettings(user.id);
    setLangBusy(false);
  };

  const pickCurrency = (code: string) => {
    setCurrencyCode(code);
    setCurrency(defaultCurrencySymbol(code));
  };

  const save = async () => {
    // الحفظ بيبعت الإعدادات كلها. لو الإعدادات مش على الجهاز، الشاشة شايفة القيم الافتراضية — والحفظ
    // عليها بيمسح اسم المتجر والعملة اللي على السيرفر. الأول ننزّل، وبعدين نحفظ.
    /**
     * **الحفظ ما يتقفلش على جهاز مفيش منه قراءة** (٢٤ ديسمبر ٢٠٢٦): كان الزر مقفول في كل صفحات
     * الإعدادات على جهاز الشركة الواحدة (وفاتورة بيع بتطبع ترويسة بلا اسم شركة). التحذير لسه في
     * مكانه لما يكون فيه سيرفر والنسخة ناقصة — لأن الحفظ ساعتها يكتب قيم الشاشة الافتراضية فوق
     * اللي على السيرفر. على جهاز محلي مفيش سيرفر، والجهاز هو المصدر.
     */
    if (settingsMissing && !isLocalOnly())
      return void toast.error(t("الإعدادات لسه ما نزلتش على الجهاز — نزّلها الأول قبل الحفظ"));
    /**
     * **اسم الشركة الفاضي ما يمنعش حفظ باقي الإعدادات** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع على حساب
     * محلي نضيف: غيّر العملة لـ«ر.س»، دس الحفظ، و`localStorage` صفر مفاتيح `settings` وIndexedDB
     * فيه سطر واحد بالقيمة القديمة `ج.م` و`user_id: ""`).
     *
     * الـ`return` هنا كان بيوقف الحفظ **كله** قبل بناء الـ`patch`، فالعملة واللغة والتذييل ما
     * بيتحفظوش على جهاز اسم الشركة فيه فاضي — والتوست بيختفي فاللي بيدوس الحفظ يفتكر إنه اتحفظ.
     * دلوقتي: تحذير، والحفظ بيكمل، واسم الشركة الفاضي بيتشال من الـ`patch` (يعني الاسم المحفوظ
     * ما يتمسحش) — بدل ما نمنع كل حاجة عشان حقل واحد.
     */
    const storeNameEmpty = !storeName.trim();
    if (storeNameEmpty)
      toast.warning(t("اسم الشركة فاضي — باقي الإعدادات هتتحفظ، والاسم هيفضل زي ما هو"));
    const changingPin = !!newPin.trim();
    if (lockOn && !hasPin && !changingPin)
      return void toast.error(t("اكتب رقماً سرياً لقفل البرنامج أو أوقف القفل"));
    if (changingPin && !PIN_RE.test(newPin.trim()))
      return void toast.error(t("الرقم السري من 4 إلى 8 أرقام"));
    if (changingPin && newPin.trim() !== newPin2.trim())
      return void toast.error(t("تأكيد الرقم السري غير مطابق"));
    // Changing or removing an existing PIN needs the current one.
    if (hasPin && (changingPin || !lockOn)) {
      if ((await hashPin(currentPin.trim(), user.id)) !== s.app_pin_hash)
        return void toast.error(t("الرقم السري الحالي غير صحيح"));
    }
    setSaving(true);
    try {
      const pinHash = lockOn
        ? changingPin
          ? await hashPin(newPin.trim(), user.id)
          : s.app_pin_hash
        : null;
      const patch: Partial<Omit<AppSettings, "user_id">> = {
        ...(storeNameEmpty ? {} : { store_name: storeName.trim() }),
        phone: phone.trim() || null,
        address: address.trim() || null,
        currency: currency.trim() || (currencyCode ? defaultCurrencySymbol(currencyCode) : "ج.م"),
        currency_code: currencyCode || null,
        whatsapp_country_code: countryCode.replace(/\D/g, "") || "20",
        invoice_footer: footer.trim() || null,
        pricing_mode: pricingMode,
        rep_name: repName.trim() || null,
        rep_phone: repPhone.trim() || null,
        app_pin_hash: pinHash,
        lock_timeout_minutes: lockTimeout,
        pin_for_delete: lockOn ? pinForDelete : false,
      };
      /**
       * **«اطلب الرقم السري قبل الحذف» ما كانش بيتحفظ** (٣٠ ديسمبر ٢٠٢٦، قياس على الموقع: تتعلّم،
       * تحفظ، تعمل ريفريش، ترجع فاضية).
       *
       * السبب: `rememberLock` — الذاكرة اللي القفل بيتقرا منها — بتتكتب في مسارات **القراءة** بس
       * (`data.ts:3946/3983`)، وما كانتش بتتكتب مع الحفظ. والقراءة بتبني `pin_for_delete` من
       * `lock.pinForDelete ?? devicePatch` — فالذاكرة القديمة (`false`) بتغلب القيمة المحفوظة،
       * والشاشة ترجع فاضية بعد أي ريلود، والحذف ما بيسألش عن رقم سري أبدًا.
       */
      rememberLock({ hash: pinHash, timeout: lockTimeout, pinForDelete: lockOn && pinForDelete });
      // Saved here first: these are the phone's own preferences, and making the answer wait on a
      // request is what turned saving into «تعذر حفظ الإعدادات» with no connection.
      qc.setQueryData<AppSettings>(settingsQuery().queryKey, (old) =>
        old ? { ...old, ...patch } : old,
      );
      // Nothing here waits on the server: the patch is on the device and the send happens in the
      // background, so a preference saves with or without a connection.
      const stored = queueSettings(user.id, patch);
      /**
       * **السطر على قاعدة الجهاز هنا** (٢٥ ديسمبر ٢٠٢٦، قياس مينا: العملة ترجع «ج.م» بعد الريلود
       * و`["settings","none"]` فيه `currency: "ج.م"` و`user_id: ""`).
       *
       * الشاشة كانت بتكتب باتش معلّق في `localStorage` بس، والمرآة كانت جوه `saveSettings` اللي
       * الشاشة ما بتناديش. في الوضع المحلي مفيش سيرفر ياخد الباتش ⇒ التغيير عمره ما وصل القاعدة.
       */
      const mirrored = await mirrorSettingsOnDevice(user.id, patch);
      void flushSettings(user.id);
      if (changingPin) sessionStorage.setItem(`pin-unlocked:${user.id}`, "1");
      setCurrentPin("");
      setNewPin("");
      setNewPin2("");
      // مينا (١٧ ديسمبر): «زرار الحفظ واقف على جارٍ الحفظ... بيلف ومش بيخلص».
      // السبب كان السطر ده: الحفظ بيتم على الجهاز في السطور اللي فوق، وبعدين الزرار يستنى
      // رد السيرفر قبل ما يرجع من حالة التحميل. بقى في الخلفية، والزرار يرجع فورًا.
      void qc.invalidateQueries({ queryKey: ["settings"] }).catch(() => undefined);
      if (stored && mirrored) toast.success(t("تم حفظ الإعدادات"));
      else
        toast.warning(
          t(
            "الإعدادات اتغيرت على الشاشة، بس الجهاز مش قادر يحفظها بعد ما تقفل البرنامج — جرّب تاني.",
          ),
        );
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر حفظ الإعدادات"));
    } finally {
      setSaving(false);
    }
  };

  const [accountEmail, setAccountEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  /**
   * ربط بريد بالحساب اللي على الجهاز. الحساب بيفضل هو هو (نفس الشركة ونفس الفواتير) وبس بيتضاف له
   * بريد يقدر يدخل بيه من أي موبايل. سوبابيز بيبعت لينك تأكيد، والبريد ما بيتأكدش غير لما المستخدم
   * يضغط عليه.
   */
  const attachContact = async () => {
    const email = accountEmail.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.error(t("اكتب بريد إلكتروني صحيح"));
      return;
    }
    const password = accountPassword.trim();
    if (password && password.length < 6) {
      toast.error(t("كلمة السر لازم 6 حروف على الأقل"));
      return;
    }
    if (!isOnline()) {
      toast.error(t(NEEDS_CONNECTION));
      return;
    }
    setAccountBusy(true);
    try {
      const { error } = await supabase.auth.updateUser(password ? { email, password } : { email });
      if (error) throw error;
      // كلمة مرور جديدة = التوكنات التانية بتقطع (الجهاز ده بيفضل داخل).
      if (password) await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
      toast.success(t("بعتنالك لينك تأكيد على البريد. اضغط عليه وبياناتك تبقى مربوطة بحسابك."));
      setAccountEmail("");
      setAccountPassword("");
    } catch {
      toast.error(t("تعذر ربط البريد. جرّب تاني."));
    } finally {
      setAccountBusy(false);
    }
  };

  // كارت «الشركة والفريق» جواه الفريق وشاشة الصلاحيات: بيتشال لمين ما عندوش صلاحية المستخدمين.
  const canUsers = useAllowed("users");
  const tiles = SECTIONS.filter((x) => x.key !== "company" || canUsers !== false);
  /**
   * **اللينكات القديمة توصل لقسمها** (٢٣ ديسمبر ٢٠٢٦): `/settings?sec=team` و`?sec=navigation`
   * كانوا بيرجعوا لمركز الإعدادات لأن المفاتيح اسمها `company` و«قياسات التنقل» اتشال. أي لينك
   * بيتبعت لمينا لازم يفتح القسم الصح، فالأسماء القديمة بتتحوّل بدل ما تضيع.
   */
  const ALIASES: Record<string, string> = {
    team: "company",
    users: "company",
    navigation: "perf",
    perf: "perf",
    devices: "general",
    install: "general",
    privacy: "support",
    help: "support",
    about: "support",
    lock: "security",
    password: "security",
    currency: "general",
    language: "general",
    backup: "general",
    // `?sec=print` (٢٦ ديسمبر ٢٠٢٦): كان بيفتح مركز الإعدادات بدل قسم الطباعة — الاسم القديم بيتحوّل.
    print: "printing",
    printer: "printing",
  };
  const asked = String(sec ?? "");
  const wanted = ALIASES[asked] ?? sec;
  /**
   * **اللينك القديم بيتصلّح في العنوان نفسه** (٢٦ ديسمبر ٢٠٢٦): التحويل في الذاكرة بس كان بيسيب
   * `?sec=print` في شريط العنوان، فأي حد ينسخ اللينك يبعته غلط تاني. بنستبدل العنوان بالاسم الصح.
   */
  useEffect(() => {
    if (!asked || ALIASES[asked] === undefined) return;
    if (ALIASES[asked] === asked) return;
    navigate({ to: "/settings", search: { sec: ALIASES[asked] }, replace: true });
  }, [asked, navigate]);
  const current = SECTIONS.find((x) => x.key === wanted);
  return (
    // **آخر كارت ما ينزلش تحت شريط التنقّل** (٢٣ ديسمبر ٢٠٢٦): زرار «حذف نهائي» الأحمر في
    // «الدعم والخصوصية» كان مقصوص تحت الشريط. pb-24 مساحة الشريط.
    <div className="pb-24">
      {current ? (
        <PageHeader back title={t(current.title)} subtitle={t(current.sub)} />
      ) : (
        <PageHeader
          title={t("الإعدادات")}
          subtitle={
            <span className="space-y-0.5">
              <span className="block" dir="ltr">
                {user.email}
              </span>
              {/* **رقم النسخة تحت اسم الإعدادات** (٢٠ ديسمبر ٢٠٢٦): الدعم بيسأل «إنت على أنهي
                  نسخة» والرقم كان مدفون جوّا «عام». */}
              <span className="block text-xs text-muted-foreground" dir="ltr">
                {versionLabel}
              </span>
            </span>
          }
        />
      )}
      <div className="space-y-3">
        {!current && (
          <div className="grid grid-cols-2 gap-2.5">
            {tiles.map((x) => (
              <Link
                key={x.key}
                to="/settings"
                search={{ sec: x.key }}
                className="flex flex-col items-center rounded-xl border border-border bg-card p-4 text-center shadow-card transition-transform active:scale-95"
              >
                {/* **بالِت واحد** (٢٣ ديسمبر ٢٠٢٦): كل قسم بلون مختلف (برتقالي/أحمر/بنّي/أخضر)
                    كان بيوحي إن فيهم الأهم والأقل أهمية، والشكل بيبان زي تطبيق تاني. */}
                <span className="mb-2 grid size-12 place-items-center rounded-xl bg-primary/10 text-primary">
                  <x.icon className="size-6" />
                </span>
                <span className="text-sm font-bold">{t(x.title)}</span>
                <span className="mt-0.5 text-xs leading-tight text-muted-foreground">
                  {t(x.sub)}
                </span>
              </Link>
            ))}
          </div>
        )}
        {wanted === "general" && (
          <>
            <Section
              icon={<Languages className="size-5 text-primary" />}
              title={t("اللغة")}
              hint={t("لغة شاشات البرنامج والفواتير المطبوعة والمشاركة")}
            >
              {/* **قايمة بعنصر واحد مش اختيار** (٢٣ ديسمبر ٢٠٢٦): «اللغة» كانت منسدلة جواها
                  «العربية» بس، والسهم بيوعد باختيار مش موجود. لما تبقى لغة واحدة، السطر بيقولها. */}
              {SELECTABLE_LANGUAGES.length > 1 ? (
                <Select
                  value={getLang()}
                  onValueChange={(v) => void changeLanguage(v as Lang)}
                  disabled={langBusy}
                >
                  <SelectTrigger aria-label={t("اللغة")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {SELECTABLE_LANGUAGES.map((l) => (
                      <SelectItem key={l.code} value={l.code}>
                        <span lang={l.code} dir={l.dir}>
                          {t(l.name)}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                /* **القيمة بتتبع لغة البرنامج** (٢٧ ديسمبر ٢٠٢٦): الاسم كان مكتوب عربي ثابت. */
                <LanguageValue languages={SELECTABLE_LANGUAGES} />
              )}
            </Section>

            <Section
              icon={<Moon className="size-5 text-info" />}
              title={t("المظهر")}
              hint={t("تلقائي يتبع إعداد الهاتف")}
            >
              <div className="grid grid-cols-3 gap-2">
                {THEMES.map(([key, label, icon]) => (
                  <Button
                    key={key}
                    variant={theme === key ? "default" : "outline"}
                    onClick={() => setTheme(key)}
                  >
                    {icon} {t(label)}
                  </Button>
                ))}
              </div>
            </Section>

            <Section
              icon={<Coins className="size-5 text-warning-deep" />}
              title={t("العملة")}
              hint={t("تظهر بجانب المبالغ في الشاشات والفواتير")}
            >
              <Field label={t("نوع العملة")}>
                <Select value={currencyCode} onValueChange={pickCurrency}>
                  <SelectTrigger aria-label={t("نوع العملة")}>
                    <SelectValue placeholder={t("اختار العملة")} />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {CURRENCY_CODES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {currencyName(c)}{" "}
                        <span className="text-muted-foreground" dir="ltr">
                          ({c})
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("رمز العملة")} htmlFor="cur-sym">
                  <Input
                    id="cur-sym"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    placeholder="ج.م"
                  />
                </Field>
                <Field label={t("مثال")}>
                  <p className="flex h-10 items-center rounded-md bg-secondary px-3 text-sm font-semibold">
                    1,250.50 {currency}
                  </p>
                </Field>
              </div>
            </Section>
          </>
        )}
        {wanted === "general" && (
          <Section
            icon={<Sparkles className="size-5 text-primary" />}
            title={t("النسخة والتفعيل")}
            hint={t("إيه المتاح في المجاني وإيه اللي بيتفتح بالدفع")}
          >
            <SubscriptionCard />
          </Section>
        )}

        {wanted === "account" && (
          <div className="space-y-3">
            <div className="rounded-xl border border-border bg-card p-3 text-sm">
              <p className="font-bold">{t("الحساب الحالي")}</p>
              <p className="mt-1 text-muted-foreground" dir="ltr">
                {user.email || user.phone || t("حساب على الجهاز ده بس")}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {t(
                  "الحساب اللي على الجهاز ده بيتفتح من الجهاز ده بس. لو مسحت البرنامج أو غيّرت الموبايل، اربط بريد (أو رقم) هنا الأول عشان ترجع لشغلك.",
                )}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="font-bold">{t("اربط بريد إلكتروني")}</p>
              <Label className="mt-2" htmlFor="account-email">
                {t("البريد الإلكتروني")}
              </Label>
              <Input
                id="account-email"
                type="email"
                dir="ltr"
                inputMode="email"
                autoComplete="email"
                value={accountEmail}
                onChange={(e) => setAccountEmail(e.target.value)}
                placeholder="name@example.com"
              />
              <Label className="mt-3" htmlFor="account-password">
                {t("كلمة سر (اختياري)")}
              </Label>
              <Input
                id="account-password"
                type="password"
                dir="ltr"
                autoComplete="new-password"
                value={accountPassword}
                onChange={(e) => setAccountPassword(e.target.value)}
                placeholder="••••••••"
              />
              <Button
                className="mt-3 w-full"
                disabled={accountBusy}
                onClick={() => void attachContact()}
              >
                {accountBusy ? t("جاري الربط…") : t("اربط الحساب")}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                {t(
                  "هنبعتلك لينك تأكيد على البريد. بياناتك وفواتيرك بتفضل زي ما هي، وما بيتعملش حساب جديد.",
                )}
              </p>
            </div>
          </div>
        )}
        {wanted === "company" && (
          <>
            <Link
              to="/companies"
              className="flex items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-card"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-tile-3 text-tile-foreground">
                <Building2 className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{t("الشركات والفروع")}</span>
                <span className="block text-xs text-muted-foreground">
                  {featureUnlocked("multiCompany")
                    ? t("بدّل بين شركاتك وفروعك")
                    : t("بتفتح بالتفعيل — اضغط هنا")}
                </span>
              </span>
              <ChevronLeft className="size-4 shrink-0 text-muted-foreground ltr:rotate-180" />
            </Link>
            <Section
              icon={<Building2 className="size-5 text-primary" />}
              title={t("بيانات الشركة")}
              hint={t("تظهر في فواتير البيع والشراء عند الطباعة والمشاركة")}
            >
              <Field label={t("اسم الشركة *")}>
                <Input
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder={t("مثال: شركة النور للتوزيع")}
                />
              </Field>
              {/* **الضريبة اتشالت بقرار مينا (١٩ ديسمبر ٢٠٢٦)**: مفيش رقم ضريبي ولا نسبة في
                  البرنامج. الفواتير القديمة اللي فيها سطر ضريبة بتفضل بأرقامها زي ما هي. */}
              <Field label={t("الهاتف")}>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel"
                  dir="ltr"
                  placeholder="01xxxxxxxxx"
                />
              </Field>
              <Field label={t("العنوان")}>
                <Input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={t("المدينة — الشارع")}
                />
              </Field>
              <Field label={t("كود دولة واتساب")}>
                {/* «20» لوحدها مش واضحة: + ولا من غير + ولا 0020؟ المثال بقى بيقول الشكل. */}
                <Input
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  inputMode="numeric"
                  dir="ltr"
                  placeholder="+20"
                />
              </Field>
              {canEditLogo && (
                <Field label={t("شعار الشركة (يظهر على كل الفواتير المطبوعة وPDF لكل المستخدمين)")}>
                  <input
                    ref={logoRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void pickLogo(f);
                    }}
                  />
                  <div className="flex items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => logoRef.current?.click()}
                      disabled={logoBusy}
                    >
                      {logoBusy ? "..." : t("اختر صورة الشعار")}
                    </Button>
                    {pendingLogoUrl ? (
                      <img
                        src={pendingLogoUrl}
                        alt={t("الشعار")}
                        className="h-12 w-12 rounded-lg border border-border object-contain"
                      />
                    ) : (
                      logoPath &&
                      logoUrl(logoPath) && (
                        <img
                          src={logoUrl(logoPath) as string}
                          alt={t("الشعار")}
                          className="h-12 w-12 rounded-lg border border-border object-contain"
                        />
                      )
                    )}
                    {(pendingLogoUrl || logoPath) && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-destructive-deep"
                        onClick={() => void removeLogo()}
                      >
                        {t("إزالة")}
                      </Button>
                    )}
                  </div>
                </Field>
              )}
            </Section>

            <Section
              icon={<UserCog className="size-5 text-info" />}
              title={t("بيانات المندوب")}
              hint={t("تظهر في أعلى الشاشة الرئيسية بجانب اسم الشركة")}
            >
              <Field label={t("اسم المندوب")}>
                <Input
                  value={repName}
                  onChange={(e) => setRepName(e.target.value)}
                  placeholder={t("مثال: محمد أحمد")}
                />
              </Field>
              <Field label={t("رقم هاتف المندوب")}>
                <Input
                  value={repPhone}
                  onChange={(e) => setRepPhone(e.target.value)}
                  inputMode="tel"
                  dir="ltr"
                  placeholder="01xxxxxxxxx"
                />
              </Field>
            </Section>

            <Section
              icon={<Percent className="size-5 text-info" />}
              title={t("نوع التسعير الافتراضي")}
              hint={t("يحدد أي سعر يُقترح عند البيع")}
            >
              <div className="grid grid-cols-3 gap-2">
                <Button
                  variant={pricingMode === "global" ? "default" : "outline"}
                  className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                  onClick={() => setPricingMode("global")}
                >
                  {t("آخر سعر بيع عام")}
                </Button>
                <Button
                  variant={pricingMode === "party" ? "info" : "outline"}
                  className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                  onClick={() => setPricingMode("party")}
                >
                  {t("آخر سعر لنفس التاجر")}
                </Button>
                <Button
                  variant={pricingMode === "list" ? "info" : "outline"}
                  className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                  onClick={() => setPricingMode("list")}
                >
                  {t("قايمة أسعار")}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {pricingMode === "list"
                  ? t(
                      "السطر بياخد سعر قايمة العميل، وجنبه آخر سعر باع بيه للعميل ده تدوس عليه لو عايزه.",
                    )
                  : t(
                      "السطر بياخد آخر سعر باع بيه للعميل، أو آخر سعر بيع عام لو مفيش تاريخ مع العميل.",
                    )}
              </p>
              <Link
                to="/price-lists"
                className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary"
              >
                <Tag className="size-3.5" /> {t("قوائم الأسعار وأسعار الأصناف")}
              </Link>
            </Section>

            <OrderLinkCard />

            <TeamSection />

            <NotifySection />
          </>
        )}
        {wanted === "permissions" && <PermissionsSection />}

        {wanted === "printing" && (
          <>
            <Section
              icon={<Printer className="size-5 text-info" />}
              title={t("الطباعة")}
              hint={t("مقاس الورق للطباعة وملفات PDF (بيتحفظ على الجهاز ده)")}
            >
              <div className="grid grid-cols-3 gap-2">
                {PAPERS.map((p) => (
                  <Button
                    key={p.key}
                    variant={paper === p.key ? "default" : "outline"}
                    className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                    onClick={() => {
                      setPaper(p.key);
                      setPaperState(p.key);
                    }}
                  >
                    {t(p.label)}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(PAPERS.find((p) => p.key === paper)?.hint ?? "")}
              </p>
              <div className="mt-3">
                <p className="mb-1 text-xs font-bold">{t("حجم خط الفاتورة")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {SIZES.map((z) => (
                    <Button
                      key={z.key}
                      variant={textSize === z.key ? "default" : "outline"}
                      className="h-9 text-xs"
                      onClick={() => {
                        setTextSize(z.key);
                        setTextSizeState(z.key);
                      }}
                    >
                      {t(z.label)}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="mt-3">
                <p className="mb-1 text-xs font-bold">{t("حجم الشعار")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {SIZES.map((z) => (
                    <Button
                      key={z.key}
                      variant={logoSize === z.key ? "default" : "outline"}
                      className="h-9 text-xs"
                      onClick={() => {
                        setLogoSize(z.key);
                        setLogoSizeState(z.key);
                      }}
                    >
                      {t(z.label)}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="mt-3 rounded-lg border border-border p-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold">{t("طابعة الإيصالات")}</p>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {receiptPrinter ? printerLabel(receiptPrinter) : t("لسه مفيش طابعة متختارة")}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => setPrinterOpen(true)}
                  >
                    <Printer className="size-4" /> {receiptPrinter ? t("تغيير") : t("اختيار")}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t(
                    "بلوتوث أو شبكة (واي فاي) أو USB — الإيصال يخرج من البرنامج على طول، من غير تطبيق تاني.",
                  )}
                </p>
              </div>
              <PrinterDialog
                open={printerOpen}
                onOpenChange={setPrinterOpen}
                onSaved={setReceiptPrinter}
              />
              <div className="mt-3 rounded-lg border border-border p-2">
                <p className="text-xs font-bold">{t("طريقة الطباعة")}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Button
                    variant={route === "ble" ? "default" : "outline"}
                    className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                    onClick={() => {
                      setPrintRoute("ble");
                      setRouteState("ble");
                    }}
                  >
                    {t("من البرنامج")}
                  </Button>
                  <Button
                    variant={route === "rawbt" ? "default" : "outline"}
                    className="h-auto min-h-10 whitespace-normal px-1 text-xs"
                    disabled={!rawbtSupported()}
                    onClick={() => {
                      setPrintRoute("rawbt");
                      setRouteState("rawbt");
                    }}
                  >
                    RawBT
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {route === "rawbt"
                    ? t(
                        "الزرار هيبعت الإيصال لـ RawBT على طول. لو RawBT مش متسطب، الرابط هيفتح صفحته على بلاي ستور.",
                      )
                    : t(
                        "الزرار بيوصل بالطابعة من البرنامج نفسه. لو مش عارف يوصل، بيظهرلك اختيار «جرّب RawBT».",
                      )}
                </p>
              </div>
            </Section>

            <Section
              icon={<ClipboardList className="size-5 text-info" />}
              title={t("تذييل الفاتورة")}
            >
              <Textarea
                value={footer}
                onChange={(e) => setFooter(e.target.value)}
                placeholder={t("مثال: شكراً لتعاملكم معنا — السلعة المباعة لا تُرد بعد 14 يوماً")}
              />
            </Section>
          </>
        )}
        {wanted === "security" && (
          <>
            <Section
              icon={<Lock className="size-5 text-success" />}
              title={t("قفل البرنامج برقم سري")}
              hint={t(
                "بيطلب الرقم لما تفتح البرنامج حسب اختيارك. البصمة محتاجة نسخة أندرويد متثبتة؛ في المتصفح بيشتغل الرقم السري.",
              )}
            >
              {/* **سويتش واحد** (٢٣ ديسمبر ٢٠٢٦): كان زرارين والملوّن هو «بدون قفل»، فاللي بيقرا
                  يفهم إن الضغط هيعمل «بدون قفل». الحالة تتقري من السويتش. */}
              <div className="flex items-center justify-between rounded-xl border border-border p-3">
                <span className="flex items-center gap-2 text-sm font-bold">
                  {lockOn ? (
                    <Lock className="size-4 text-primary" />
                  ) : (
                    <LockOpen className="size-4 text-muted-foreground" />
                  )}
                  {t("قفل البرنامج")}
                </span>
                <Switch
                  checked={lockOn}
                  onCheckedChange={setLockOn}
                  aria-label={t("قفل البرنامج")}
                />
              </div>
              {lockOn && (
                <>
                  {hasPin && (
                    <Field label={t("الرقم السري الحالي")} htmlFor="cur-pin">
                      <Input
                        id="cur-pin"
                        type="password"
                        inputMode="numeric"
                        value={currentPin}
                        onChange={(e) => setCurrentPin(e.target.value)}
                        placeholder="••••"
                      />
                    </Field>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={hasPin ? t("رقم سري جديد") : t("الرقم السري")} htmlFor="new-pin">
                      <Input
                        id="new-pin"
                        type="password"
                        inputMode="numeric"
                        value={newPin}
                        onChange={(e) => setNewPin(e.target.value)}
                        placeholder="••••"
                      />
                    </Field>
                    <Field label={t("تأكيد الرقم")} htmlFor="new-pin2">
                      <Input
                        id="new-pin2"
                        type="password"
                        inputMode="numeric"
                        value={newPin2}
                        onChange={(e) => setNewPin2(e.target.value)}
                        placeholder="••••"
                      />
                    </Field>
                  </div>
                  <Field label={t("متى يُقفل البرنامج؟")}>
                    <Select
                      value={String(lockTimeout)}
                      onValueChange={(v) => setLockTimeout(Number(v))}
                    >
                      <SelectTrigger aria-label={t("وقت القفل")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LOCK_TIMEOUTS.map((m) => (
                          <SelectItem key={m} value={String(m)}>
                            {timeoutLabel(m)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={pinForDelete}
                      onChange={(e) => setPinForDelete(e.target.checked)}
                    />
                    {t("اطلب الرقم السري قبل حذف فاتورة أو سند")}
                  </label>
                  {hasPin && (
                    <Button variant="outline" className="w-full" onClick={() => lockNow()}>
                      <Lock /> {t("اقفل البرنامج الآن")}
                    </Button>
                  )}
                </>
              )}
            </Section>
          </>
        )}
        {wanted === "perf" && <NavTimingPanel />}
        {wanted === "errors" && <CrashLogBlock />}

        {wanted === "support" && (
          <>
            <Link
              to="/about"
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-card"
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <Info className="size-5 text-primary" /> {t("عن البرنامج")}
              </span>
              <ChevronLeft className="size-4 ltr:rotate-180 text-muted-foreground" />
            </Link>

            <Section
              icon={<Headset className="size-5 text-primary" />}
              title={t("الدعم الفني")}
              hint={t("محتاج مساعدة أو عندك اقتراح؟ كلمنا على واتساب أو فيسبوك")}
            >
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() =>
                    openWhatsapp(t("مرحباً، محتاج مساعدة في برنامج المندوب"), SUPPORT_WHATSAPP)
                  }
                >
                  <MessageCircle /> {t("واتساب")}
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => openExternal(FACEBOOK_PAGE_URL)}
                >
                  <Facebook /> {t("فيسبوك")}
                </Button>
              </div>
              <Button
                variant="outline"
                className="mt-2 w-full"
                onClick={() =>
                  openExternal(
                    `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(t("استفسار عن برنامج المندوب"))}`,
                  )
                }
              >
                <Mail /> {t("البريد الإلكتروني")} — {SUPPORT_EMAIL}
              </Button>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("ده بريد الدعم الرسمي للبرنامج — بيوصلنا عليه أي استفسار أو اقتراح.")}
              </p>
            </Section>

            <Section
              icon={<ShieldCheck className="size-5 text-success" />}
              title={t("الخصوصية وبياناتك")}
            >
              <Link to="/privacy" className="block text-sm font-semibold text-primary">
                {t("سياسة الخصوصية")}
              </Link>
              <Link to="/import-legacy" className="block text-sm font-semibold text-primary">
                {t("استيراد بيانات من برنامج تاني")}
              </Link>
              <Link to="/import-sheet" className="block text-sm font-semibold text-primary">
                {t("استيراد عملاء وأصناف من إكسل")}
              </Link>
              <Link to="/balance-audit" className="block text-sm font-semibold text-primary">
                {t("فحص الأرصدة (كل الأصناف والفواتير)")}
              </Link>
              {/*
                **قياس الفتح من غير كونسول** (٢٦ ديسمبر ٢٠٢٦): مينا بيفتح البرنامج من الأيقونة، فمفيش
                رابط يكتب فيه `?trace=open`. الزرار ده بيفتح القياس، والشاشة بتعرض الأرقام بالعربي
                ويتصوّرها ويبعتها.
              */}
              <button
                type="button"
                className="block text-right text-sm font-semibold text-primary"
                onClick={() => {
                  try {
                    localStorage.setItem("trace-on:open", "1");
                  } catch {
                    /* مخزن مقفول */
                  }
                  window.location.reload();
                }}
              >
                {t("قياس سرعة الفتح")}
              </button>
            </Section>

            {/* الأزرار التلاتة الخطرة: كل واحد في كارت لوحده، مش تحت بعض (٢٠ ديسمبر ٢٠٢٦، مينا:
                «كل الأزرار التلاتة تبقى مفصولة عن بعض بصريًا، مش تحت بعض في نفس الكارت»). وكل واحد
                بيفتح مسار تحذيرات من ٥ خطوات + كتابة كلمة التأكيد بإيده. */}
            <Section
              icon={<RefreshCw className="size-5 text-destructive-deep" />}
              title={t("مسح النسخة المحفوظة")}
              hint={t("بيمسح اللي على الجهاز بس، ومش بينفذ من أول دوسة")}
            >
              <Button
                variant="outline"
                className="w-full border-destructive/40 text-destructive-deep"
                onClick={() => setDanger("clear")}
              >
                <RefreshCw /> {t("مسح النسخة المحفوظة وإعادة التحميل")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t("بيمسح الأرقام واللستات المحفوظة على الجهاز. بياناتك على السيرفر ما تتأثرش.")}
              </p>
            </Section>

            <Section
              icon={<Trash2 className="size-5 text-destructive-deep" />}
              title={t("حذف بياناتي")}
              hint={t("بيمسح بيانات الشركة نهائياً — مش بينفذ من أول دوسة")}
            >
              <Button
                variant="outline"
                className="w-full border-destructive/40 text-destructive-deep"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 /> {t("حذف بياناتي")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {!mayPush()
                  ? t(
                      "على الجهاز: بيمسح كل الفواتير والعملاء والموردين والأصناف والسندات من الموبايل — النسخ الاحتياطية بتفضل زي ما هي، فتقدر ترجّع منها.",
                    )
                  : t(
                      "يمسح كل الفواتير والعملاء والموردين والأصناف والسندات نهائياً. لا يمكن التراجع.",
                    )}
              </p>
            </Section>

            <Section
              icon={<Trash2 className="size-5 text-destructive-deep" />}
              title={t("حذف حسابي نهائياً")}
              hint={t("بيمسح الحساب نفسه — مش بينفذ من أول دوسة")}
            >
              <Button
                variant="outline"
                className="w-full border-destructive/40 text-destructive-deep"
                onClick={() => setDanger("account")}
              >
                <Trash2 /> {t("حذف حسابي نهائياً")}
              </Button>
            </Section>

            <Section
              icon={<Info className="size-5 text-muted-foreground" />}
              title={t("نسخة هذا الجهاز")}
              hint={t(
                "لو التطبيق رفض يتثبت أو فيه حاجة غريبة، السطرين دول بيقولوا للدعم أنهي نسخة عندك",
              )}
            >
              <div className="space-y-1.5 text-sm">
                {versionLabel ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">{t("نسخة البرنامج")}</span>
                    <span dir="ltr" className="font-mono text-xs">
                      {versionLabel}
                    </span>
                  </div>
                ) : null}
                {/* سطر مش موجود أحسن من سطر بيقول «غير معروف» (٢٣ ديسمبر ٢٠٢٦). */}
                {buildLabel ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">{t("وقت البناء")}</span>
                    <span className="text-xs">{buildLabel}</span>
                  </div>
                ) : null}
                {/* آخر مزامنة للفواتير: كاملة ولا فرق. لو حاجة ضاعت، ده السطر اللي بيقول من الجهاز
                    نفسه — مش محتاجين نوصل للسيرفر ولا نشوف لوج. */}
                {syncLabel ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">{t("آخر مزامنة للفواتير")}</span>
                    <span className="text-xs" dir="rtl">
                      {syncLabel}
                    </span>
                  </div>
                ) : null}
                {/* تشخيص الأداء (٢٠ ديسمبر ٢٠٢٦، طلب مينا): وضع المزامنة وعدد الفواتير على الجهاز،
                    من غير أي قراءة على السيرفر — السطرين دول بيقولوا سبب البطء من غيره. */}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">{t("المزامنة")}</span>
                  <span className="text-xs" dir="rtl">
                    {isLocalOnly() ? t("مقفولة — شركة بمستخدم واحد") : t("شغالة")}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">{t("فواتير من غير طرف")}</span>
                  <span className="text-xs tabular-nums" dir="ltr">
                    {partyAuditLine(partyAudit, deviceInvoiceCount ?? 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">{t("الفواتير على الجهاز")}</span>
                  <span className="text-xs tabular-nums" dir="ltr">
                    {typeof deviceInvoiceCount === "number" ? deviceInvoiceCount : "—"}
                  </span>
                </div>
                {canSeeDevices && (
                  <Link
                    to="/install-stats"
                    className="-mx-1 flex items-center justify-between gap-3 rounded-lg px-1 py-1 hover:bg-secondary"
                  >
                    <span className="text-muted-foreground">{t("الأجهزة")}</span>
                    <span className="flex items-center gap-1 text-xs tabular-nums" dir="ltr">
                      {deviceStats ? deviceStats.devices : "—"}
                      <ChevronLeft className="size-4 ltr:rotate-180 text-muted-foreground" />
                    </span>
                  </Link>
                )}
              </div>
            </Section>
          </>
        )}

        {current && (
          <>
            <Button
              size="xl"
              className="w-full"
              onClick={save}
              disabled={saving || (settingsMissing && !isLocalOnly())}
            >
              <Save /> {saving ? t("جارٍ الحفظ...") : t("حفظ الإعدادات")}
            </Button>
            {/* **الخروج مش توأم «حفظ»** (٢٣ ديسمبر ٢٠٢٦): كان زرارين بنفس الحجم والشكل جنب بعض،
                والخروج بضغطة غلط. مسافة وفاصل وسؤال الأول. */}
            <div className="mt-5 border-t border-border pt-4">
              <Button
                variant="ghost"
                className="w-full text-muted-foreground"
                onClick={async () => {
                  const ok = await askConfirm({
                    message: t("تسجيل الخروج؟ بياناتك على الجهاز مش هتتمسح."),
                    confirmLabel: t("سجّل خروج"),
                    cancelLabel: t("رجوع"),
                  });
                  if (ok) signOut();
                }}
              >
                <LogOut /> {t("تسجيل الخروج")}
              </Button>
            </div>
          </>
        )}
      </div>
      <DangerFlow
        open={danger === "account"}
        onOpenChange={(o) => !o && setDanger(null)}
        title={t("حذف حسابي نهائياً")}
        warnings={DELETE_ACCOUNT_WARNINGS}
        word={DELETE_ACCOUNT_WORD}
        confirmLabel={t("امسح حسابي خالص")}
        onConfirm={async () => {
          // نسخة على الجهاز قبل الحذف، ومخزنها مختلف عن مخزن البيانات — ما بتتمسحش مع الحساب.
          const made = await backupFile();
          await saveLocalBackup(made.file);
          await deleteMyAccount();
          toast.success(t("تم حذف حسابك"));
          await signOut();
        }}
      />
      <DangerFlow
        open={danger === "clear"}
        onOpenChange={(o) => !o && setDanger(null)}
        title={t("مسح النسخة المحفوظة")}
        warnings={CLEAR_COPY_WARNINGS}
        word={CLEAR_COPY_WORD}
        confirmLabel={t("امسح النسخة المحفوظة")}
        onConfirm={async () => {
          /**
           * **مفيش مسح قبل نسخة، ومفيش مسح لو فيه شغل محلي مش متزامن** (٢٠ ديسمبر ٢٠٢٦، مينا).
           * الترتيب: وقف لو فيه شغل لسه ما اتبعتش ← نسخة على الجهاز ← وبعدها المسح.
           */
          if (readQueue(user.id).length > 0 || readWrites(user.id).length > 0) {
            throw new Error(
              t("فيه حركات لسه ما اتبعتتش — العملية اتوقفت. امسحها أو ابعتها الأول."),
            );
          }
          const made = await backupFile();
          await saveLocalBackup(made.file);
          if (!made.complete) {
            toast.warning(
              t(
                "النسخة الاحتياطية ناقصة (فيها جداول من كاش الموبايل) — محفوظة على الجهاز باسم {name}",
                { name: made.file.name },
              ),
              { duration: 12_000 },
            );
          }
          clearOfflineMirror(user.id);
          setDanger(null);
          toast.success(t("اتمسحت النسخة المحفوظة — جاري إعادة التحميل"));
          setTimeout(() => window.location.reload(), 600);
        }}
      />
      <DeleteDataDialog open={confirmDelete} onOpenChange={setConfirmDelete} />
    </div>
  );
}
