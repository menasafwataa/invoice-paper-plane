import { EMPTY_SETTINGS } from "@/lib/types";
import { shopName } from "@/lib/share";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { Money } from "@/components/app/Money";
import { balanceTone, custodySideWord, custodyTone } from "@/lib/accounting";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FileDown, Plus, Printer, Wallet } from "lucide-react";
import { advancesQuery, expensesQuery, invoicesQuery, paymentsQuery, settingsQuery, teamQuery } from "@/lib/data";
import { formatDateTime, formatDayKey, formatMoney, parseNumber, moneyWithCurrency, currencyOf } from "@/lib/format";
import { applyQueuedInvoiceWrites, applyQueuedPaymentWrites, pendingAsInvoices, pendingAsPayments, usePendingExpenses, usePendingQueue } from "@/lib/pending";
import { logoSrc, reportHtml, sharePdf } from "@/lib/share";
import { printDoc } from "@/lib/print-doc";
import { ExportXlsx } from "@/components/app/ExportXlsx";
import { SearchBox } from "@/components/app/SearchBox";
import { DateField } from "@/components/app/DateField";
import { NumberField } from "@/components/app/NumberField";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { BranchLine } from "@/components/app/BranchScope";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";
import { defaultCustodyMember } from "@/lib/custody-default";
import { capabilities, roleOf } from "@/lib/permissions";
import { NO_REP_ID, settleReps, settlementFigure, settlementOf, settlementRows } from "@/lib/rep-settlement";
import { writeOrQueue } from "@/lib/write-queue";
import { usePendingWrites } from "@/lib/pending";
import { advanceBalances, advancesWithQueued } from "@/lib/queued-advances";
import { isNetworkFailure, NEEDS_CONNECTION } from "@/lib/offline-errors";
import { cairoDay } from "@/lib/cairo-time";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";

