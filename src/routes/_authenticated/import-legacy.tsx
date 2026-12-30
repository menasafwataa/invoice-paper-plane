import { createFileRoute, Link } from "@tanstack/react-router";
import { PermissionGate } from "@/components/app/NotAllowed";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileUp, Loader2, TriangleAlert, UploadCloud } from "lucide-react";
import { askConfirm } from "@/components/app/ask-confirm";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ensureMyCompany, partiesQuery, productsQuery, settingsQuery, teamQuery } from "@/lib/data";
import { parseBackup } from "@/lib/legacy/parse";
import {
  buildPlan,
  matchKey,
  normalizeName,
  reconPassed,
  type ExistingData,
  type ExistingParty,
  type ImportPlan,
} from "@/lib/legacy/plan";
import { discardImport, fileFingerprint, runImport, type RunProgress } from "@/lib/legacy/run";
import { t } from "@/lib/i18n";
import { COMPANY_ADMIN, deviceAllows } from "@/lib/role-gate";
import { cairoDay } from "@/lib/cairo-time";
import { userMessage } from "@/lib/user-error";
import { formatDate, moneyWithCurrency } from "@/lib/format";
import { Money } from "@/components/app/Money";

export const Route = createFileRoute("/_authenticated/import-legacy")({
  head: () => ({
    meta: [
      { title: "استيراد بيانات من برنامج تاني — المندوب" },
      {
        name: "description",
        content: "انقل الأصناف والعملاء والموردين والفواتير من نسخة احتياطية لبرنامج تاني.",
      },
    ],
  }),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="settings">
      <ImportLegacyPage />
    </PermissionGate>
  ),
});

const STAGE_LABELS: Record<RunProgress["stage"], string> = {
  upload: "بترفع البيانات",
  commit: "بتثبت الاستيراد",
  done: "تم",
};

type Phase = "pick" | "parsing" | "review" | "running" | "done";

