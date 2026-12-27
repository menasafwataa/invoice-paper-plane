import { createFileRoute, Link } from "@tanstack/react-router";
import { PermissionGate } from "@/components/app/NotAllowed";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileSpreadsheet, Loader2, TriangleAlert, UploadCloud } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { Button } from "@/components/ui/button";
import { categoriesQuery, partiesQuery, productsQuery, teamQuery } from "@/lib/data";
import { useOnlineNow } from "@/lib/offline-status";
import { readSheetFile } from "@/lib/sheet/read";
import {
  autoMapping,
  cellText,
  detectHeader,
  detectKind,
  fieldsFor,
  labelFor,
  type SheetKind,
  type SheetTable,
} from "@/lib/sheet/table";
import { buildSheetPlan, rowsToWrite, type ExistingRow, type PlannedRow } from "@/lib/sheet/plan";
import type { ImportOutcome } from "@/lib/sheet/run";
import { runSheetImport } from "@/lib/sheet/run";
import { applySheetImportLocally } from "@/lib/sheet/local-apply";
import { isLocalOnly } from "@/lib/local-only";
import { isNetworkFailure } from "@/lib/offline-errors";
import { storedUserId } from "@/lib/auth-session";
import { writeOrQueue } from "@/lib/write-queue";
import { t } from "@/lib/i18n";
import { userMessage } from "@/lib/user-error";
import { settleWithin } from "@/lib/prefetch";