export const Route = createFileRoute("/_authenticated/custody")({
  head: () => ({
    meta: [
      { title: "العهدة والسلف — المندوب" },
      { name: "description", content: "صندوق نقدية كل مندوب: تسليم العهدة وتسوياتها." },
      { property: "og:title", content: "العهدة والسلف — المندوب" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    // كل رقم في الشاشة بيتحسب من المستندات اللي على الجهاز — قاعدة مينا: البرنامج مش سيرفر.
    // الشاشة بتضمن إن قوايم الفواتير والسندات والمصاريف محفوظة بدل ما تسأل دالة على السيرفر.
    settleWithin([
      qc.ensureQueryData(advancesQuery()),
      // الفواتير والسندات (١٠٬٨٣٠ + آلاف) بتوصل بعد الرسم — الشاشة بتحسب من الجهاز زي ما هي،
      // بس ما بتمنعش الرسم عشانها (٢٧ ديسمبر ٢٠٢٦: نفس سبب رجوع الشاشات للرئيسية).
      qc.ensureQueryData(paymentsQuery()),
      qc.ensureQueryData(expensesQuery()),
      qc.ensureQueryData(settingsQuery()),
      qc.ensureQueryData(teamQuery()).catch(() => null),
    ]),
  component: Custody,
});

/** The Cairo calendar day, not the UTC one and not the device's: a sale at 1 AM belongs to that morning. */
const localDay = (iso: string): string => cairoDay(iso);

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * العهدة: صلاحية «المخزون».
 */
function Custody() {
  const denied = useDenied("stock", "العهدة");
  if (denied) return denied;
  return <CustodyBody />;
}

function CustodyBody() {
  const { data: advances = [] } = useQuery(advancesQuery());
  const branchView = useBranchView();
  // A list the device has nothing for must not read as "nothing recorded".
  const advancesMissing = useNotLoaded("advances");
  const [closeDate, setCloseDate] = useState(() => localDay(new Date().toISOString()));
  // المستندات اللي بيتحسب منها كاش كل مندوب، من نسخة الجهاز: فواتير وسندات ومصاريف.
  const { data: invoices = [] } = useQuery(invoicesQuery());
  const { data: payments = [] } = useQuery(paymentsQuery());
  const { data: expenses = [] } = useQuery(expensesQuery());
  const invoicesMissing = useNotLoaded("invoices");
  const paymentsMissing = useNotLoaded("payments");
  const expensesMissing = useNotLoaded("expenses");
  // نسخة ناقصة معناها رقم غلط مش رقم تقريبي: الشاشة تقول «—» بدل ما تجمع نص المستندات.
  /**
   * **الخزنة بتتحسب من الجهاز** (٢٣ ديسمبر ٢٠٢٦): `figuresReady` كانت بتسأل «القوايم نزلت من
   * السيرفر؟» — وسؤال مالوش معنى في وضع الجهاز، فالشاشة كانت تقول «مش محسوب» و«إجمالي كاش اليوم: —»
   * لمينا وهو شغال على الجهاز. في الوضع المحلي المستندات اللي على الجهاز **هي** المصدر.
   */
  const figuresReady = isLocalOnly() ? true : !invoicesMissing && !paymentsMissing && !expensesMissing;
  // Money made on this phone and not sent yet is still this rep's money.
  // الفواتير والسندات اللي على الجهاز مدموجة على السيرفر بنفس الدالة اللي كل الشاشات بتستخدمها:
  // `applyQueued*` بتطبّق تعديلات الطابور وبتمسح الممسوح وبتصفّي بالـid. قبل كده العهدة كانت
  // بتاخد الفواتير من السيرفر زي ما هي + الجديدة من الطابور، ففاتورة معدّلة كانت بتحسب بالقديم
  // هنا وبالجديد في التحصيلات، والسند كان بيتحسب مرتين (نسخة الجهاز + الطابور) — «صرفه» ناقص ألف
  // وتسوية المندوب غلط (مني، ١٨ ديسمبر ٢٠٢٦).
  const pendingQueue = usePendingQueue();
  const queuedExpenses = usePendingExpenses();
  const { data: settingsData } = useQuery(settingsQuery());
  const settings = settingsData ?? EMPTY_SETTINGS;
  const { data: team } = useQuery(teamQuery());
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [member, setMember] = useState("");
  const [kind, setKind] = useState<"give" | "settle">("give");
  const [amount, setAmount] = useState(0);
  // «اكتب المبلغ الأول» بعد ما يلمس الخانة ويسيبها فاضية، مش أول ما النافذة تفتح (٣٣٠).
  const [amountTouched, setAmountTouched] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const me = team?.me ?? null;
  const members = team?.members ?? [];
  // تقرير وتسوية المناديب التانيين: مالك أو مدير (الجدول في src/lib/permissions.ts).
  const isAdmin = capabilities(roleOf(me?.role)).seeRepReports;
  // A member row with no name yet must not read «undefined» on the screen: the shop needs a person
  // it can recognise, so an unnamed member shows the first letters of the id, never a blank word.
  const nameOf = (id: string | null | undefined) => {
    const m = id ? members.find((x) => x.user_id === id) : undefined;
    /**
     * **كود خام مش اسم** (٢٣ ديسمبر ٢٠٢٦): الكود `fb305a` كان بيطلع عنوان رئيسي في ٤ كروت، لأن
     * السطر ده كان بياخد `rep_code` كأنه اسم. من غير اسم، العنوان بيبقى **«مندوب»** — كلمة مفهومة
     * تقول إن ده شخص — والكود بيتحط جنبها للتمييز بس. السبب الجذري إن فيه عضو فريق من غير
     * `display_name` متزامن؛ والـfallback لازم يفضل مفهوم لحد ما يوصل.
     */
    const name = String(m?.display_name ?? "").trim();
    if (name) return name;
    const code = String(m?.rep_code ?? "").trim();
    if (code) return `${t("مندوب")} ${code}`;
    /**
     * **ممنوع معرّف داخلي على الشاشة** (٢٣ ديسمبر ٢٠٢٦، ٣١٠): السطر ده كان بياخد أول ٦ حروف من
     * المعرّف، فجهاز جديد مفيهوش اسم مندوب طلّع «مندوب local-» في ٣ كروت. الـ`local-` و`UUID`
     * و`null` حاجات داخلية: المستخدم بيشوف «مندوب» وبس، والتمييز بكود المندوب لما يبقى موجود.
     */
    return t("مندوب");
  };

  const pendingWrites = usePendingWrites();
  const allAdvances = useMemo(() => advancesWithQueued(advances, pendingWrites), [advances, pendingWrites]);
  const balances = advanceBalances(allAdvances);

  // كاش المندوب = العهدة المفتوحة + اللي حصّله − اللي صرفه. نفس معادلة member_cash() على السيرفر
  // بالحرف، بس محسوبة على الجهاز من المستندات المحفوظة (src/lib/rep-settlement.ts).
  // اللي اتعمل على الموبايل ولسه ما اتبعتش هو فلوس المندوب برضه، فبيتدخل الحساب.
  // اللي اتعمل على الجهاز ده اتعمل بإيد اللي مسجّل دلوقتي — مفيش صاحب تاني ممكن يكون.
  const mergedInvoices = useMemo(
    () => applyQueuedInvoiceWrites(invoices ?? [], pendingQueue, pendingWrites),
    [invoices, pendingQueue, pendingWrites],
  );
  const mergedPayments = useMemo(
    () => applyQueuedPaymentWrites(payments ?? [], pendingWrites),
    [payments, pendingWrites],
  );
  const queuedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const i of pendingAsInvoices(pendingQueue)) ids.add(i.id);
    for (const x of pendingAsPayments(pendingWrites)) ids.add(x.id);
    return ids;
  }, [pendingQueue, pendingWrites]);
  const ownedByMe = <T extends { id?: string; created_by?: string | null }>(doc: T): T =>
    doc.id && queuedIds.has(doc.id) ? { ...doc, created_by: me?.user_id ?? null } : doc;
  const queuedDocs = useMemo(
    () => ({
      invoices: mergedInvoices.map(ownedByMe),
      payments: mergedPayments.map(ownedByMe),
      expenses: queuedExpenses.map((x) => ({ ...x, created_by: me?.user_id ?? null })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mergedInvoices, mergedPayments, queuedExpenses, me?.user_id, queuedIds],
  );
  const whoList = members.filter((m) => isAdmin || m.user_id === me?.user_id);
  // المفاتيح نصّية عشان الـmemo ما يتحسبش من جديد كل رسمة بسبب مصفوفة جديدة بنفس القيم.
  const memberKey = whoList.map((m) => m.user_id).join(",");
  const settlementInput = useMemo(
    () => ({
      memberIds: memberKey ? memberKey.split(",") : [],
      invoices: queuedDocs.invoices,
      payments: queuedDocs.payments,
      expenses: [...expenses, ...queuedDocs.expenses],
      // العهدة اللي لسه في الطابور داخلة زي المستندات التانية: قبل كده كانت `advances` (السيرفر بس)،
      // فالسطر بيقول رقم والكشف المطبوع يقول رقم تاني — والمندوب يبان مدين بفلوس اتسلّمت له.
      advances: allAdvances,
    }),
    [memberKey, expenses, allAdvances, queuedDocs],
  );
  const rowsAll = useMemo(() => settleReps(settlementInput), [settlementInput]);
  // **تراكمي لحد آخر اليوم**: الكاش اللي في إيد المندوب يوم ١٦ = اللي اتسلّمه يوم ١٥ + اللي حصّله
  // يوم ١٦. قبل كده كان بيعرض حركة اليوم لوحده، فالسطر بيقول ٥٠٠ والفلوس في إيده ١٥٠٠.
  const rowsDay = useMemo(
    () => settleReps({ ...settlementInput, day: closeDate, upToDay: true }),
    [settlementInput, closeDate],
  );
  /** صف التسوية، أو null لو نسخة الجهاز ناقصة: الشاشة تقول «—» مش رقم مخترع. */
  const cashOf = (id: string, day?: string) => {
    if (!figuresReady) return null;
    const row = settlementOf(day ? rowsDay : rowsAll, id);
    if (!row) return null;
    return {
      custodyIn: row.custodyIn,
      custodyBack: row.custodyBack,
      cashSales: row.cashSales,
      collected: row.collected,
      spent: row.spent,
      supplierPaid: row.supplierPaid,
      /**
       * **مرتجع الكاش بيتخصم من الإجمالي، فلازم يبان في التفاصيل** (٢٧ ديسمبر ٢٠٢٦، الوالد:
       * الإجمالي ٢٦٧٠ والمكوّنات ٢٧٧٠). `difference` في `rep-settlement.ts` بيطرح `returned`
       * (كاش رجع مع مرتجع بيع)، لكن الكارت ما كانش بيعرضه — فالمستخدم يجمع الأرقام اللي قدامه
       * ويطلع له ١٠٠ زيادة على الرقم اللي فوق.
       */
      returned: row.returned,
      handed: row.custodyOpen,
      inHand: row.difference,
    };
  };
  const list = [...allAdvances].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const q = search.trim().toLowerCase();
  const shown = list.filter((a) => !q || `${nameOf(a.member_id)} ${a.note ?? ""}`.toLowerCase().includes(q));
  const doc = () =>
    reportHtml(
      shopName(settings),
      t("العهدة والسلف"),
      [...balances.entries()]
        .map(([id, bal]) => [nameOf(id), moneyWithCurrency(bal, settings)] as [string, string])
        .concat(shown.map((a) => [`${nameOf(a.member_id)} — ${a.kind === "give" ? t("تسليم عهدة") : t("تسوية")} — ${formatDateTime(a.created_at)}${a.note ? ` — ${a.note}` : ""}`, `${a.kind === "give" ? "+" : "−"}${moneyWithCurrency(a.amount, settings)}`] as [string, string])),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const pdf = async () => {
    try {
      const { result } = await sharePdf(doc(), `${t("العهدة والسلف")}-${localDay(new Date().toISOString())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  /** بنود كشف التسوية، من نفس الصف اللي الشاشة بتعرضه — مفيش رقم بيتحسب مرتين. */
  const settlementSheet = (id: string) => {
    const row = settlementOf(rowsAll, id);
    if (!row) return [];
    return settlementRows(
      row,
      {
        custody: t("العهدة المستلمة"),
        collected: t("اللي حصّله"),
        spent: t("اللي صرفه"),
        supplier: t("مدفوعات موردين"),
        returned: t("اللي رجّعه"),
        difference: t("الفرق"),
        on: t("عليه"),
        for: t("ليه"),
        even: t("مطابق"),
      },
      (n) => moneyWithCurrency(n, settings),
    );
  };
  const settlementDoc = (id: string) =>
    reportHtml(
      shopName(settings),
      t("كشف تسوية — {name}", { name: nameOf(id) }),
      settlementSheet(id),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  /** ورقة «بدون مندوب»: نفس أرقام الصف اللي على الشاشة — الورق ما ينقصش رقم. */
  const noRepSheet = () => {
    const row = settlementOf(rowsAll, NO_REP_ID);
    if (!row) return [];
    return settlementRows(
      row,
      {
        custody: t("العهدة المستلمة"),
        collected: t("اللي حصّله"),
        spent: t("اللي صرفه"),
        supplier: t("مدفوعات موردين"),
        returned: t("اللي رجّعه"),
        difference: t("الفرق"),
        on: t("عليه"),
        for: t("ليه"),
        even: t("مطابق"),
      },
      (n) => moneyWithCurrency(n, settings),
    );
  };
  const noRepDoc = () =>
    reportHtml(
      shopName(settings),
      t("كشف تسوية — {name}", { name: t("بدون مندوب") }),
      noRepSheet(),
      currencyOf(settings),
      logoSrc(settings.logo_path),
      [settings.phone, settings.address].filter(Boolean).join(" — "),
    );
  const noRepPdf = async () => {
    try {
      const { result } = await sharePdf(noRepDoc(), `${t("تسوية")}-${t("بدون مندوب")}-${localDay(new Date().toISOString())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };
  const settlementPdf = async (id: string) => {
    try {
      const { result } = await sharePdf(settlementDoc(id), `${t("تسوية")}-${nameOf(id)}-${localDay(new Date().toISOString())}.pdf`);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    }
  };

  const save = async () => {
    const v = amount;
    if (!member || v <= 0) {
      toast.error(t("اختار المندوب واكتب مبلغ صحيح"));
      return;
    }
    setSaving(true);
    try {
      const outcome = await writeOrQueue({ op: "advance", args: { member_id: member, kind, amount: v, note: note.trim() || null } });
      await qc.invalidateQueries({ queryKey: ["advances"] });
      if (outcome === "queued") {
        setOpen(false);
        setAmount(0);
        setNote("");
        toast.success(t("اتحفظ على الجهاز وبيتبعت لوحده"));
        return;
      }
      setOpen(false);
      setAmount(0);
      setNote("");
      toast.success(t("تم الحفظ"));
    } catch (e) {
      toast.error(isNetworkFailure(e) ? t(NEEDS_CONNECTION) : t("تعذر الحفظ — جرّب تاني"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        back
        title={t("العهدة والسلف")}
        actions={isAdmin ? <Button onClick={() => { setMember(defaultCustodyMember(me, members)); setOpen(true); }}><Plus /> {t("حركة جديدة")}</Button> : undefined}
      />
      {/* ٢٧٧ (٢٣ ديسمبر ٢٠٢٦): زر «حركة جديدة» بيختفي لحساب مش مدير من غير أي كلمة، فالشاشة تبان
          أقسام فاضية بلا أي إجراء. السطر ده بيقول مين اللي بيسلّم العهدة. */}
      {!isAdmin && (
        <p className="mt-2 rounded-xl border border-border bg-card p-3 text-xs font-semibold text-muted-foreground">
          {t("تسليم العهدة والتسويات بتتعمل من صاحب الحساب أو المدير — عندك هنا الأرصدة والحركات بس.")}
        </p>
      )}
      <BranchLine
        view={branchView}
        scope="company"
        companyNote="العهد والفلوس اللي في إيد المناديب لكل الشركة. كل مندوب ليه رقمه، ومش رقم فرع واحد."
      />
      <div className="mt-3 flex gap-2">
        <div className="flex-1"><SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو الملاحظة...")} /></div>
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("طباعة")} onClick={() => void printDoc(doc())} disabled={list.length === 0}><Printer className="size-5" /></Button>
        <ExportXlsx
          filename={`${t("العهدة والسلف")}-${localDay(new Date().toISOString())}`}
          sheetName={t("العهدة")}
          // الملف كان بيطلّع حركات العهدة بس، وأرقام الكاش اللي فوق (مبيعات نقدية، تحصيل، مصروف،
          // تسليمات، المتبقي في الإيد) مكانتش بتتصدّر خالص. دلوقتي الجدولين في نفس الورقة، والرقم
          // اللي لسه مش متاح بيتساب فاضي زي الشاشة، مش صفر مخترع.
          rows={() => {
            const money2 = (n: number | null | undefined) =>
              n === null || n === undefined || !Number.isFinite(Number(n)) ? "" : Math.round(Number(n) * 100) / 100;
            return [
              [t("الشخص"), t("مبيعات نقدية"), t("تحصيل"), t("مصروف"), t("تسليمات"), t("المتبقي في الإيد")],
              ...whoList.map((m) => {
                const c = cashOf(m.user_id);
                return [nameOf(m.user_id), money2(c?.cashSales), money2(c?.collected), money2(c?.spent), money2(c?.handed), money2(c?.inHand)];
              }),
              [],
              [t("الشخص"), t("النوع"), t("التاريخ"), t("المبلغ"), t("ملاحظة")],
              ...shown.map((a) => [nameOf(a.member_id), a.kind === "give" ? t("تسليم عهدة") : t("تسوية"), formatDateTime(a.created_at), Number(a.amount), a.note ?? ""]),
            ];
          }}
        />
        <Button size="icon" variant="outline" className="rounded-xl" aria-label={t("مشاركة PDF")} onClick={() => void pdf()} disabled={list.length === 0}><FileDown className="size-5" /></Button>
      </div>
      <div className="mt-3 space-y-2">
        {whoList.map((m) => {
          const c = cashOf(m.user_id);
          return (
            <div key={m.user_id} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-1.5 font-bold"><Wallet className="size-4 text-primary" /> {nameOf(m.user_id)}</p>
                <p className={`text-lg font-bold ${c ? balanceTone(c.inHand, "rep") : "text-muted-foreground"}`}>{c ? moneyWithCurrency(c.inHand, settings) : "—"}</p>
              </div>
              {/* **كل بند في سطر بإشارته** (٢٣ ديسمبر ٢٠٢٦): المعادلة في سطر واحد كانت بتخلي
                  الإشارات بين أرقام عربية تقع في ناحية غامضة (RTL) والقارئ مش عارف بيجمع ولا بيطرح. */}
              {c ? (
                <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  <p>{t("مبيعات نقدية")}: <span className="tabular-nums">{moneyWithCurrency(c.cashSales, settings)}</span></p>
                  <p>+ {t("تحصيلات")}: <span className="tabular-nums">{moneyWithCurrency(c.collected, settings)}</span></p>
                  <p>− {t("مصاريف")}: <span className="tabular-nums">{moneyWithCurrency(c.spent, settings)}</span></p>
                  {/* **فلوس اشتغل بها مش مصروف** (٣٤٢): شراء نقدي ٥٠ كان بيتقرا «مصاريف» هنا و«٠» في
                      تقرير المصروفات. السطر ده بيفصل الاتنين، والرصيد زي ما هو. */}
                  {Math.abs(c.supplierPaid) > 0.004 && (
                    <p>− {t("مدفوعات موردين")}: <span className="tabular-nums">{moneyWithCurrency(c.supplierPaid, settings)}</span></p>
                  )}
                  {/* **مرتجع كاش للعميل: فلوس خرجت من إيده** — بيخصم من الرصيد، فبيتعرض بسطر. */}
                  {Math.abs(c.returned) > 0.004 && (
                    <p>− {t("مرتجع كاش")}: <span className="tabular-nums">{moneyWithCurrency(c.returned, settings)}</span></p>
                  )}
                  <p>+ {t("تسليم عهدة")}: <span className="tabular-nums">{moneyWithCurrency(c.handed, settings)}</span></p>
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  {/* **مفيش «نزّل» في وضع الجهاز** (٢٣ ديسمبر ٢٠٢٦): الجهاز هو المصدر، والنص ده
                      بيوعد بتنزيل مالوش وجود. القيمة بتفضل «—» بلا وعد كاذب. */}
                  {!isLocalOnly() ? t("كاش العهدة محتاج نسخة الجهاز كاملة — نزّل البيانات وأنت متصل") : t("مش محسوب")}
                </p>
              )}
            </div>
          );
        })}
        {whoList.length === 0 && (advancesMissing ? <NotLoadedState what={t("العهدة")} queryKey={["advances"]} /> : <EmptyState>{t("مفيش عهدة مسجلة لسه")}</EmptyState>)}
      </div>

      <div className="mt-4 rounded-xl border border-border bg-card p-3.5 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">{t("قفل اليوم")}</h2>
          <DateField value={closeDate} onChange={setCloseDate} className="h-8 px-2 text-xs" overlayClassName="text-xs" />
        </div>
        <div className="mt-2 space-y-1.5">
          {whoList.map((m) => {
            const c = cashOf(m.user_id, closeDate);
            return (
              <div key={m.user_id} className="flex items-center justify-between rounded-lg bg-secondary px-2.5 py-2">
                <div>
                  <p className="text-xs font-bold">{nameOf(m.user_id)}</p>
                  <p className="text-xs text-muted-foreground">
                    {c
                      ? t("نقدية {a} · تحصيل {b} · مصاريف {c} · موردين {e} · تسليم {d}", { a: moneyWithCurrency(c.cashSales, settings), b: moneyWithCurrency(c.collected, settings), c: moneyWithCurrency(c.spent, settings), d: moneyWithCurrency(c.handed, settings), e: moneyWithCurrency(c.supplierPaid, settings) })
                      : t("مش محسوب")}
                  </p>
                </div>
                <p className={`text-sm font-bold ${c ? balanceTone(c.inHand, "rep") : "text-muted-foreground"}`}>{c ? moneyWithCurrency(c.inHand, settings) : "—"}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t("إجمالي الكاش في اليد لحد {d}: {v}", { d: formatDayKey(closeDate), v: figuresReady ? moneyWithCurrency(whoList.reduce((sum, m) => sum + (cashOf(m.user_id, closeDate)?.inHand ?? 0), 0), settings) : "—" })}
        </p>
      </div>

      <h2 className="mt-5 mb-2 text-sm font-bold">{t("كشف تسوية المندوب")}</h2>
      {/* الحركة اللي مالهاش مندوب (فواتير وسندات مستوردة أو قديمة) كانت بتختفي من التسوية وتفضل في
          نقدي الشركة من غير تفسير. بقت صف ظاهر باسم واضح بدل ما تفضل في الأرض. */}
      {(() => {
        const orphan = rowsAll.find((r) => r.memberId === NO_REP_ID);
        if (!orphan || !figuresReady) return null;
        return (
          <div className="mb-2 rounded-xl border border-dashed border-warning/60 bg-warning/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-warning-deep">{t("بدون مندوب — حركة مش محسوبة على حد")}</p>
              <span className="flex gap-1">
                <Button size="icon" variant="ghost" aria-label={t("طباعة كشف التسوية")} disabled={!figuresReady} onClick={() => void printDoc(noRepDoc())}><Printer className="size-4" /></Button>
                <Button size="icon" variant="ghost" aria-label={t("مشاركة كشف التسوية PDF")} disabled={!figuresReady} onClick={() => void noRepPdf()}><FileDown className="size-4" /></Button>
              </span>
            </div>
            <dl className="mt-1 space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <dt>{t("مبيعات نقدية")}</dt>
                <dd>{moneyWithCurrency(orphan.cashSales + orphan.collected, settings)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt>{t("مصروفات")}</dt>
                <dd>{moneyWithCurrency(orphan.spent, settings)}</dd>
              </div>
              <div className="flex items-center justify-between font-semibold">
                <dt>{t("الفرق")}</dt>
                <dd>{moneyWithCurrency(orphan.difference, settings)}</dd>
              </div>
            </dl>
          </div>
        );
      })()}
      <div className="space-y-2">
        {whoList.map((m) => {
          const row = settlementOf(rowsAll, m.user_id);
          const fig = row ? settlementFigure(row.difference) : null;
          return (
            <div key={`settle-${m.user_id}`} className="rounded-xl border border-border bg-card p-3.5 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">{nameOf(m.user_id)}</p>
                <span className="flex gap-1">
                  <Button size="icon" variant="ghost" aria-label={t("طباعة كشف التسوية")} disabled={!figuresReady} onClick={() => void printDoc(settlementDoc(m.user_id))}><Printer className="size-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label={t("مشاركة كشف التسوية PDF")} disabled={!figuresReady} onClick={() => void settlementPdf(m.user_id)}><FileDown className="size-4" /></Button>
                </span>
              </div>
              {!figuresReady || !row || !fig ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {!isLocalOnly() ? t("كشف التسوية محتاج نسخة الجهاز كاملة — نزّل البيانات وأنت متصل") : t("مش محسوب")}
                </p>
              ) : (
                <dl className="mt-2 space-y-1 text-xs">
                  {settlementSheet(m.user_id).slice(0, 4).map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-semibold">{value}</dd>
                    </div>
                  ))}
                  <div className="flex items-center justify-between border-t border-border pt-1">
                    <dt className="font-bold">{t("الفرق")}</dt>
                    <dd className={`font-bold ${balanceTone(row.difference, "rep")}`}>
                      {fig.side === "even" ? t("مطابق") : `${fig.side === "on" ? t("عليه") : t("ليه")} ${moneyWithCurrency(fig.amount, settings)}`}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          );
        })}
      </div>

      <h2 className="mt-5 mb-2 text-sm font-bold">{t("أرصدة العهدة")}</h2>
      <div className="space-y-2">
        {[...balances.entries()].map(([id, bal]) => (
          <div key={id} className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-card">
            <p className="font-bold">{nameOf(id)}</p>
            <p className={`text-lg font-bold ${custodyTone(bal)}`}>
              {custodySideWord(bal) ? `${custodySideWord(bal)} ` : ""}
              <Money value={Math.abs(bal)} settings={settings} />
            </p>
          </div>
        ))}
        {balances.size === 0 && (advancesMissing ? <NotLoadedState what={t("العهدة")} queryKey={["advances"]} /> : <EmptyState>{t("مفيش عهدة مسجلة لسه")}</EmptyState>)}
      </div>
      <h2 className="mt-5 mb-2 text-sm font-bold">{t("الحركات")}</h2>
      <div className="space-y-2">
        {shown.map((a) => (
          <div key={a.id} className="rounded-xl border border-border bg-card p-3 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">
                {nameOf(a.member_id)} — {a.kind === "give" ? t("تسليم عهدة") : t("تسوية")}
                {"queued" in a && a.queued ? <span className="ms-1.5 rounded bg-warning-fill/20 px-1.5 py-0.5 text-xs font-bold text-warning-foreground">{t("مش مترفع")}</span> : null}
              </p>
              <span className={`font-bold ${a.kind === "give" ? "text-success" : "text-destructive-deep"}`}>{a.kind === "give" ? "+" : "−"}<Money value={a.amount} settings={settings} /></span>
            </div>
            <p className="text-xs text-muted-foreground">{formatDateTime(a.created_at)}{a.note ? ` — ${a.note}` : ""}</p>
          </div>
        ))}
        {shown.length === 0 && (
          <EmptyState>
            {search.trim() ? t("مفيش حركات بالبحث ده") : t("مفيش حركات عهدة لسه — أول تسليم هيبان هنا.")}
          </EmptyState>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{t("حركة عهدة")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <div className="flex gap-1.5">
              <Button size="chip" variant={kind === "give" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("give")}>{t("تسليم عهدة")}</Button>
              <Button size="chip" variant={kind === "settle" ? "chipActive" : "chip"} className="flex-1" onClick={() => setKind("settle")}>{t("تسوية")}</Button>
            </div>
            {/* السطر الفاضي مقصود: من غير مندوب، الـselect كان بيعرض أول اسم كأنه مختار
                والـstate فاضية — فالحفظ يقول «اختر المندوب» على اسم ظاهر على الشاشة. */}
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">{t("اختار المندوب")}</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>)}
            </select>
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("المبلغ")}
              <NumberField
                placeholder={t("مثلاً قيمة العهدة")}
                value={amount}
                onValue={(v) => {
                  setAmountTouched(true);
                  setAmount(v);
                }}
              />
            </label>
            <Input placeholder={t("ملاحظة (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {/* **الحفظ ثابت تحت النافذة** (٢٩ ديسمبر ٢٠٢٦): على شاشة ٣٢٠×٥٦٨ أو مع الكيبورد مفتوح
              كان ممكن يتقطع. النافذة بتتمرّر (`DialogContent` عندها `max-h-[85dvh] overflow-y-auto`)،
              والفوتر بيلزق تحت فبيبقى الوصول ليه مضمون مهما طال المحتوى. */}
          <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 gap-2 border-t bg-background px-6 py-3 sm:justify-start">
            {(!member || (amountTouched && !(Number(amount) > 0))) && (
              <p className="w-full text-center text-xs font-semibold text-muted-foreground">
                {!member ? t("اختار المندوب الأول") : t("اكتب المبلغ الأول")}
              </p>
            )}
            <Button onClick={save} disabled={saving || !member || !(Number(amount) > 0)}>{saving ? "..." : t("حفظ")}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