function ImportLegacyPage() {
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));

  const companyId = team.company?.id ?? null;
  /**
   * **مفتاح الاستئناف بيخص الملف نفسه، مش الشركة بس.**
   *
   * كان `legacy-import:<company>` لكل الملفات، والبصمة كانت **ملخص الأرقام** — فملفين مختلفين
   * بنفس عدد الفواتير والإجمالي والفترة (سيناريو واقعي جدًا في استيراد سنتين) كانوا ياخدوا نفس
   * الحالة، والاستيراد يكمل على «بنود» الملف الأول بصنف وملاحظة الملف التاني ويقول «تم»
   * (١٨ ديسمبر ٢٠٢٦). بصمة الملف (SHA-256 لأول ميجا + الحجم) بتخلّي كل ملف يبدأ من حالته.
   */
  const [fileKey, setFileKey] = useState<string>("");
  const storageKey = `legacy-import:${companyId ?? user.id}:${fileKey}`;

  const [phase, setPhase] = useState<Phase>("pick");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  /** اسم النسخة اللي اتاخدت قبل الاستيراد — بيتعرض في شاشة «تم» عشان يعرف يرجع لها. */
  const [backupNote, setBackupNote] = useState<string | null>(null);
  // What the database would not take. Kept on the done screen: a table that came in short must not
  // read as a clean import.
  const [skippedNote, setSkippedNote] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  // The company this import runs into: the account's own, or the one restore just created for a
  // brand-new account.
  const importCompany = useRef<string | null>(companyId);
  const inputRef = useRef<HTMLInputElement>(null);

  // **حالة الاستئناف محفوظة كـ`uploaded`/`committed` مش `stage`**: الشرط القديم كان بيدور على
  // `stage` اللي الحالة ما بتحفظهوش، فلافتة «هيكمل من حيث توقف» وزرار إلغاء الاستيراد المتوقف
  // ما كانوش بيظهروا أبداً (١٨ ديسمبر ٢٠٢٦).
  // **القوايم المقطوعة**: «محتاج مراجعة» ٤٠ و«غير متطابقة» ٢٠ و«اتخطت» ٣٠ — الباقي كان بيختفي
  // بلا حرف، والمستخدم ما يعرفش إن فيه صفوف تانية (١٨ ديسمبر ٢٠٢٦).
  const [showAll, setShowAll] = useState(false);
  const savedProgress = (() => {
    try {
      const s = JSON.parse(localStorage.getItem(storageKey) ?? "null") as {
        batchId?: string;
        uploaded?: Record<string, number>;
        committed?: Record<string, number>;
      } | null;
      if (!s?.batchId) return null;
      const moved = Object.keys(s.uploaded ?? {}).length + Object.keys(s.committed ?? {}).length;
      return moved > 0 ? s : null;
    } catch {
      return null;
    }
  })();

  const existingParties = new Map<string, ExistingParty[]>();
  const addExisting = (
    p: { id: string; name: string; opening_balance?: number | null },
    kind: "customer" | "supplier",
  ) => {
    const key = matchKey(p.name);
    const list = existingParties.get(key) ?? [];
    list.push({ id: p.id, kind, opening_balance: Number(p.opening_balance) || 0 });
    existingParties.set(key, list);
  };
  customers.forEach((p) => addExisting(p, "customer"));
  suppliers.forEach((p) => addExisting(p, "supplier"));

  const existing: ExistingData = {
    products: new Map(products.map((p) => [normalizeName(p.name), p.id] as const)),
    parties: existingParties,
  };

  const onFile = async (file: File) => {
    // Restore is the first thing a new account opens, and a brand-new account may have no company yet.
    // It is created here instead of turning him away with «لا توجد شركة مرتبطة بالحساب».
    let cid = companyId;
    if (!cid) {
      cid = await ensureMyCompany();
      if (cid) await qc.invalidateQueries();
    }
    if (!cid) {
      toast.error(t("مش قادر أجهّز شركة للحساب ده. اتأكد من النت وجرّب تاني."));
      return;
    }
    importCompany.current = cid;
    setPhase("parsing");
    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      // بصمة المحتوى: ملف تاني = مفتاح تاني، حتى لو نفس الاسم.
      setFileKey(await fileFingerprint(buffer));
      const data = await parseBackup(buffer, file.name);
      const built = buildPlan(data, { companyId: cid, userId: user.id, existing });
      setPlan(built);
      setPhase("review");
    } catch (e) {
      toast.error(userMessage(e, t("تعذر قراءة الملف")));
      setPhase("pick");
    }
  };

  /**
   * نسخة على الجهاز **قبل** الاستيراد.
   *
   * الاستيراد بيدفع آلاف الصفوف جوه الشركة الحالية، ومش بيتشال: ملف غلط = عملاء وأصناف وفواتير
   * مخلوطة ومفيش رجوع. القاعدة اللي البرنامج بيقولها في «حذف بياناتي» — نسخة الأول — بتنطبق هنا
   * بالحرف.
   */
  const takePreImportBackup = async (): Promise<string> => {
    const { backupFile, deviceBackupFile, saveLocalBackup } = await import("@/lib/backup");
    /**
     * **نسخة الجهاز الأول (سريعة)، وبس لو ناقصة نروح للسيرفر — ولو الاتنين ناقصين بنقف.**
     *
     * الاستيراد مش بيترجع، فالنسخة اللي بيرجع منها لازم تكون كاملة. `complete` كانت بتتقرا
     * وتترمي: ملف ناقص (جدول من كاش الموبايل أو جدول ما اتقراش) كان بيتحفظ باسم «قبل-استيراد»
     * ويتقال للمستخدم إن نسخته محفوظة — وهي مش نسخة (٢٠ ديسمبر ٢٠٢٦). «حذف بياناتي» بيرفض النسخة
     * الناقصة بنفس السبب، والقاعدة دي بتنطبق هنا بالحرف زي ما الكومنت فوق بيقول.
     */
    let built = await deviceBackupFile();
    if (!built.complete) built = await backupFile();
    if (!built.complete) {
      throw new Error(
        t("النسخة ناقصة: {list}", { list: built.missing.join(t("، ")) || t("جداول ما اتقرتش") }),
      );
    }
    const file = built.file;
    const stamped = new File(
      [file],
      file.name.replace(/\.json(\.gz)?$/, "") +
        `-${t("قبل-استيراد")}-${cairoDay(new Date())}` +
        (file.name.endsWith(".gz") ? ".json.gz" : ".json"),
      { type: file.type },
    );
    const saved = await saveLocalBackup(stamped);
    return saved.name;
  };
  const run = async () => {
    if (!plan) return;
    setPhase("running");
    try {
      const cid = importCompany.current ?? companyId;
      if (!cid) return;
      // النسخة الأول — ولو فشلت، الاستيراد ما يبدأش من غير موافقة صريحة: استيراد بلا رجوع
      // أسوأ من «جرّب تاني». **بس «الذاكرة مليانة» كانت بتقفل الاستيراد خالص ومفيش بديل**
      // (١٨ ديسمبر ٢٠٢٦) — بقى يسأله، ولو وافق يكمل وهو عارف إنه بلا نسخة.
      let backupName = "";
      try {
        backupName = await takePreImportBackup();
        setBackupNote(backupName);
      } catch (e) {
        const goOn = await askConfirm({
          message: t("مقدرتش آخد نسخة احتياطية قبل الاستيراد ({why}). تكمل من غير نسخة؟", {
            why: userMessage(e, t("مفيش مساحة على الجهاز")),
          }),
          confirmLabel: t("كمّل من غير نسخة"),
          cancelLabel: t("أوقف"),
          danger: true,
        });
        if (!goOn) {
          setPhase("review");
          toast.error(t("الاستيراد مبدأش — فضّي مساحة على الموبايل وجرّب تاني."));
          return;
        }
        setBackupNote(t("من غير نسخة — انت وافقت"));
      }
      const outcome = await runImport(plan, cid, storageKey, setProgress);
      await qc.invalidateQueries();
      setLastError(null);
      setSkippedNote(outcome.skippedNote);
      setBackupNote(backupName);
      setPhase("done");
      if (outcome.skippedNote)
        toast.warning(t("الاستيراد خلص، بس فيه صفوف السيرفر ماخدهاش — التفاصيل تحت"), {
          duration: 12_000,
        });
      else toast.success(t("تم الاستيراد بنجاح"));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setLastError(msg);
      toast.error(t("تعذر الاستيراد. جرّب تاني، هيكمل من حيث توقف."));
      setPhase("review");
    }
  };

  const failed = plan?.recon.filter((r) => !r.ok) ?? [];
  const conflicts = plan?.partyMatches.filter((m) => m.state === "conflict") ?? [];

  // بوابة الدور: الاستيراد بيكتب آلاف الصفوف في الشركة — مالك أو مدير بس.
  if (!deviceAllows(user?.id ?? null, COMPANY_ADMIN)) {
    return (
      <div>
        <PageHeader back title={t("استيراد بيانات من برنامج تاني")} />
        <div
          className="rounded-xl border border-dashed border-warning/60 bg-warning/10 p-4 text-center"
          role="status"
        >
          <p className="text-sm font-bold text-warning-deep">{t("الاستيراد للمالك أو المدير")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("كلّم المالك لو محتاج تستورد ملف.")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      <PageHeader
        title={t("استيراد بيانات من برنامج تاني")}
        subtitle={t("انقل الأصناف والعملاء والموردين والفواتير من نسخة احتياطية")}
        back
      />

      {(phase === "pick" || phase === "parsing") && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = "";
            }}
          />
          <Button
            size="xl"
            className="w-full"
            disabled={phase === "parsing"}
            onClick={() => inputRef.current?.click()}
          >
            {phase === "parsing" ? <Loader2 className="animate-spin" /> : <FileUp />}
            {phase === "parsing" ? t("بيقرأ الملف...") : t("اختار ملف النسخة الاحتياطية")}
          </Button>
          <p className="text-xs text-muted-foreground">
            {t(
              "بيدعم نسخ برنامج المبيعات على أندرويد. لو برنامجك صيغة تانية ابعتهالنا ونضيفها. الملف بيتقرا على جهازك ومش بيترفع غير بموافقتك.",
            )}
          </p>
          <div className="rounded-lg border border-border/70 bg-background p-3 text-xs leading-relaxed">
            <p className="font-semibold">{t("عندك ملف إكسل أو CSV؟")}</p>
            <p className="mt-0.5 text-muted-foreground">
              {t("العملاء والموردين والأصناف بس، من أي ملف إكسل — من غير فواتير.")}
            </p>
            <Link to="/import-sheet" className="mt-1 block font-semibold text-primary">
              {t("استيراد عملاء وأصناف من إكسل")}
            </Link>
          </div>
          {savedProgress && (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-info">
              <UploadCloud className="size-4" />{" "}
              {t("فيه استيراد سابق متوقف — اختار نفس الملف وهيكمل من حيث توقف.")}
            </p>
          )}
        </section>
      )}

      {phase === "review" && plan && (
        <>
          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="font-bold">
              {t("ملخص الملف")} {fileName ? `— ${fileName}` : ""}
            </div>
            <p className="text-xs text-muted-foreground">{plan.formatLabel}</p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Stat
                label={t("أصناف جديدة")}
                value={plan.stats.productsNew}
                extra={
                  plan.stats.productsReused
                    ? `${t("ومتطابق مع الموجود:")} ` + plan.stats.productsReused
                    : undefined
                }
              />
              <Stat
                label={t("عملاء وموردين جدد")}
                value={plan.stats.partiesNew}
                extra={
                  plan.stats.partiesMatched
                    ? `${t("ومتطابق مع الموجود:")} ${plan.stats.partiesMatched}`
                    : undefined
                }
              />
              <Stat
                label={t("فواتير")}
                value={plan.stats.invoices}
                extra={`${plan.stats.cashInvoices} ${t("نقدي")} / ${plan.stats.creditInvoices} ${t("آجل")}`}
              />
              <Stat label={t("سندات قبض وصرف")} value={plan.stats.vouchers} />
              <Stat
                label={t("إجمالي المبيعات (بعد الخصم)")}
                value={<Money value={plan.stats.salesTotal} settings={settings} />}
                extra={t("فواتير البيع بس — من غير المشتريات")}
              />
              <Stat
                label={t("المشتريات (بعد الخصم)")}
                value={<Money value={plan.stats.purchasesTotal} settings={settings} />}
                extra={t("فواتير الموردين — بضاعة اتشرت مش بيع")}
              />
              <Stat
                label={t("مدفوع مع الفواتير")}
                value={<Money value={plan.stats.paidWithInvoices} settings={settings} />}
                extra={t("اللي اندفع على الفواتير نفسها")}
              />
              <Stat
                label={t("سندات قبض")}
                value={<Money value={plan.stats.collectedTotal} settings={settings} />}
                extra={
                  plan.stats.paidOutTotal
                    ? `${t("صرف")} ${moneyWithCurrency(plan.stats.paidOutTotal, settings)}`
                    : t("السندات لوحدها — مش المدفوع مع الفواتير")
                }
              />
            </div>
            {plan.stats.dateFrom && plan.stats.dateTo && (
              <p className="text-xs text-muted-foreground">
                {t("الفترة:")} {formatDate(plan.stats.dateFrom)} — {formatDate(plan.stats.dateTo)}
              </p>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="font-bold">{t("مطابقة العملاء والموردين")}</div>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <Stat label={t("متطابق مع الموجود")} value={plan.stats.partiesMatched} />
              <Stat label={t("جديد")} value={plan.stats.partiesNew} />
              <Stat label={t("محتاج مراجعة")} value={plan.stats.partiesConflicts} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                "اللي متطابق بيتحط عليه فواتيره وسنداته بدل ما يتكرر. ولو عليه رصيد قديم من استيراد سابق، بيتبدل بالسجل الجاي عشان مايتحسبش مرتين.",
              )}
            </p>
            {plan.stats.zeroQtyWithSales > 0 && (
              <p className="mt-3 rounded-xl bg-warning/10 p-3 text-xs font-semibold text-warning-deep">
                {t(
                  "{n} صنف هيتستورد برصيد صفر وعليه مبيعات في السجل — أول بيع جديد هيخلّيه «مخزون سالب». سجّل رصيد افتتاحي بعد الاستيراد.",
                  { n: String(plan.stats.zeroQtyWithSales) },
                )}
              </p>
            )}
            {plan.stats.balancesCleared > 0 && (
              <p className="text-xs font-semibold text-info">
                {t("هيتظبط رصيد افتتاحي لـ")} {plan.stats.balancesCleared}{" "}
                {t("عميل/مورد — السجل الجاي بيغطيه بالكامل.")}
              </p>
            )}
            {plan.stats.partiesConflicts > 0 && (
              <details className="text-xs" open>
                <summary className="cursor-pointer font-semibold text-warning-deep">
                  {t("محتاج مراجعة")} ({plan.stats.partiesConflicts})
                </summary>
                <div className="mt-1 max-h-40 space-y-1 overflow-auto text-muted-foreground">
                  {conflicts.slice(0, showAll ? conflicts.length : 40).map((m) => (
                    <div key={`${m.kind}:${m.name}`} className="border-b border-border/60 py-0.5">
                      <span className="font-semibold text-foreground">{m.name}</span> — {m.reason}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="font-bold">{t("مطابقة الأرصدة")}</div>
            {failed.length === 0 ? (
              <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
                <CheckCircle2 className="size-4" />{" "}
                {t("كل أرصدة العملاء والموردين متطابقة مع البرنامج القديم")} ({plan.recon.length})
              </p>
            ) : (
              <>
                <p className="flex items-center gap-1.5 text-sm font-semibold text-destructive-deep">
                  <TriangleAlert className="size-4" />{" "}
                  {t("فيه أرصدة غير متطابقة — الاستيراد متوقف لحمايتك")}
                </p>
                <div className="max-h-40 space-y-1 overflow-auto text-xs">
                  {failed.slice(0, showAll ? failed.length : 20).map((r) => (
                    <div
                      key={r.name}
                      className="flex justify-between gap-2 border-b border-border/60 py-1"
                    >
                      <span>{r.name}</span>
                      <span className="text-muted-foreground">
                        <Money value={r.computed} settings={settings} /> /{" "}
                        <Money value={r.expected} settings={settings} />
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
            {plan.skipped.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer font-semibold">
                  {t("صفوف اتخطت (غير مهمة)")} ({plan.skipped.length})
                </summary>
                <div className="mt-1 space-y-1 text-muted-foreground">
                  {plan.skipped.slice(0, showAll ? plan.skipped.length : 30).map((s) => (
                    <div key={s.ref} className="border-b border-border/60 py-0.5">
                      {s.reason}
                    </div>
                  ))}
                </div>
              </details>
            )}
            {(conflicts.length > 40 || failed.length > 20 || plan.skipped.length > 30) && (
              <button
                type="button"
                className="text-xs font-semibold text-primary underline"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll
                  ? t("اقفل القوايم الطويلة")
                  : t("اعرض كل الصفوف (محتاج مراجعة {a}، غير متطابقة {b}، اتخطت {c})", {
                      a: String(conflicts.length),
                      b: String(failed.length),
                      c: String(plan.skipped.length),
                    })}
              </button>
            )}
            {plan.warnings.map((w) => (
              <p key={w} className="text-xs text-warning-deep">
                {w}
              </p>
            ))}
          </section>

          <section className="space-y-2 rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground shadow-card">
            <p>{t("اللي هيحصل عند الاستيراد:")}</p>
            <ul className="list-inside list-disc space-y-1">
              <li>{t("الفواتير القديمة بتتسجل بتاريخها الأصلي ومن غير ما تأثر على المخزون.")}</li>
              <li>
                {t(
                  "أرقام الفواتير المستوردة تبدأ بـ ق- وبعدها ترقيم فواتيرك الجديدة يكمل بعد آخر رقم مستورد.",
                )}
              </li>
              <li>{t("الأصناف بسعر آخر بيع، وسعر الشراء والمخزون صفر — تكملهم براحتك بعدين.")}</li>
              <li>
                {t(
                  "تليفونات وعناوين العملاء والموردين مش موجودة في ملف البرنامج القديم — هتضيفها من كارت العميل بعدين.",
                )}
              </li>
              <li>
                {t(
                  "الصفوف بتتسجل على دفعات: لو النت اتقطع في النص، جزء ممكن يكون اتسجل فعلاً. كمّل من نفس الملف — بيكمل من مكانه وما بيكررش أي صف.",
                )}
              </li>
            </ul>
            {/* **الرجوع مكتوب** (٢٠ ديسمبر ٢٠٢٦): الاستيراد بيضيف، مش بيمسح، فمفيش زرار «الغي الاستيراد».
                الطريق الوحيد للرجوع هو حذف البيانات واستعادة النسخة اللي اتاخدت قبل الاستيراد — وكان
                موجود وشغال، بس مكتوب في مكانش. اللي بيدفع آلاف الصفوف لازم يعرف إزاي يرجع. */}
            <p className="border-t border-border pt-2">
              {t(
                "الرجوع: الاستيراد بيضيف ومابيمسحش. لو الملف طلع غلط، الطريق هو «حذف بياناتي» (بياخد نسخة الأول) وبعدين استعادة النسخة اللي اتاخدت قبل الاستيراد.",
              )}
            </p>
            {savedProgress && (
              <p className="font-semibold text-info">{t("هيكمل من حيث توقف الاستيراد السابق.")}</p>
            )}
          </section>

          <Button size="xl" className="w-full" disabled={!reconPassed(plan)} onClick={run}>
            <UploadCloud /> {t("ابدأ الاستيراد")}
          </Button>
          {savedProgress && (
            <Button
              variant="ghost"
              className="w-full text-xs text-muted-foreground"
              onClick={async () => {
                await discardImport(storageKey);
                toast.success(
                  t(
                    "اتلغى الاستيراد المتوقف — الصفوف المرفوعة للسيرفر اتمسحت. أي صف كان اتثبت في الحساب قبل الإلغاء باقي زي ما هو.",
                  ),
                );
                setPlan(null);
                setPhase("pick");
              }}
            >
              {t("الغي الاستيراد المتوقف وابدأ من الأول")}
            </Button>
          )}
          {lastError && (
            <div
              className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive-deep"
              dir="auto"
            >
              <p className="font-bold">{t("آخر خطأ — صوّر الشاشة دي وابعتها لنا:")}</p>
              <p className="mt-1 select-all break-words">{lastError}</p>
            </div>
          )}
          {!reconPassed(plan) && failed.length > 0 && (
            <p className="text-center text-xs text-destructive-deep">
              {t("راجع الأرصدة اللي مش متطابقة الأول أو ابعتلنا الملف.")}
            </p>
          )}
          {/* **الزرار مقفول وليه سبب**: ملف فيه عملاء/أصناف بس (مفيش فواتير ولا سندات) كان
              بيسيب الزرار مقفول من غير كلمة (١٨ ديسمبر ٢٠٢٦). */}
          {!reconPassed(plan) && failed.length === 0 && (
            <p className="text-center text-xs text-muted-foreground">
              {t(
                "الملف مفيهوش فواتير ولا سندات، والأرصدة بتتبني من الحركة — استورد العملاء من «استيراد شيت» بدل ده.",
              )}
            </p>
          )}
        </>
      )}

      {phase === "running" && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="font-bold">{t("جارٍ الاستيراد...")}</div>
          <p className="text-xs text-muted-foreground">
            {t(
              "خلي الشاشة شغالة لحد ما يخلص. البيانات مش بتظهر في التطبيق غير في الآخر مرة واحدة. لو اتقطع، افتح الصفحة وكمّل بنفس الملف.",
            )}
          </p>
          {progress && (
            <>
              <div className="flex justify-between text-sm">
                <span>{STAGE_LABELS[progress.stage]}</span>
                <span dir="ltr" className="text-muted-foreground">
                  {progress.done} / {progress.total}
                  {progress.stage === "commit" ? ` ${t("دفعة")}` : ""}
                </span>
              </div>
              <Progress value={progress.total ? (progress.done / progress.total) * 100 : 0} />
            </>
          )}
        </section>
      )}

      {phase === "done" && plan && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 text-center shadow-card">
          <CheckCircle2 className="mx-auto size-10 text-success" />
          <div className="font-bold">{t("تم الاستيراد بنجاح")}</div>
          <p className="text-sm text-muted-foreground">
            {t("اتسجّلت")} {plan.stats.invoices} {t("فاتورة و")} {plan.stats.vouchers} {t("سند و")}{" "}
            {plan.stats.partiesNew}{" "}
            {t("عميل/مورد. هتلاقيهم في شاشاتهم المعتادة وكشوفات الحساب جاهزة.")}
          </p>
          {backupNote && (
            <p className="rounded-lg bg-muted px-2 py-1.5 text-xs text-muted-foreground">
              {t("نسخة احتياطية قبل الاستيراد محفوظة على الجهاز: {name}", { name: backupNote })}
            </p>
          )}
          {skippedNote && (
            <div
              className="rounded-lg border border-destructive/60 bg-destructive/5 p-3 text-start"
              role="alert"
            >
              <p className="text-xs font-bold text-destructive-deep">
                {t("فيه صفوف السيرفر ماخدهاش")}
              </p>
              <p className="mt-1 text-xs leading-relaxed">{skippedNote}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "غالبًا ليها نفس المعرّف أو نفس الرقم عندك بالفعل. الباقي كله اتسجل، ومفيش حاجة اتمسحت.",
                )}
              </p>
            </div>
          )}
          <Button
            className="w-full"
            onClick={() => {
              setPhase("pick");
              setPlan(null);
              setSkippedNote(null);
            }}
          >
            {t("استيراد ملف تاني")}
          </Button>
        </section>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  extra,
}: {
  label: string;
  value: ReactNode;
  extra?: string | undefined;
}) {
  return (
    <div className="rounded-lg border border-border/70 bg-background p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-bold">{value}</div>
      {extra && <div className="text-xs text-muted-foreground">{extra}</div>}
    </div>
  );
}