export const Route = createFileRoute("/_authenticated/import-sheet")({
  head: () => ({
    meta: [
      { title: "استيراد من إكسل — المندوب" },
      {
        name: "description",
        content: "استورد العملاء والموردين والأصناف من ملف إكسل أو CSV، مع معاينة قبل أي كتابة.",
      },
      { property: "og:title", content: "استيراد من إكسل — المندوب" },
      { property: "og:description", content: "انقل عملاءك وأصنافك من أي برنامج في دقيقة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    settleWithin([
      qc.ensureQueryData(productsQuery()),
      qc.ensureQueryData(partiesQuery("customers")),
      qc.ensureQueryData(partiesQuery("suppliers")),
      qc.ensureQueryData(categoriesQuery()),
      qc.ensureQueryData(teamQuery()).catch(() => null),
    ]),
  /**
   * **بوابة الصلاحية** (٢٤ ديسمبر ٢٠٢٦): الشاشة كانت مفتوحة لأي حد داخل الحساب. كشف الصلاحيات
   * بيقول «مقفول» على الشاشة دي، فلازم تكون مقفولة فعلاً — وإلا الكشف بيوعد بحاجة البرنامج ما بيعملهاش.
   */
  component: () => (
    <PermissionGate permission="settings">
      <ImportSheetPage />
    </PermissionGate>
  ),
});

type Phase = "pick" | "reading" | "map" | "importing" | "done";

const KIND_LABELS: Record<SheetKind, string> = {
  customers: "عملاء",
  suppliers: "موردين",
  products: "أصناف",
};

const ACTION_LABELS: Record<PlannedRow["action"], string> = {
  create: "جديد",
  update: "تحديث",
  skip: "متخطى",
  error: "مشكلة",
};

const ACTION_CLASS: Record<PlannedRow["action"], string> = {
  create: "bg-success/15 text-success",
  update: "bg-info/15 text-info",
  skip: "bg-secondary text-muted-foreground",
  error: "bg-destructive/15 text-destructive-deep",
};

function ImportSheetPage() {
  const qc = useQueryClient();
  const online = useOnlineNow();
  const { data: team } = useSuspenseQuery(teamQuery());
  const { data: products } = useSuspenseQuery(productsQuery());
  const { data: customers } = useSuspenseQuery(partiesQuery("customers"));
  const { data: suppliers } = useSuspenseQuery(partiesQuery("suppliers"));
  const { data: categories } = useSuspenseQuery(categoriesQuery());

  const [phase, setPhase] = useState<Phase>("pick");
  const [fileName, setFileName] = useState<string | null>(null);
  const [table, setTable] = useState<SheetTable | null>(null);
  const [headerRow, setHeaderRow] = useState(1);
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<SheetTable["rows"]>([]);
  const [kind, setKind] = useState<SheetKind>("customers");
  const [mapping, setMapping] = useState<Array<string | null>>([]);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  /** The import is on the device and will run on the server: the numbers shown are what will be written. */
  const [queued, setQueued] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isAdmin = team?.me?.role === "owner" || team?.me?.role === "manager";

  const existing = useMemo<ExistingRow[]>(() => {
    if (kind === "products") return products as unknown as ExistingRow[];
    return (kind === "customers" ? customers : suppliers) as unknown as ExistingRow[];
  }, [kind, products, customers, suppliers]);

  const plan = useMemo(
    () =>
      buildSheetPlan({
        kind,
        headers,
        mapping,
        rows: dataRows,
        existing,
        categories: categories.map((c) => ({ id: c.id, name: c.name })),
        isAdmin,
      }),
    [kind, headers, mapping, dataRows, existing, categories, isAdmin],
  );

  const toWrite = rowsToWrite(plan);
  const blocked = plan.problems.length > 0 || toWrite.length === 0;

  const onFile = async (file: File) => {
    setPhase("reading");
    setFileName(file.name);
    setLastError(null);
    setOutcome(null);
    try {
      const read = await readSheetFile(await file.arrayBuffer(), file.name);
      const detected = detectHeader(read);
      if (detected.headers.length === 0) throw new Error("الملف مفيهوش عناوين أعمدة.");
      const guessed = detectKind(detected.headers) ?? "customers";
      setTable(read);
      setHeaderRow(detected.headerRow);
      setHeaders(detected.headers);
      setDataRows(detected.rows);
      setKind(guessed);
      setMapping(autoMapping(detected.headers, guessed));
      setPhase("map");
    } catch (e) {
      toast.error(userMessage(e, t("تعذر قراءة الملف")));
      setPhase("pick");
    }
  };

  const changeKind = (next: SheetKind) => {
    setKind(next);
    setMapping(autoMapping(headers, next));
  };

  const setColumn = (index: number, key: string) => {
    setMapping((prev) => prev.map((v, i) => (i === index ? (key === "" ? null : key) : v)));
  };

  const run = async () => {
    // The file is read and checked on the device, and the import itself waits on the device too: it
    // goes to the server when the connection is there, running the same function it always ran so
    // the merge rules cannot disagree with the app. The tap never needs the network.
    setPhase("importing");
    setLastError(null);
    try {
      if (isLocalOnly()) {
        /**
         * **الاستيراد بلا مالك ما بيكتبش** (٢٧ ديسمبر ٢٠٢٦): كان بيمشي بـ`storedUserId() ?? ""`،
         * فالصفوف تتكتب تحت مفتاح فاضي وتختفي من كل شاشة. بنرفض بصوت عالي بدل استيراد وهمي.
         */
        const importUid = storedUserId();
        if (!importUid) {
          setPhase("map");
          setLastError(t("مش قادر أعرّف المستخدم على الجهاز — اقفل البرنامج وافتحه تاني وجرّب."));
          toast.error(t("الاستيراد مش هيتحفظ — مفيش مستخدم على الجهاز"));
          return;
        }
        const done = await applySheetImportLocally(importUid, kind, toWrite);
        setQueued(false);
        setOutcome(done);
        await qc.invalidateQueries();
        setPhase("done");
        toast.success(t("تم الاستيراد"));
        return;
      }
      try {
        const done = await runSheetImport(kind, toWrite);
        setQueued(false);
        setOutcome(done);
      } catch (e) {
        if (!isNetworkFailure(e)) throw e;
        const how = await writeOrQueue({ op: "sheet_import", args: { kind, rows: toWrite } });
        setQueued(how === "queued");
        setOutcome({ created: plan.stats.create, updated: plan.stats.update, rows: toWrite.length, dropped: [] });
      }
      await qc.invalidateQueries();
      setPhase("done");
      toast.success(queued ? t("الاستيراد اتحفظ على الموبايل — هيتنفذ على السيرفر لوحده") : t("تم الاستيراد"));
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      setLastError(reason);
      // السبب الحقيقي بيتقال في التنبيه نفسه كمان: الكارت اللي تحت الزرار ممكن يكون بره الشاشة،
      // وأول حاجة المستخدم بيشوفها هي التنبيه.
      toast.error(t("تعذر الاستيراد — مفيش حاجة اتسجلت"), {
        description: reason.length > 180 ? `${reason.slice(0, 180)}…` : reason,
        duration: 12000,
      });
      setPhase("map");
    }
  };

  const usedKeys = new Set(mapping.filter((m): m is string => !!m));

  return (
    <div className="space-y-4 pb-24">
      <PageHeader
        title={t("استيراد من إكسل")}
        subtitle={t("العملاء والموردين والأصناف من ملف إكسل أو CSV")}
        back
      />

      {(phase === "pick" || phase === "reading") && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = "";
            }}
          />
          <Button size="xl" className="w-full" disabled={phase === "reading"} onClick={() => inputRef.current?.click()}>
            {phase === "reading" ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />}
            {phase === "reading" ? t("بيقرأ الملف...") : t("اختار ملف إكسل أو CSV")}
          </Button>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              "بيدعم xlsx و csv (وأي جدول محفوظ من برنامج قديم باسم xls). الملف بيتقري على جهازك، ومفيش أي حاجة بتتسجل قبل ما تشوف المعاينة وتوافق.",
            )}
          </p>
          <div className="rounded-lg border border-border/70 bg-background p-3 text-xs leading-relaxed text-muted-foreground">
            <p className="mb-1 font-semibold text-foreground">{t("إيه اللي محتاجه في الملف؟")}</p>
            <p>{t("عمود فيه الاسم (إلزامي)، وبعده أي حاجة من: الموبايل، الكود، العنوان، الرصيد — أو للأصناف: سعر البيع، سعر الشراء، الكمية، الوحدة، القسم.")}</p>
            <p className="mt-1">{t("أسماء الأعمدة بالعربي أو الإنجليزي، ولو مش مفهومة هتحددها بنفسك في الخطوة اللي بعدها.")}</p>
          </div>
        </section>
      )}

      {(phase === "map" || phase === "importing") && table && (
        <>
          <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-bold">{fileName}</div>
                <p className="text-xs text-muted-foreground">
                  {t("العناوين في صف {n} — {rows} صف بيانات", { n: headerRow, rows: dataRows.length })}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setPhase("pick")}>
                {t("غيّر الملف")}
              </Button>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("الملف ده فيه إيه؟")}</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(Object.keys(KIND_LABELS) as SheetKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => changeKind(k)}
                    className={
                      "rounded-lg border px-2 py-2 text-sm font-semibold transition " +
                      (kind === k ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground")
                    }
                  >
                    {t(KIND_LABELS[k])}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="font-bold">{t("الأعمدة")}</div>
            <p className="text-xs text-muted-foreground">
              {t("راجع كل عمود: بنقوله ده أنهي حاجة في البرنامج. «تجاهل» يعني العمود مش هيتقري.")}
            </p>
            <div className="space-y-2">
              {headers.map((header, i) => {
                const sample = cellText(dataRows.find((r) => cellText(r.cells[i] ?? ""))?.cells[i] ?? "");
                const current = mapping[i] ?? "";
                return (
                  <div key={`${header}-${i}`} className="rounded-lg border border-border/70 bg-background p-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{header || t("عمود {n}", { n: i + 1 })}</span>
                      {sample && <span className="shrink-0 text-[11px] text-muted-foreground">{t("مثال:")} {sample.slice(0, 24)}</span>}
                    </div>
                    <select
                      value={current}
                      onChange={(e) => setColumn(i, e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                    >
                      <option value="">{t("تجاهل")}</option>
                      {fieldsFor(kind).map((f) => (
                        <option key={f.key} value={f.key} disabled={f.key !== current && usedKeys.has(f.key)}>
                          {t(f.label)}
                          {f.required ? " *" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-2 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="font-bold">{t("المعاينة — قبل أي كتابة")}</div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Stat label={t("هيتضاف جديد")} value={plan.stats.create} tone="text-success" />
              <Stat label={t("هيتحدّث")} value={plan.stats.update} tone="text-info" />
              <Stat label={t("هيتخطى")} value={plan.stats.skip} />
              <Stat label={t("فيه مشكلة")} value={plan.stats.error} tone={plan.stats.error ? "text-destructive-deep" : undefined} />
            </div>

            {plan.warnings.map((w) => (
              <p key={w} className="text-xs text-warning-deep">{w}</p>
            ))}

            <div className="max-h-64 space-y-1 overflow-auto">
              {plan.rows.slice(0, 40).map((row) => (
                <div key={row.rowNumber} className="flex items-start gap-2 border-b border-border/60 py-1 text-xs">
                  <span className="w-8 shrink-0 text-muted-foreground">{row.rowNumber}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{row.name || t("—")}</span>
                    <span className="block truncate text-muted-foreground">
                      {row.action === "update" && row.changes.length > 0
                        ? `${t("هيتغير:")} ${row.changes.join("، ")}`
                        : (row.reason ?? "")}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${ACTION_CLASS[row.action]}`}>
                    {t(ACTION_LABELS[row.action])}
                  </span>
                </div>
              ))}
            </div>
            {plan.rows.length > 40 && (
              <p className="text-xs text-muted-foreground">{t("وباقي {n} صف — كلهم داخلين في الحساب.", { n: plan.rows.length - 40 })}</p>
            )}

            {plan.problems.length > 0 && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive-deep">
                <p className="flex items-center gap-1.5 font-bold">
                  <TriangleAlert className="size-4" /> {t("الاستيراد متوقف لحد ما المشاكل تتصلح")}
                </p>
                <ul className="mt-1 list-inside list-disc space-y-0.5">
                  {plan.problems.slice(0, 8).map((p) => (
                    <li key={p} className="break-words">{p}</li>
                  ))}
                </ul>
              </div>
            )}

            {!online && (
              <p className="text-xs font-semibold text-warning-deep">
                {t("مفيش نت — الاستيراد هيتحفظ على الموبايل وهيتنفذ على السيرفر لوحده أول ما الشبكة ترجع.")}
              </p>
            )}
          </section>

          {lastError && (
            <div className="rounded-lg border-2 border-destructive bg-destructive/10 p-3 text-xs leading-relaxed text-destructive-deep" dir="auto">
              <p className="font-bold">{t("آخر محاولة فشلت — مفيش حاجة اتسجلت. السبب:")}</p>
              <p className="mt-1 select-all break-words">{lastError}</p>
            </div>
          )}

          <Button size="xl" className="w-full" disabled={blocked || phase === "importing"} onClick={run}>
            {phase === "importing" ? <Loader2 className="animate-spin" /> : <UploadCloud />}
            {phase === "importing"
              ? t("بيستورد...")
              : t("استورد {n} صف", { n: toWrite.length })}
          </Button>

          <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
            {t("كل الصفوف بتتسجل مرة واحدة: يا كله يا ولا صف. لو حصل أي خطأ، مفيش حاجة بتتسجل.")}
          </p>
        </>
      )}

      {phase === "done" && outcome && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 text-center shadow-card">
          <CheckCircle2 className="mx-auto size-10 text-success" />
          <div className="font-bold">{queued ? t("الاستيراد جاهز") : t("تم الاستيراد")}</div>
          <p className="text-sm text-muted-foreground">
            {t("اتضاف {c} واتحدّث {u} — من {n} صف في الملف.", {
              c: outcome.created,
              u: outcome.updated,
              n: outcome.rows,
            })}
          </p>
          {queued && (
            // **الرسالة تقول الحالة الحقيقية** (١٩ ديسمبر ٢٠٢٦): كانت بتقول «أول ما الشبكة ترجع»
            // والشبكة شغالة — كلام مضلّل. الطابور بيبعت في الخلفية على طول لو فيه نت.
            <p className="text-xs leading-relaxed text-muted-foreground">
              {online
                ? t("محفوظ على الموبايل — الطابور بيبعته للسيرفر في الخلفية دلوقتي. الأرقام فوق هي اللي هتتسجل.")
                : t("محفوظ على الموبايل — هيتنفذ على السيرفر أول ما الشبكة ترجع. الأرقام فوق هي اللي هتتسجل.")}
            </p>
          )}
          {outcome.dropped.includes("opening_balance") && (
            <p className="text-xs text-warning-deep">
              {t("الرصيد الافتتاحي وحد الائتمان بيتسجلوا للمالك أو المدير بس — الصفوف اتسجلت من غيرهم.")}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Link to={kind === "products" ? "/products" : "/parties"} search={kind === "products" ? {} : { kind }}>
              <Button className="w-full" variant="outline">
                {t("افتح {what}", { what: t(KIND_LABELS[kind]) })}
              </Button>
            </Link>
            <Button
              className="w-full"
              onClick={() => {
                setPhase("pick");
                setTable(null);
                setHeaders([]);
                setDataRows([]);
                setMapping([]);
                setOutcome(null);
                setFileName(null);
              }}
            >
              {t("استيراد ملف تاني")}
            </Button>
          </div>
        </section>
      )}

      <p className="text-center text-[11px] text-muted-foreground">
        {t("بتستورد نسخة احتياطية كاملة (فواتير وسندات)؟ استخدم")}{" "}
        <Link to="/import-legacy" className="font-semibold text-primary">
          {t("استيراد بيانات من برنامج تاني")}
        </Link>
      </p>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string | undefined }) {
  return (
    <div className="rounded-lg border border-border/70 bg-background p-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`font-bold ${tone ?? ""}`}>{value}</div>
    </div>
  );
}
