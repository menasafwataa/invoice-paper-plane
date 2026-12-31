import { ExportButton } from "@/components/app/ExportXlsx";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { Money } from "@/components/app/Money";
import { useNotLoaded } from "@/lib/offline-status";
import { storedUserId } from "@/lib/auth-session";
import { nextReceiptNumber } from "@/lib/doc-numbers";
import { interstitialAtBreak } from "@/lib/ads";
import { markMoneyCopyStale, refreshAfterMoneyChange, rememberPayment } from "@/lib/invoice-cache";
import { createFileRoute, Link, type ErrorComponentProps } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { RouteError } from "@/components/app/RouteError";
import { toast } from "sonner";
import { FileDown, FileSpreadsheet, HandCoins, MessageCircle, Pencil, Printer, Share2, Trash2 } from "lucide-react";
import { chequesQuery, invoicesQuery, NotAllowedError, partiesQuery, partyInvoicesQuery, partyPaymentsQuery, paymentsQuery, settingsQuery, updatePayment } from "@/lib/data";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { DateField } from "@/components/app/DateField";
import type { Invoice, Payment, PaymentDirection, PartyType } from "@/lib/types";
import { readAll } from "@/lib/read-all";
import { directionOf, normalDirection, statementDisplayOrder, statementPaymentsInRange, statementInRange, statementRows, voucherEffect, balanceTone } from "@/lib/accounting";
import { formatDate, formatDateTime, formatMoney, parseNumber, moneyWithCurrency, currencyOf } from "@/lib/format";
import { NumberField } from "@/components/app/NumberField";
import { paperPaymentsFor, statementRowsForPrint } from "@/lib/paper-account";
import { statementInvoicesFor, statementPaymentsFor } from "@/lib/statement-docs";
import { DownloadNowButton } from "@/components/app/DownloadNowButton";
import { statementPdfFile } from "@/lib/statement-pdf";
import { balanceSide, buildPdfFile, sideAmount, openWhatsapp, shareOrDownloadFile, sharePdf, sharePdfPages, statementHtml, statementPagesHtml, voucherHtml } from "@/lib/share";
import { shareFileToPhone } from "@/lib/share-file";
import { voucherNumberFor } from "@/lib/voucher-numbers";
import { activeCompanyId } from "@/lib/scope";
import { printDoc, printDocPages } from "@/lib/print-doc";
import { getPaper } from "@/lib/print-settings";
import { downloadXlsx } from "@/lib/xlsx";
import { partyKindOf, type PartyKind } from "@/lib/types";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { useBranchView } from "@/lib/branch-view";
import { BranchLine } from "@/components/app/BranchScope";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import {applyQueuedInvoiceWrites,
  applyQueuedPaymentWrites,
  mergePayments,
  pendingAsInvoices,
  pendingAsPayments,
  usePendingQueue,
  usePendingWrites,
  usePartiesWithPending,
  usePendingPayments,
  usePartyBalanceMapDeviceFirst,
} from "@/lib/pending";
import { t } from "@/lib/i18n";
import { settleSave, saveFailureReason } from "@/lib/save-deadline";
import { cairoDay } from "@/lib/cairo-time";
import { voucherCreatedAt } from "@/lib/voucher-date";
import { writeOrQueueAll, writeOrQueue } from "@/lib/write-queue";
import { PAY_METHODS } from "@/lib/pay-methods";
import { settleWithin } from "@/lib/prefetch";
import { useDenied } from "@/components/app/NotAllowed";
import { balanceKey } from "@/lib/party-balances";

/** How the money arrived. Stored as the Arabic word so the paper and the app say the same thing. */
/** A cheque and a transfer carry a number; cash and a wallet do not. */
const needsReference = (method: string) => method === "شيك" || method === "تحويل بنكي";

/**
 * The two ways a voucher can move money, in the words he already uses on his old program: on a
 * customer a تحصيل lowers what he owes and an إضافة مبلغ raises it; on a supplier it is the
 * mirror, money out to him or money back from him.
 */
function voucherChoices(partyType: PartyType): Array<{ dir: PaymentDirection; label: string }> {
  // **كلام واحد في المودال** (٢٣ ديسمبر ٢٠٢٦): العنوان كان «سند صرف للعميل» وجوّه «تحصيل من العميل»،
  // فالمستخدم بيقرا حاجتين متضادتين في نفس الشاشة. الاتجاه المحاسبي ما اتغيّرش — الكلام بس بقى
  // بيقول اللي حصل: «دفعت للعميل» / «قبضت من العميل». «تحصيل» مكانه سند القبض.
  return partyType === "customer"
    ? [
        { dir: "in", label: "تحصيل من العميل" },
        { dir: "out", label: "صرف للعميل" },
      ]
    : [
        { dir: "in", label: "تحصيل من المورد" },
        { dir: "out", label: "صرف للمورد" },
      ];
}

/** اللي بيحصل في الرصيد بعد السند، بكلمة واحدة تحت العنوان — بدل ما المستخدم يستنتجه. */
function voucherEffectText(partyType: PartyType, dir: PaymentDirection): string {
  if (partyType === "customer") {
    return dir === "out" ? "المبلغ ده هيتضاف على اللي عليه." : "المبلغ ده هينقص من اللي عليه.";
  }
  return dir === "out" ? "المبلغ ده هينقص من اللي له." : "المبلغ ده هيتضاف على اللي له.";
}

/**
 * The same two directions as buttons on the statement itself, named by the money's direction and
 * nothing else: «سند قبض» when money comes in, «سند صرف» when it goes out — on a customer and on a
 * supplier alike. Both are visible without opening anything.
 */
function voucherButtons(partyType: PartyType): Array<{ dir: PaymentDirection; label: string }> {
  return partyType === "customer"
    ? [
        { dir: "in", label: "سند قبض" },
        { dir: "out", label: "سند صرف" },
      ]
    : [
        { dir: "out", label: "سند صرف" },
        { dir: "in", label: "سند قبض" },
      ];
}

export const Route = createFileRoute("/_authenticated/statement/$kind/$id")({
  head: () => ({
    meta: [
      { title: "كشف حساب — المندوب" },
      { name: "description", content: "كشف حساب العميل أو المورد مع الرصيد وسندات القبض والصرف." },
      { property: "og:title", content: "كشف حساب — المندوب" },
      { property: "og:description", content: "كشف حساب العميل أو المورد." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // ?pay=1 opens the receipt dialog straight away (the «تحصيل» button on التحصيلات uses it).
  /**
   * **الفاتورة اللي جيت منها** (٢٦ ديسمبر ٢٠٢٦): صفحة الفاتورة كانت بتفتح «دفع» على كشف الحساب
   * **من غير ما تقول أنهي فاتورة**، فالسند بيتعمل من غير `invoice_id` — وصفحة الفاتورة تفضل
   * بتقول «الباقي ٦٠٠» والكشف والرئيسية يقولوا ٤٠٠. نفس الرقم لازم يطلع من نفس الربط.
   */
  validateSearch: (search: Record<string, unknown>): { pay?: boolean; invoice?: string } => ({
    ...(search["pay"] === true || search["pay"] === "true" || search["pay"] === 1 ? { pay: true } : {}),
    ...(typeof search["invoice"] === "string" && search["invoice"] ? { invoice: search["invoice"] } : {}),
  }),
  loader: ({ context: { queryClient: qc }, params }) => {
    return settleWithin([qc.ensureQueryData(partiesQuery(partyKindOf(params["kind"]))), qc.ensureQueryData(settingsQuery())]);
  },
  component: Statement,
  // Whatever a screen does with a half-written row, the man never reads an English exception on
  // the statement: the money is safe, and the page says so and offers the retry.
  errorComponent: StatementError,
});

function StatementError({ error, reset }: ErrorComponentProps) {
  return (
    <div>
      <p className="mx-4 mt-4 rounded-xl border border-warning/50 bg-warning/10 p-3 text-center text-sm font-bold text-warning-deep">
        {t("السند والفاتورة محفوظين على الجهاز — الكشف محتاج يفتح تاني.")}
      </p>
      <RouteError error={error} reset={reset} withNav={false} />
    </div>
  );
}

/**
 * البوابة: الصلاحية دي مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * كشف الحساب: صلاحية «أرصدة العملاء».
 */
function Statement() {
  const denied = useDenied("party_balances", "كشف الحساب");
  if (denied) return denied;
  return <StatementBody />;
}

function StatementBody() {
  const params = Route.useParams();
  const kind: PartyKind = partyKindOf(params["kind"]);
  const isSupplier = kind === "suppliers";
  const partyType = isSupplier ? "supplier" : "customer";
  // الأطراف اللي لسه على الجهاز مع اللي على السيرفر: عميل اتكتب من غير شبكة لازم كشفه يفتح
  // ويوريه رصيده الافتتاحي وحركاته، مش «لم يتم العثور على الحساب».
  const parties = usePartiesWithPending(kind);
  // Called before the «الحساب مش موجود» return below, so the hooks run on every render of this screen.
  const branchView = useBranchView();
  // كشف الحساب بيقرا حركات الطرف نفسه من السيرفر: عدد محدود من الصفوف بدل تحميل كل فواتير الشركة
  // (اللي بيعدّي الـ٤ ثواني على شبكة بطيئة ويرجع بنسخة قديمة محفوظة على الجهاز).
  /**
   * **الكشف ما بيستناش السيرفر** (٢١ ديسمبر ٢٠٢٦): الاتنين دول كانوا `useSuspenseQuery`، ففتح كشف
   * عميل كان بيقف على قراءة صفوفه من السيرفر قبل ما يرسم أي حاجة. الجهاز عنده المستندات (القايمة
   * الكبيرة + الطابور)، والدالتين تحت بيقبلوا `undefined` ويبنوا من اللي موجود.
   */
  const ownInvoices = useQuery(partyInvoicesQuery(params.id));
  const ownPayments = useQuery(partyPaymentsQuery(params.id));
  const qc = useQueryClient();
  /**
   * نفس مستندات القايمة، مش صفوف السيرفر لوحدها.
   *
   * القايمة بتحسب رصيد الطرف من مستندات الجهاز (القايمة الكبيرة + الطابور)، والكشف كان بيقرا
   * `partyInvoicesQuery` — صفوف السيرفر بس. فأي مستند موجود على الجهاز ولسه ما اترفعش كان بيتحسب في
   * القايمة وما بيتحسبش في الكشف: عميل واحد طلع «رصيد للعميل (له): 105» في القايمة و«0» في كشفه
   * (مينا، 16 ديسمبر 2026). الاتنين بقوا على نفس المستندات دلوقتي.
   */
  const { data: companyInvoices = null } = useQuery({ ...invoicesQuery(), enabled: false });
  /**
   * **الرصيد النهائي من كل حركات العميل، مش من اللي محمّل** (٢٥ ديسمبر ٢٠٢٦، vc283).
   *
   * مينا شاف كشف عميل: فوق «المستحق 150»، ونفس العميل في شاشة الفاتورة «الرصيد بعد الفاتورة 3,370»،
   * والشريط نفسه بيقول «الكشف فيه 313 حركة ومعروض منها 50». السبب: الكشف كان بيبني صفوفه من
   * `partyInvoicesQuery` (صفوف السيرفر للطرف) والقايمة الكبيرة **لو كانت متحمّلة** — ولو مش متحمّلة
   * كان يفضل على صفوف السيرفر الناقصة، فآخر رصيد في الكشف يطلع رقم تالت غير القايمة والفاتورة.
   * دلوقتي: مستندات الطرف بتتقرا من **الجهاز** (كل الفواتير والسندات، والطابور داخل)، فمصدر واحد
   * للرقم في الكشف والقايمة والفاتورة.
   */
  /**
   * **الكشف بيقرا بنفس مفاتيح القايمة** (٢٨ ديسمبر ٢٠٢٦): القايمة بتوحّد معرّفات الطرف
   * (`canonicalPartyMap`)، والكشف كان بيفلتر بـ`party_id === params.id` بالحرف — فأي مستند بمعرّف
   * بديل بيبان في القايمة ويغيب عن الكشف (أو العكس)، ورقمين لنفس العميل. الفلتر بقى بيمر على نفس
   * التوحيد، فالرقم واحد من المصدر.
   */
  const canonicalMatch = async (): Promise<(id: string | null | undefined) => boolean> => {
    const { canonicalPartyMap } = await import("@/lib/balance-keys");
    const parties = (await readAll("parties").catch(() => [])) as Array<{ id?: string }>;
    const canonical = canonicalPartyMap(parties as never);
    return (id) => {
      const key = id ? (canonical.get(id) ?? id) : null;
      return key === params.id;
    };
  };
  const { data: devicePartyInvoices = null } = useQuery({
    queryKey: ["statement_device_invoices", params.id],
    queryFn: async () => {
      const match = await canonicalMatch();
      return ((await readAll("invoices")) as Invoice[]).filter((r) => r && match(r.party_id));
    },
    staleTime: 30_000,
    enabled: !companyInvoices,
  });
  const { data: devicePartyPayments = null } = useQuery({
    queryKey: ["statement_device_payments", params.id],
    queryFn: async () => {
      const match = await canonicalMatch();
      return ((await readAll("payments")) as Payment[]).filter((r) => r && match(r.party_id));
    },
    staleTime: 30_000,
  });
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const pendingPayments = usePendingPayments();
  /**
   * **الحذف بيتطبّق على الكشف كمان** (٢٥ ديسمبر ٢٠٢٦، vc283): سند اتحذف واختفى من قايمة السندات،
   * وفضل في الكشف والرصيد ما اتحركش. القايمة بتحذف الصف من الكاش، والكشف بيبني صفوفه من
   * `partyPaymentsQuery` (صفوف السيرفر) + نسخة الجهاز — والاتنين لسه فيهم السند. القاعدة: الطابور
   * هو الحقيقة، والحذف اللي فيه بيتطبّق على كل قراءة.
   */
  const deletedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of writes) {
      if (w.op === "payment_delete" || w.op === "invoice_delete") {
        const id = String((w.args as { id?: unknown }).id ?? "");
        if (id) ids.add(id);
      }
    }
    return ids;
  }, [writes]);
  // Queued creates, edits and deletes count here at once: the statement moves with the phone.
  const invoices = useMemo(
    () =>
      applyQueuedInvoiceWrites(
        statementInvoicesFor(ownInvoices.data, companyInvoices ?? devicePartyInvoices, params.id),
        queue,
        writes,
      )
        .filter((i) => i.party_id === params.id)
        // الفاتورة المحذوفة كمان: نفس القاعدة.
        .filter((i) => !deletedIds.has(String(i.id))),
    [ownInvoices.data, companyInvoices, devicePartyInvoices, queue, writes, params.id],
  );
  const { data: cheques } = useSuspenseQuery(chequesQuery());
  // نفس الحكاية: الاتنين بيتندوا كل رندر. `||` بينادي التاني بس لو الأول false، فعدد الهوكس
  // بيتغيّر مع أول ما «الفواتير» تبقى ناقصة، وكشف الحساب يقع.
  /**
   * **قايمة الأطراف نفسها مش على الجهاز** (١٩ ديسمبر ٢٠٢٦): الشاشة كانت بتقول «لم يتم العثور على
   * الحساب» لعميل موجود — يعني بترفض تعرض بدل ما تقول الناقص. مينا بيرجع للكشف ده يتأكد اتحاسب على
   * إيه، ورفض العرض أسوأ من رقم ناقص. الفرق: القايمة **مش متحمّلة** ≠ الطرف **مش موجود**.
   */
  const partyListMissing = useNotLoaded(kind);
  const invoicesNotLoaded = useNotLoaded("invoices");
  const paymentsNotLoaded = useNotLoaded("payments");
  const invoicesMissing = invoicesNotLoaded || paymentsNotLoaded;
  const { data: settings } = useSuspenseQuery(settingsQuery());
  /**
   * سندات الحساب: اللي على الجهاز منه هو، وإلا القايمة الكبيرة اللي التنزيل بيملاها، وإلا `null`.
   *
   * قراءة الطرف لوحده بترجع فاضية أوفلاين لأي طرف متفتحش كشفه قبل كده، والقايمة الفاضية كانت
   * بتتقري «مفيش سندات» فيطلع كشف الحساب برقم من الفواتير لوحدها. الورق طبع 18,934.76 بدل
   * 1,000.02 لنفس السبب بالظبط (مني، 14 ديسمبر 2026).
   */
  const statementPays = paperPaymentsFor(
    ownPayments.data,
    qc.getQueryData<Payment[]>(paymentsQuery().queryKey) ?? devicePartyPayments ?? null,
    !paymentsNotLoaded,
  );
  const paymentsUnknown = statementPays === null;
  // ونفس القاعدة للسندات: اللي على الجهاز بيتضاف لصفوف الطرف بدل ما يتساب بره الكشف.
  const statementPaysAll = statementPaymentsFor(
    statementPays,
    qc.getQueryData<Payment[]>(paymentsQuery().queryKey) ?? devicePartyPayments ?? null,
    params.id,
  );
  // **السند اللي لسه في الطابور جزء من الكشف**: مرتجع كاش أوفلاين بيسجّل سند، والكشف كان بيقرا
  // السيرفر بس — فالعميل يبان عليه ١٠٠٠ في القايمة و٨٠٠ في كشفه، وتذكير الواتساب يبعت الرقم الغلط.
  const payments = useMemo(
    () =>
      [...applyQueuedPaymentWrites(statementPaysAll ?? [], writes), ...pendingPayments]
        .filter((p) => p.party_id === params.id)
        .filter((p) => !deletedIds.has(String(p.id)))
        .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i),
    [statementPaysAll, writes, pendingPayments, params.id, deletedIds],
  );
  /**
   * A voucher this phone has just sent, put on the screen the moment the server takes it.
   *
   * The queue entry that carried the receipt is cleared as it lands, and the party's own list is
   * read again after that - a read that answers from the copy from before the receipt when the
   * link is weak. Between the two the voucher used to leave the statement and the balance went
   * back to what was owed before it, which reads as a collection that never happened. The row the
   * server confirmed goes into this screen's own copy of the list, so it never leaves.
   */
  useEffect(() => {
    const onLanded = (e: Event) => {
      const row = (e as CustomEvent<Payment | undefined>).detail;
      if (!row?.id || row.party_id !== params.id) return;
      qc.setQueryData<Payment[]>(["party_payments", params.id], (rows) => mergePayments(rows, [row]));
    };
    window.addEventListener("oqueue-payment-landed", onLanded);
    return () => window.removeEventListener("oqueue-payment-landed", onLanded);
  }, [qc, params.id]);
  const { pay: openPay, invoice: fromInvoice } = Route.useSearch();
  const [payOpen, setPayOpen] = useState(Boolean(openPay));
  /** «تم الحفظ» ثانيتين على زرار السند — النافذة ما بتتقفلش (٤٤٥). */
  const [justSaved, setJustSaved] = useState(false);
  /**
   * Which way this voucher moves the money. It starts on the party's normal direction, the only one
   * this screen offered before, and the dialog lets him flip it.
   */
  const [dir, setDir] = useState<PaymentDirection>(isSupplier ? "out" : "in");
  /**
   * What to send with the voucher. A voucher in the party's normal direction sends no direction at
   * all: that is exactly what a database without the column already understands, because its
   * trigger fills the normal one, so this build keeps working on a database that has not had the
   * migration yet. Only the opposite direction needs the column, and until it is there the server
   * refuses the row instead of quietly storing a refund as an ordinary voucher.
   */
  const directionField = dir === normalDirection(partyType) ? {} : { direction: dir };
  // One collection can arrive in more than one way. Each part is a row with its own method, and all
  // the parts of one voucher share a group_id, so the voucher stays one document.
  const [parts, setParts] = useState<Array<{ id?: string; amount: number; method: string; reference: string }>>([
    { amount: 0, method: "نقدي", reference: "" },
  ]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const partIds = useRef<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  /**
   * **الفترة المقلوبة** (٣٠ ديسمبر ٢٠٢٦، عيب ٣١): التواريخ بتتخزن `YYYY-MM-DD`، فالمقارنة النصية
   * ترتيب زمني صحيح. مفيش تحقق كان بيحصل، فـ«من ٣٠/١٢» و«إلى ٠١/١٢» بيعرضوا فاضي كأنه إجابة.
   */
  const rangeInverted = !!from && !!to && from > to;
  /**
   * **العدّاد بعدّ اللي معروض** (٣٠ ديسمبر ٢٠٢٦، عيب ٣٢): كان `payments.length` — كل سندات الطرف،
   * فوقف على ٢٨ مهما اتغيّر التاريخ والصفوف بتتغيّر. نفس حدود الجدول (`statementPaymentsInRange`).
   */
  const paymentsInRange = useMemo(() => statementPaymentsInRange(payments, from, to), [payments, from, to]);

  const [editing, setEditing] = useState<Payment | null>(null);
  // The invoice this voucher is paid against, when he picks one. Nothing reads it but the screen:
  // a voucher with no invoice stays a plain receipt against the party's balance.
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  /**
   * **السند اللي بيتعمل من صفحة فاتورة بيتكتب عليه رقمها** (٢٦ ديسمبر ٢٠٢٦): الصفحة بتبعت
   * `?invoice=<id>`، والسند بياخد `invoice_id` زي ما هو متوقع في `linkedPaidToInvoice` — من غير
   * كده الفاتورة ما كانتش بتشوف سندها، و«الباقي» يفضل على رقمه القديم.
   */
  useEffect(() => {
    if (fromInvoice) setInvoiceId(fromInvoice);
  }, [fromInvoice]);
  const [editDate, setEditDate] = useState("");
  /** تاريخ السند الجديد: ظاهر من الأول، افتراضيًا النهاردة (٢٢ ديسمبر ٢٠٢٦، مينا: «السند مفيهوش تاريخ»). */
  const [voucherDay, setVoucherDay] = useState(() => cairoDay(new Date()));
  const [toDelete, setToDelete] = useState<Payment | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [waBusy, setWaBusy] = useState(false);

  /** One id shared by every part of a split voucher. */
  const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`);

  const party = parties.find((p) => p.id === params.id);
  /**
   * **الـhooks فوق الـ`return` الشرطي (١٩ ديسمبر ٢٠٢٦).**
   *
   * التلات `useMemo` اللي تحت كانوا بعد `if (!party) return …`: أول رندر قايمة العملاء لسه بتوصل
   * من الجهاز فالشاشة بترجع بدري وما بتوصلش للـhooks؛ لما صف العميل يوصل، الشاشة بتعدّي الـreturn
   * وتوصلهم ⇒ عدد الـhooks بيتغيّر بين الرندرين ⇒ React ترمي «Rendered more hooks than during the
   * previous render» وكشف الحساب يقع — يعني كشف كل عميل. الصفوف بتتحسب بـ`party` أو فاضية،
   * والحساب نفسه ما اتغيّرش: نفس الدالة ونفس المدخلات.
   */
  /**
   * **كشف الحساب ما بيتحسبش مع كل حرف** (٢٠ ديسمبر ٢٠٢٦، مينا: النافذة بتجمّد وهو بيكتب المبلغ
   * والكيبورد مفتوح). الصفوف دي كانت بتتحسب في **كل رندر** — وكل ضغطة على الكيبورد في «المبلغ»
   * بترندر الشاشة، فبتعيد حساب رصيد الطرف من حركاته كلها (عميل عنده ٢٠ ألف فاتورة = ٢٠ ألف صف
   * لكل حرف).
   *
   * دلوقتي بتتحسب مرة، وبتعيد الحساب لما البيانات أو الفترة تتغيّر بس. «الرصيد بعد» في النافذة
   * أصلًا حساب حسابي (الرصيد قبل + أثر المبلغ)، مش قراءة من التخزين.
   */
  const rows = useMemo(
    () =>
      party
        ? statementInRange(statementRows(party.id, party.opening_balance, invoices, payments, partyType, cheques), from, to)
        : [],
    [party, invoices, payments, partyType, cheques, from, to],
  );
  /**
   * المستندات اللي لسه على الجهاز: الرقم بيشملها (زي القايمة بالظبط)، والسطر بيقول كده صريح.
   *
   * العلامة على الشاشة بس — ورقة العميل تطلع بأسماء الحركات زي ما هي.
   */
  const pendingHere = useMemo(() => {
    const ids = new Set<string>();
    for (const i of pendingAsInvoices(queue)) if (i.id && i.party_id === params.id) ids.add(i.id);
    for (const p of pendingAsPayments(writes)) if (p.id && p.party_id === params.id) ids.add(p.id);
    return ids;
  }, [queue, writes, params.id]);
  /** سبب آخر محاولة لكل مستند لسه على الجهاز: الخطأ مكتوب على المستند نفسه في الطابور. */
  const pendingProblem = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of writes) {
      const id =
        w.op === "payment" ? (w.args as { id?: string }).id : w.op === "cheque_collect" ? (w.args as { paymentId?: string }).paymentId : undefined;
      if (id && w.lastError) map.set(id, String(w.lastError).slice(0, 120));
    }
    return map;
  }, [writes]);
  /**
   * **رصيد الكشف من نفس خريطة القايمة والرئيسية** (٣٠ ديسمبر ٢٠٢٦، مينا: «٢٢١٠ في القايمة و٠ في الكشف»).
   *
   * الكشف كان بيحسب رقمه بنفسه من مصفوفتين بيبنيّهم من استعلام سيرفر (`ownInvoices.data`) وبعده
   * `companyInvoices ?? devicePartyInvoices`. في الوضع المحلي الاستعلام بيرجع **فاضي** (مش
   * `undefined`)، فـ`statementInvoicesFor([])` بيرجع `[]` ⇒ الرصيد **٠** بينما القايمة تقول ٢٢١٠.
   *
   * القاعدة اللي مينا حطها: كل رقم من مصدر واحد على الجهاز. الرقم بقى من `usePartyBalanceMapDeviceFirst`
   * — نفس الـhook اللي الرئيسية والعملاء والحسابات والتحصيلات والتذكيرات بياخدوا منه.
   * سطور الحركة والطباعة بتفضل من نفس المستندات زي ما هي؛ اللي اتغيّر **مصدر الرصيد بس**.
   * ولو الخريطة لسه ما وصلتش (`null`) أو مفيش مفتاح للطرف، الرقم `null` ⇒ الشاشة تكتب «الرصيد غير
   * متاح» — مش صفر. صفر رقم، و«مش عارف» مش رقم.
   */
  const balView = usePartyBalanceMapDeviceFirst();
  /**
   * **كشف الحساب بيرسم صفحة، مش كل الحركات** (٢٠ ديسمبر ٢٠٢٦، مينا: فتح كشف المورد = شاشة بيضا
   * والبرنامج بيجمّد). مورد عنده ٢٠ ألف حركة كان معناه ٢٠ ألف صف في الـDOM في رندر واحد.
   * دلوقتي: أول ٥٠، وبعدهم «عرض المزيد» زي شاشة الفواتير.
   */
  const [shownRows, setShownRows] = useState(50);
  const screenRows = useMemo(
    () =>
      statementDisplayOrder(
        rows.map((r) => {
          const id = r.invoiceId ?? r.paymentId;
          if (!id || !pendingHere.has(id)) return r;
          const why = pendingProblem.get(id);
          return {
            ...r,
            label: `${r.label} ${t("(على الجهاز — لسه ما اترفعش)")}${why ? ` — ${t("آخر محاولة")}: ${why}` : ""}`,
          };
        }),
      ),
    [rows, pendingHere, pendingProblem],
  );
  if (!party) {
    // القايمة مش على الموبايل: ما نقولش «مش موجود» — نقول الحقيقة، والزرار ينزّلها.
    if (partyListMissing) {
      return (
        <div>
          <PageHeader back title={t("كشف حساب")} />
          <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-card">
            <p className="font-semibold text-foreground">
              {t("بيانات {list} لسه ما نزلتش على الموبايل", {
                list: isSupplier ? t("الموردين") : t("العملاء"),
              })}
            </p>
            <p className="mt-1">
              {t("الكشف ده بيقرا من نسخة الجهاز، والقايمة لسه ما نزلتش. هنزّلها أول ما الشبكة ترجع، وبعدها الكشف يفتح عادي.")}
            </p>
            <div className="mt-3 flex justify-center"><DownloadNowButton /></div>
          </div>
        </div>
      );
    }
    return (
      <div>
        <PageHeader back title={t("كشف حساب")} />
        <EmptyState>{t("مقدرناش نلاقي الحساب")}</EmptyState>
      </div>
    );
  }
  // سندات مش متقريّة ⇒ `null`، والكشف بيقول «الرصيد غير متاح» بدل رقم ناقص السندات.
  // **آخر حركة مش آخر سطر**: «شيك تحت التحصيل» سطر ملاحظة في آخر القايمة ورصيده صفر، فالكشف كان
  // بيقول «الرصيد النهائي: ٠» لأي عميل عنده شيك تحت التحصيل (فاتورة ٥٠٠٠ + شيك ١٥٠٠ → ٠).
  const lastMovement = [...rows].reverse().find((r) => !(r as { info?: boolean }).info);
  /**
   * **الختامي من كل المستندات، مش من آخر سطر معروض** (٢٩ ديسمبر ٢٠٢٦، مينا: محمود عليان فرق
   * ١٦٬٢٢٥٫١٦).
   *
   * الصفوف بتبدأ بأول ٥٠٠ فاتورة و٢٠٠ سند (`offline-cache.ts`)، فالرصيد اللي على آخر سطر هو رصيد
   * **الصفحة** مش رصيد الحساب. ٦ أطراف عند مينا فوق السقف ده. الرقم دلوقتي من `deviceBalancesFor`
   * على **كل** مستندات الطرف — نفس دالة القايمة والتقرير الجديد، فالسطحين ما يختلفوش.
   */
  const closingBalance = useMemo(() => {
    if (!party) return null;
    const key = balanceKey(isSupplier ? "supplier" : "customer", String(party.id));
    const value = balView?.map.get(key);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }, [party, balView, isSupplier]);
  const balance: number | null = closingBalance;
  void lastMovement;
  const period = from || to ? `${from ? t("من {d}", { d: formatDate(from) }) : ""} ${to ? t("إلى {d}", { d: formatDate(to) }) : ""}`.trim() : "";
  const title = t("كشف حساب — {store_name}", { store_name: settings.store_name });
  // The sheet carries the store name on its own line, so the printed title is just the document type.
  const docTitle = t("كشف حساب");
  const subtitle = period ? `${party.name} — ${period}` : party.name;
  // السندات ناقصة ⇒ مفيش صفوف ولا أرقام رصيد تتعرض: كل صف جنبه رصيد محسوب من غير السندات.
  const printableRows = statementRowsForPrint(rows, !paymentsUnknown);
  const sideOf = (n: number) => balanceSide(n, isSupplier);
  const html = () => statementHtml(docTitle, subtitle, printableRows, balance, currencyOf(settings), balance === null ? "" : sideOf(balance), settings);
  /**
   * **ورقة الكشف: نص الأول، وصورة لو النص ما اتعملش** (٢٥ ديسمبر ٢٠٢٦، المراجع: «PDF» في كشف
   * الحساب فاشل ١٠٠٪ — توست «تعذر إنشاء الملف» وصفر ملف). بناء النص بيعتمد على خط مدمج بيتجاب من
   * `/fonts/plex-arabic.ttf`؛ لو الفetch ده فشل أو jsPDF رفض الخط، الكشف مايقفش خالص — بيرجع لورقة
   * صورة زي باقي المستندات، وبيقول إنها صورة. ورقة أثقل أحسن من زرار ميت.
   */
  const statementFile = async (): Promise<File> => {
    const fileName = `${t("كشف حساب")}-${party.name}.pdf`;
    try {
      return await statementPdfFile(
        printableRows as never,
        { title: docTitle, subtitle, balance, balanceSide: balance === null ? null : sideOf(balance), currency: currencyOf(settings), storeName: settings?.store_name ?? null },
        fileName,
      );
    } catch (error) {
      console.warn("[statement-pdf]", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      toast(t("الملف اتعمل صورة — النص مش قابل للبحث على الجهاز ده"), { duration: 6000 });
      return buildPdfFile(html(), fileName);
    }
  };
  const pagesHtml = () => statementPagesHtml(docTitle, subtitle, printableRows, balance, currencyOf(settings), balance === null ? "" : sideOf(balance), settings);
  /** ورقة فيها «الرصيد غير متاح» مقصودة؛ ورقة فيها رقم ناقص السندات مش مقصودة. */
  const refusePaper = (): boolean => {
    if (!paymentsUnknown) return false;
    toast.error(t("سندات الحساب مش محفوظة على الجهاز — نزّلها الأول عشان الكشف يطلع برصيده"));
    return true;
  };

  const pdf = async () => {
    if (refusePaper()) return;
    setPdfBusy(true);
    try {
      /**
       * **الكشف بقى نص مش صورة** (٢٢ ديسمبر ٢٠٢٦): ١٣ صفحة صور = ٤٫١ ميجا، والنص مش قابل للبحث،
       * والملف base64 على الجسر بيفشل. الورقة النصية ~٢٦ كيلو لنفس الشغل.
       */
      const file = await statementFile();
      const result = await shareOrDownloadFile(file);
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
      if (result === "needs-tap") {
        toast(t("الملف جاهز"), {
          duration: 30_000,
          action: { label: t("مشاركة"), onClick: async () => { if ((await shareOrDownloadFile(file)) === "downloaded") toast.success(t("تم تنزيل الملف")); } },
        });
      }
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    } finally {
      setPdfBusy(false);
    }
  };

  // Nothing is sent silently: this opens the customer's own chat, or the phone's share sheet.
  // One voucher as a PDF through the phone's share sheet, same paper the printer gets.
  /**
   * **السند بيتبعت كمرفق** (٢٦ ديسمبر ٢٠٢٦). القياس على vc370: «مشاركة السند» بتنزّل ملف واحد
   * ومفيش أي مسار بيوصّل الملف لواتساب. دلوقتي في زرارين: «مشاركة السند» (نفس اللي كان) و«السند
   * على واتساب» اللي بيمشي على `shareFileToPhone` — الجسر في الـAPK، وقايمة المشاركة بالملف في
   * المتصفح، وتنزيل + رسالة صريحة لو الجهاز مش بيدعم مشاركة ملفات.
   */
  const voucherFile = async (payment: Payment, balanceAfter: number) =>
    buildPdfFile(
      voucherHtml(settings, printableVoucher(payment), party.name, balanceAfter, paperParts(payment)),
      `${directionOf(payment) === "in" ? t("سند قبض") : t("سند صرف")}-${party.name}.pdf`,
    );

  const shareVoucherPdf = async (payment: Payment, balanceAfter: number) => {
    try {
      const result = await shareFileToPhone(await voucherFile(payment, balanceAfter));
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
      else if (result === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (result === "failed") toast.error(t("تعذر فتح المشاركة — جرّب تاني"));
    } catch {
      toast.error(t("تعذر تجهيز السند للمشاركة — جرّب تاني"));
    }
  };

  const whatsappVoucher = async (payment: Payment, balanceAfter: number) => {
    try {
      const result = await shareFileToPhone(await voucherFile(payment, balanceAfter));
      if (result === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (result === "downloaded")
        toast(t("الملف اتحمّل على الجهاز — لازم تبعته بإيدك في المحادثة"), { duration: 30_000 });
      else if (result === "failed") toast.error(t("تعذر فتح المشاركة — جرّب تاني"));
    } catch {
      toast.error(t("تعذر تجهيز السند للمشاركة — جرّب تاني"));
    }
  };

  const whatsappPdf = async () => {
    if (refusePaper()) return;
    if (!party.phone) {
      toast.error(t("مفيش رقم محفوظ — ضيف رقم {name} في حسابه الأول", { name: party.name }));
      return;
    }
    setWaBusy(true);
    try {
      const pdfFile = await statementFile();
      // الملف نفسه بيتبعت (جسر التطبيق أو قايمة المشاركة)، مش تنزيل وبعدها رسالة فاضية.
      const shared = await shareFileToPhone(pdfFile);
      /**
       * **الزرار ما ينقّلش الصفحة** (٢٥ ديسمبر ٢٠٢٦، P0: فتح `wa.me` من جوه الزرار كان بيعمل reload
       * وبيضيّع المستندات المحلية). الملف الأول، والمحادثة بتتفتح بدوسة من المستخدم على زرار في
       * الرسالة — نفس اللي في شاشة الفاتورة.
       */
      if (shared === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (shared === "downloaded")
        toast(t("الملف اتحمّل على الجهاز — لازم تبعته بإيدك في المحادثة"), {
          duration: 30_000,
          action: { label: t("افتح واتساب"), onClick: () => openWhatsapp(text(), party.phone, settings.whatsapp_country_code) },
        });
      else toast.error(t("الملف ما اتبعتش — المشاركة فشلت على الجهاز ده"));
    } catch {
      toast.error(t("تعذر إنشاء الملف — جرّب تاني"));
    } finally {
      setWaBusy(false);
    }
  };

  const text = () =>
    `${title}\n${subtitle}\n------------------------\n` +
    printableRows.map((r) => r.info ? `${r.label}` : `${r.date ? formatDate(r.date) + " " : ""}${r.label}: ${r.debit ? "+" + moneyWithCurrency(r.debit, settings) : "-" + moneyWithCurrency(r.credit, settings)} → ${moneyWithCurrency(r.balance, settings)}`).join("\n") +
    (balance === null
      ? t("\n------------------------\nالرصيد النهائي: الرصيد غير متاح")
      : t("\n------------------------\nالرصيد النهائي: {v0} {side}", { v0: moneyWithCurrency(balanceSide(balance, isSupplier) ? sideAmount(balance) : balance, settings), side: balanceSide(balance, isSupplier) }));

  const csv = () =>
    downloadXlsx(`${t("كشف حساب")}-${party.name}.xlsx`, [
      [t("التاريخ"), t("البيان"), t("مدين"), t("دائن"), t("الرصيد")],
      // سطر «شيك تحت التحصيل» ملاحظة مش حركة: خانة الرصيد فاضية في الإكسل كمان، مش ٠ (٣١ ديسمبر ٢٠٢٦).
      ...printableRows.map((r) => [r.date ? formatDateTime(r.date) : "", r.label, r.debit || "", r.credit || "", r.info ? "" : r.balance]),
    ]);

  /** The rows that make up one voucher: a split collection is several, a plain one is itself. */
  const voucherParts = (p: Payment) => (p.group_id ? payments.filter((x) => x.group_id === p.group_id) : [p]);

  /**
   * The voucher as one document. A split collection prints with the sum of its parts and its
   * methods, never with one part's amount and the rest missing.
   */
  /** The parts of a split voucher, as the paper needs them: one line per method and amount. */
  const paperParts = (p: Payment) => {
    // A part with nothing in it is not a way the money arrived: printing it would put a zero line on
    // the voucher and make the methods look like they add up to more than the amount above them.
    const list = voucherParts(p).filter((x) => (Number(x.amount) || 0) > 0);
    return list.length > 1
      ? list.map((x) => ({ method: x.method ?? null, amount: Number(x.amount) || 0, reference: x.reference ?? null }))
      : undefined;
  };

  const printableVoucher = (p: Payment): Payment => {
    const list = voucherParts(p).filter((x) => (Number(x.amount) || 0) > 0);
    // **رقم السند** (عيب ٣٣٥): الورق اللي بيتطبع من كشف الحساب كان من غير رقم برضه. الرقم من نفس
    // خزنة الجهاز اللي شاشة السندات بتستخدمها، فالسند بيطلع بنفس الرقم من المكانين.
    const number = voucherNumberFor(activeCompanyId() ?? "device", p);
    if (list.length < 2) return { ...p, voucher_no: number };
    const methods = [...new Set(list.map((x) => x.method).filter((m): m is string => !!m))];
    return { ...p, voucher_no: number, amount: list.reduce((sum, x) => sum + (Number(x.amount) || 0), 0), method: methods.join(" + "), reference: null };
  };

  const startEdit = (p: Payment) => {
    setEditing(p);
    setInvoiceId(p.invoice_id ?? null);
    setDir(directionOf(p));
    // Editing a split voucher edits all of its parts, never one of them behind the others' back.
    // A part with nothing in it is dropped here: an empty row he never typed is not a method.
    const filledParts = voucherParts(p)
      .filter((x) => (Number(x.amount) || 0) > 0)
      .map((x) => ({
        id: x.id,
        amount: Number(x.amount),
        method: x.method || "نقدي",
        reference: x.reference ?? "",
      }));
    setParts(filledParts.length > 0 ? filledParts : [{ amount: Number(p.amount) || 0, method: p.method || "نقدي", reference: p.reference ?? "", id: p.id }]);
    setNote(p.notes ?? "");
    setEditDate(cairoDay(p.created_at));
    setPayOpen(true);
  };
  const closeDialog = () => {
    setPayOpen(false);
    setEditing(null);
    setInvoiceId(null);
    setDir(normalDirection(partyType));
    setParts([{ amount: 0, method: "نقدي", reference: "" }]);
    setNote("");
  };

  const removePayment = async (p: Payment) => {
    try {
      // A split voucher goes as one document: every part of it is removed, never one of them.
      const doomed = voucherParts(p);
      // كل أجزاء السند في نداء واحد: الدفعة كانت بتقرا الطابور كله وتكتبه لكل جزء.
      const outcome = await writeOrQueueAll(doomed.map((part) => ({ op: "payment_delete" as const, args: { id: part.id } })));
      const queued = outcome.queued > 0;
      const gone = new Set(doomed.map((x) => x.id));
      qc.setQueryData<Payment[]>(["payments"], (rows) => rows?.filter((x) => !gone.has(x.id)));
      void qc.invalidateQueries({ queryKey: ["payments"] });
      // A delete that is still on the device has not moved the server's balance yet: reading it now
      // would paint the due from before the delete. It is read when the queue says it landed.
      if (queued) markMoneyCopyStale();
      else refreshAfterMoneyChange(qc);
      toast.success(queued ? t("اتحفظ على الجهاز وبيتبعت لوحده") : t("تم حذف السند"));
    } catch (e) {
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بحذف السند ده — كلّم صاحب الحساب") : t("تعذر حذف السند"));
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const filled = parts.filter((p) => p.amount > 0);
    if (!filled.length) {
      toast.error(t("اكتب مبلغاً صحيحاً"));
      return;
    }
    setSaving(true);
    let editedCount = 0;
    let deleted = 0;
    try {
      const old = new Date(editing.created_at);
      // اليوم بيوم القاهرة، زي كل رقم في البرنامج. بناء اللحظة الجديدة بإزاحة أيام كاملة على اللحظة
      // الأصلية بيسيب ساعة اليوم زي ما هي، ومش بيتأثر بتوقيت الموبايل.
      const oldDay = cairoDay(editing.created_at);
      let moved: string | undefined;
      if (editDate && editDate !== oldDay) {
        const days = Math.round((Date.parse(`${editDate}T00:00:00Z`) - Date.parse(`${oldDay}T00:00:00Z`)) / 86_400_000);
        if (days !== 0) moved = new Date(old.getTime() + days * 86_400_000).toISOString();
      }
      const groupId = editing.group_id ?? (filled.length > 1 ? newId() : null);
      const existing = voucherParts(editing);
      const kept = new Set(filled.map((p) => p.id).filter(Boolean) as string[]);
      let queued = false;
      const send = async (w: Parameters<typeof writeOrQueue>[0]) => {
        if ((await writeOrQueue(w)) === "queued") queued = true;
      };
      // Deletes go first: they are the one step the server can refuse, and nothing else has been
      // written yet if it does. Then the edits, which are always kept on the device.
      for (const gone of existing) {
        if (kept.has(gone.id)) continue;
        try {
          await send({ op: "payment_delete", args: { id: gone.id } });
          deleted++;
        } catch (e) {
          if (deleted > 0) {
            void qc.invalidateQueries({ queryKey: ["payments"] });
            refreshAfterMoneyChange(qc);
            toast.error(t("اتحذف {n} جزء من السند والباقي ما اتغيرش — راجع كشف الحساب", { n: String(deleted) }));
            return;
          }
          throw e;
        }
      }
      if (partIds.current.length !== filled.length) {
        partIds.current = filled.map(() => newId());
      }
      let editIndex = -1;
      for (const part of filled) {
        editIndex += 1;
        const stableId = partIds.current[editIndex]!;
        const reference = needsReference(part.method) ? part.reference.trim() || null : null;
        if (part.id) {
          const patch: Parameters<typeof updatePayment>[1] = { amount: part.amount, ...directionField, notes: note.trim() || null, method: part.method, reference };
          // Only the voucher that carries the amount carries the link: a split voucher links once.
          if (!editing.group_id || part.id === editing.id) patch.invoice_id = invoiceId;
          if (moved) patch.created_at = moved;
          // The first part also carries the group, so a plain voucher that gained a second method
          // becomes a voucher with parts instead of a second loose row.
          if (groupId && !editing.group_id && part.id === editing.id) patch.group_id = groupId;
          await send({ op: "payment_update", args: { id: part.id, patch } });
          editedCount += 1;
        } else {
          const voucherUid = storedUserId();
          await send({ op: "payment", clientId: stableId, args: {
            // **السند ليه رقم** (٢٤ ديسمبر ٢٠٢٦، ٣٣٥): من نفس العدّاد المشترك، فما يتكررش مع فاتورة
            // ولا مع سند تاني.
            ...(voucherUid ? { number: nextReceiptNumber(voucherUid) } : {}),
            party_type: partyType,
            party_id: party.id,
            party_name: party.name,
            amount: part.amount,
            ...directionField,
            notes: note.trim() || null,
            method: part.method,
            reference,
            group_id: groupId,
            invoice_id: invoiceId,
            // اليوم اللي اختاره: بيتحفظ على السند. لو ساب النهاردة، وقت الحفظ هو التاريخ (زي ما كان).
            ...(voucherCreatedAt(voucherDay) === undefined ? {} : { created_at: voucherCreatedAt(voucherDay) as string }),
          } });
        }
      }
      // **مش بنستنى الإبطال** (٢٠ ديسمبر ٢٠٢٦): نفس سبب تعليق زرار الحفظ في مسار السند.
      void qc.invalidateQueries({ queryKey: ["payments"] });
      if (queued) markMoneyCopyStale();
      else refreshAfterMoneyChange(qc);
      partIds.current = [];
      closeDialog();
      toast.success(queued ? t("اتحفظ على الجهاز وبيتبعت لوحده") : t("تم تعديل السند"));
    } catch (e) {
      if (editedCount > 0 || deleted > 0) {
        void qc.invalidateQueries({ queryKey: ["payments"] });
        refreshAfterMoneyChange(qc);
        toast.error(
          t("اتغيّر {n} جزء من السند والباقي ما اتغيّرش — راجع كشف الحساب", {
            n: String(editedCount + deleted),
          }),
        );
        return;
      }
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بتعديل السند ده — كلّم صاحب الحساب") : t("تعذر تعديل السند"));
    } finally {
      setSaving(false);
    }
  };

  const pay = async () => {
    const filled = parts.filter((p) => p.amount > 0);
    if (!filled.length) {
      toast.error(t("اكتب مبلغاً صحيحاً"));
      return;
    }
    // Two parts or more are one voucher: they share a group_id, so the statement, the print and the
    // delete all treat them as the single receipt they are.
    const groupId = filled.length > 1 ? newId() : null;
    setSaving(true);
    try {
      let queued = false;
      let stillWriting = false;
      /**
       * **الفشل ما بيتقالش عليه «اتحفظ»** (٢٠ ديسمبر ٢٠٢٦، مينا: «كل اما اعمل سند تدوس حفظ ما حفظش»).
       *
       * السطر كان `await write.catch(() => "saved")`: أي فشل حقيقي (`storage full` لما ذاكرة الجهاز
       * تتملى، أو `no signed-in user` لما الجلسة ما تتقريش) كان بيتحوّل لـ«تم حفظ السند»، والنافذة
       * بتقفل، والسند مش موجود ولا في القايمة ولا في الرصيد — والمستخدم يشوف حفظ ساكت. دلوقتي الفشل
       * بيتقال بسببه، والنافذة تفضل مفتوحة والمبلغ اللي كتبه زي ما هو عشان يعيد المحاولة.
       */
      let failed: unknown = null;
      if (partIds.current.length !== filled.length) {
        partIds.current = filled.map(() => newId());
      }
      let index = -1;
      for (const part of filled) {
        index += 1;
        const stableId = partIds.current[index]!;
        /**
         * **السقف ٣ ثواني** (٢٠ ديسمبر ٢٠٢٦): الحفظ المحلي هو الحفظ، واللي بعده في الخلفية. الوعد
         * بيكمّل لو عدّى السقف — الشاشة ما بتستناهش.
         */
        const write = writeOrQueue({ op: "payment", clientId: stableId, args: {
          party_type: partyType,
          party_id: party.id,
          party_name: party.name,
          amount: part.amount,
          ...directionField,
          notes: note.trim() || null,
          method: part.method,
          reference: needsReference(part.method) ? part.reference.trim() || null : null,
          group_id: groupId,
          invoice_id: invoiceId,
        } });
        const done = await settleSave(write);
        if (!done) stillWriting = true;
        /**
         * **الزرار ما يقفش على «...»** (٢٠ ديسمبر ٢٠٢٦، مينا: سند قبض ٥٠٠ والزرار واقف على «...»).
         * السقف بتاع `settleSave` كان بيحمي الشاشة من الانتظار، وبعده سطر بيستنى نفس الـpromise
         * **بلا سقف**: لو الكتابة علّقت (قراءة الجلسة، مخزن بطيء) الزرار يفضل على «...» للأبد
         * والـ`finally` ما بيوصلش. بعد السقف مفيش استنى تاني: الحركة محفوظة على الجهاز، والباقي
         * بيكمّل في الخلفية وبيقول كده.
         */
        if (!done) continue;
        /**
         * **التلات حالات محفوظة** (`saved` · `queued` · `failed`): `.then(() => "saved")` كان بيمسح
         * `queued`، ومعناها إن `markMoneyCopyStale()` ما بقاش بيتنادى — سند على الجهاز أو في
         * الطابور كان بيعدّي من غير ما يعلّم إن نسخة الفلوس قديمة، والرصيد يبان محدّث وهو مش محدّث.
         */
        let outcome: "saved" | "queued" | "failed" = "saved";
        try {
          outcome = await write;
        } catch (e) {
          failed = e;
          outcome = "failed";
        }
        if (outcome === "queued") queued = true;
        if (outcome === "failed") break;
      }
      // الفشل بيوقف الحفظ كله: النص اللي اتكتب مش على الجهاز، والنافذة بتفضل مفتوحة.
      if (failed) {
        toast.error(t("السند مش على الجهاز — {why}", { why: saveFailureReason(failed) }));
        return;
      }
      // **مش بنستنى الإبطال**: ده اللي كان بيسيب الزرار على «...» لما الشاشة بتراقب قايمة كبيرة.
      void qc.invalidateQueries({ queryKey: ["payments"] });
      /**
       * **والسند نفسه بيدخل القايمة اللي الرصيد بيتحسب منها، في نفس اللحظة** (٢٢ ديسمبر ٢٠٢٦).
       * الإبطال والقراءة الجديدة بيكمّلوا في الخلفية، والشاشة كانت بتعرض المجموع القديم لحد ما
       * البرنامج يتقفل ويتفتح — الرصيد ٤٠٠ بعد سند ٤٠٠.
       */
      let writtenIndex = -1;
      for (const part of filled) {
        writtenIndex += 1;
        const rowId = partIds.current[writtenIndex];
        if (!rowId) continue;
        rememberPayment(
          qc,
          {
            id: rowId,
            party_type: partyType,
            party_id: party.id,
            party_name: party.name,
            amount: part.amount,
            direction: (directionField as { direction?: string }).direction ?? null,
            method: part.method,
            reference: null,
            notes: note.trim() || null,
            group_id: groupId,
            invoice_id: invoiceId,
            created_at: new Date().toISOString(),
            branch_id: null,
          } as unknown as Payment,
          party.id,
        );
      }
      // A receipt taken with no connection, or one the queue has not sent yet, is not in the
      // server's balance. Reading the balance here raced the send and the due came straight back
      // after a customer paid it off; the read now happens when the write lands.
      if (queued) markMoneyCopyStale();
      else refreshAfterMoneyChange(qc);
      partIds.current = [];
      /**
       * **السند يفضل مفتوح بعد الحفظ** (٢٩ ديسمبر ٢٠٢٦، ٤٤٥، طلب مينا): كان بيتقفل فورًا. دلوقتي
       * النافذة تفضل، المبالغ بتتصفّر جاهزة لسند تاني، وزرار الحفظ يقول «تم الحفظ» ثانيتين. والكشف
       * والأرصدة بتتحدّث في نفس اللحظة (`refreshAfterMoneyChange` فوق).
       */
      setParts([{ amount: 0, method: "نقدي", reference: "" }]);
      setNote("");
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2_000);
      toast.success(
        stillWriting
          ? t("اتحفظ على الجهاز — وبيكمّل في الخلفية")
          : queued
            ? t("اتحفظ على الجهاز وبيتبعت لوحده")
            : t("تم حفظ السند"),
      );
      interstitialAtBreak();
    } catch (e) {
      // A database that has not had the direction migration yet refuses the row and names the column.
      // Say that plainly rather than a bare "could not save", and never store a refund as a normal one.
      const missingColumn = String((e as { message?: string } | null)?.message ?? "").includes("direction");
      toast.error(missingColumn ? t("قاعدة البيانات لسه ما اتحدّثتش — سند الدفع يتسجل بعد التحديث") : t("تعذر حفظ السند"));
    } finally {
      setSaving(false);
    }
  };

  const balCls = balanceTone(balance ?? 0, isSupplier ? "supplier" : "customer");

  return (
    /**
     * **مساحة كافية لشريط الرصيد الثابت** (٢٤ ديسمبر ٢٠٢٦): `pb-44` (١٧٦ بكسل) كانت بتسيب زرار
     * «عرض المزيد» تحت الشريط — فالقايمة تفضل مقطوعة عند ٥٠ حركة، والرقم فوق (من آخر حركة) يخالف
     * آخر سطر ظاهر. الشريط ثابت على الشاشة، فلازم مساحة أكبر منه + شريط التنقل.
     */
    <div className="pb-56">
      <PageHeader
        back
        title={party.name}
        subtitle={t("كشف حساب")}
        actions={
          <ExportButton variant="ghost" onExport={csv} disabled={rows.length === 0}>
            <FileSpreadsheet className="size-5 text-primary" />
          </ExportButton>
        }
      />
      {!String(settings?.store_name ?? "").trim() && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
          {t("اسم المحل غير مسجّل — سجّله من الإعدادات عشان يطلع على الورق (الورق ما بيطبعش التحذير ده)")}
        </p>
      )}
      <BranchLine view={branchView} scope="company" kind={kind} />
      <div className="rounded-2xl border border-border bg-card p-4 text-center shadow-card">
        {balance === null ? (
          <>
            <p className="text-sm text-muted-foreground">{t("سندات الحساب مش محفوظة على الجهاز — الأرصدة مش متاحة")}</p>
            <p className="mt-1 font-display text-2xl font-extrabold text-muted-foreground">{t("الرصيد غير متاح")}</p>
            <div className="mt-2 flex justify-center"><DownloadNowButton /></div>
          </>
        ) : (
          <>
            {/* **«المستحق» ليبل غلط لما فيه «إلى تاريخ»**: الرقم ساعتها رصيد **آخر الفترة**، والعميل
                اللي سدد بعدها يبان عليه فلوس (فاتورة ٥٠٠٠ في نوفمبر وسند ٥٠٠٠ في ديسمبر، «إلى ٣٠/١١»
                كانت تقول «٥٠٠٠ مستحق على العميل» والرصيد الحقيقي صفر — ١٨ ديسمبر ٢٠٢٦). */}
            <p className="text-sm text-muted-foreground">
              {to
                ? isSupplier
                  ? t("رصيد آخر الفترة (لنا عنده)")
                  : t("رصيد آخر الفترة (عليه)")
                : balance < -0.004
                  ? isSupplier
                    ? t("رصيد لنا عند المورد")
                    : t("رصيد للعميل (له)")
                  : isSupplier
                    ? t("المستحق للمورد")
                    : t("المستحق على العميل")}
            </p>
            <p className={`mt-1 font-display text-3xl font-extrabold ${balCls}`}><Money value={Math.abs(balance) < 0.004 ? 0 : Math.abs(balance)} settings={settings} /></p>
          </>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-3 shadow-card">
        <label className="space-y-1 text-xs text-muted-foreground">{t("من تاريخ")}<DateField value={from} onChange={setFrom} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{t("إلى تاريخ")}<DateField value={to} onChange={setTo} /></label>
        {(from || to) && <Button variant="outline" size="sm" className="col-span-2" onClick={() => { setFrom(""); setTo(""); }}>{t("كل الفترات")}</Button>}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2">
        {voucherButtons(partyType).map((choice) => (
          <Button
            key={choice.dir}
            variant={choice.dir === normalDirection(partyType) ? "success" : "outline"}
            className="h-12 w-full gap-2 text-sm"
            onClick={() => {
              setDir(choice.dir);
              setPayOpen(true);
            }}
          >
            <HandCoins className="size-5" /> {t(choice.label)}
          </Button>
        ))}
      </div>
      {/* مكان التنبيه: تحت أزرار السند، مش فوقها — كان بيبان كأنه تحذير على زرار «سند قبض». */}
      {pendingHere.size > 0 && (
        <p className="mt-2 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-center text-xs font-bold text-warning-deep">
          {/**
           * **«لسه ما اترفعش» مش صح في برنامج محلي** (٢٤ ديسمبر ٢٠٢٤): المستند مش منتظر رفع، هو
           * محفوظ على الجهاز. الكلام بقى يقول الحقيقة: المستندات على الجهاز والرقم شاملها.
           */}
          {t("فيه {n} مستند على الجهاز — الرقم شاملهم.", { n: String(pendingHere.size) })}
        </p>
      )}
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Button className="h-14 flex-col gap-1 text-xs" onClick={() => void (getPaper() === "a4" ? printDoc(html(), { text: text() }) : printDocPages(pagesHtml(), { text: text() }))}><Printer />  {t("طباعة")}</Button>
        <Button variant="outline" className="h-14 flex-col gap-1 text-xs" onClick={() => void pdf()} disabled={pdfBusy}><FileDown /> PDF</Button>
        <Button
          variant="whatsapp"
          className="h-14 flex-col gap-1 text-xs"
          onClick={() =>
            party.phone
              ? openWhatsapp(text(), party.phone, settings.whatsapp_country_code)
              : toast.error(t("مفيش رقم محفوظ — ضيف رقم {name} في حسابه الأول", { name: party.name }))
          }
        >
          <MessageCircle />  {t("واتساب")}
        </Button>
      </div>
      <Button variant="outline" className="mt-2 h-12 w-full gap-2 rounded-xl" onClick={() => void whatsappPdf()} disabled={waBusy || pdfBusy}>
        <FileDown className="size-5" /> {t("إرسال كشف الحساب PDF على واتساب")}
      </Button>

      {paymentsUnknown ? (
        <div className="mt-3 rounded-xl border border-border bg-card p-4 text-center shadow-card">
          <p className="text-sm font-semibold">{t("سندات الحساب مش محفوظة على الجهاز")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("الحركات والأرصدة هتظهر بعد ما تتنزّل — الأرقام اللي من غيرها غلط.")}</p>
          <div className="mt-3 flex justify-center"><DownloadNowButton /></div>
        </div>
      ) : (
      <div className="mt-3 overflow-hidden rounded-xl border border-border bg-card shadow-card">
        {/**
         * **سطر العدّادين فوق الجدول** (٢٨ ديسمبر ٢٠٢٦، قرار البوابة): القايمة معروضة ٥٠ حركة من
         * ٣٥٨، والزر «عرض المزيد» تحت — فاللي فوق كان بيتقري كأنه الكشف كله، ومينا يقول «كذب».
         * السطر ده بيقول الرقمين صريحين قبل ما يقرا، من غير ما يزوّد الصفحة حمل.
         *
         * **السندات من نفس مصدر الرصيد** (`payments` المحسوب فوق): الرقم اللي على السطر هو نفسه
         * اللي الرصيد اتحسب منه — فما ينفعش يتناقضوا على الشاشة.
         *
         * (شريط «٣١٣ حركة ومعروض منها ٥٠» كان اتشال في ٢٥ ديسمبر بطلب مينا لأنه كان بيقول للمستخدم
         * إن الرقم اللي قدامه غلط. ده مش تحذير من رقم غلط — ده تعريف باللي معروض، فمختلف.)
         */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary px-3 py-2 text-xs text-muted-foreground">
          <span>
            {t("معروض")} {Math.min(shownRows, screenRows.length)} {t("من")} {screenRows.length} {t("حركة")}
            {" · "}
            {t("السندات")} {paymentsInRange.length}
          </span>
          {/**
           * **«عرض الكل» جنب الرقم نفسه** (٢٩ ديسمبر ٢٠٢٦، مينا: «الكشف مقصوص عند ٥٠»).
           *
           * الزرار كان تحت الجدول بس، وكشف فيه ٢٩٩ حركة معناها إن اللي عايز يشوف آخر حركة لازم
           * يدوس «عرض المزيد» خمس مرات. الزرار هنا بيفتح الكل مرة واحدة، والسطر بيفضل يقول الرقمين.
           */}
          {screenRows.length > shownRows && (
            <button
              type="button"
              className="rounded-md border border-border bg-card px-2 py-0.5 font-semibold text-primary"
              onClick={() => setShownRows(screenRows.length)}
            >
              {t("اعرض الكل")} ({screenRows.length})
            </button>
          )}
        </div>
        <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-border bg-secondary px-3 py-2 text-xs font-semibold text-muted-foreground">
          <span>{t("البيان")}</span><span>{t("الحركة")}</span><span className="w-20 text-end">{t("الرصيد")}</span>
        </div>
        {/**
         * **الرصيد الختامي سطر مستقل** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة: ١٦٣٬٢٩٠ اتقرت من حساب
         * رصيده ٠٫٠٠). الترتيب من الأحدث للأقدم (`statementDisplayOrder`)، فآخر سطر ظاهر هو **أقدم**
         * حركة في الصفحة — والرصيد اللي جنبه مش رصيد الحساب. الرصيد الحقيقي هو رصيد أول سطر (أحدث
         * حركة) محسوب على **كل** الحركات مش اللي معروضة. السطر ده بيقوله صريح دايمًا، فوق الجدول،
         * مهما كان عدد الصفوف المعروضة.
         */}
        {screenRows.length > 0 && (
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b-2 border-border bg-secondary px-3 py-2.5 text-xs font-bold">
            <span>{t("الرصيد الختامي (بعد كل الحركات)")}</span>
            <span />
            <span className="w-20 text-end text-sm">
              {/**
                * **الرقم ما يتقالش على قايمة ناقصة** (٢٨ ديسمبر ٢٠٢٦، مراجعة البوابة): أول رسم بيحمّل
                * ٥٠٠ فاتورة و٢٠٠ سند والباقي بعد الرسم (`offline-cache.ts:1391`). طرف عنده أكتر من
                * ٢٠٠ سند كان بياخد رصيد ختامي محسوب على قايمة مقطوعة، ولو التحميل فشل يفضل غلط.
                * نفس قاعدة `balancesTrusted`: مفيش رقم قبل ما نعرف إن القوايم كاملة.
                */}
              {invoicesMissing || paymentsNotLoaded ? (
                <span className="text-xs font-semibold text-muted-foreground">{t("لسه بيتحسب — القوايم لسه بتنزل")}</span>
              ) : (
                <Money value={Number(screenRows[0]?.balance ?? 0)} settings={settings} />
              )}
            </span>
          </div>
        )}
        {/**
         * **القايمة مقطوعة؟ تتقال، مش تتفهم غلط** (٢٤ ديسمبر ٢٠٢٦): الرقم فوق محسوب من آخر حركة في
         * الكشف كله، والقايمة بتتعرض ٥٠ حركة في المرة. العميل كان يشوف آخر سطر ظاهر ٥٬١٩٢ وفوق
         * ٥٬٣٤٦ ويحسبها غلطة. السطر ده بيقول الفرق منين.
         */}
        {/**
          * **شريط «الكشف فيه ٣١٣ حركة ومعروض منها ٥٠» اتشال** (٢٥ ديسمبر ٢٠٢٦، vc283 — طلب مينا:
          * «ما يظهرش تاني؛ مفيش داعي يقول للمستخدم إن الرقم اللي قدامه غلط»). الرقم فوق بقى من كل
          * الحركات، واللي مش معروض بيتفتح بـ«عرض المزيد» تحت.
          */}
        {screenRows.slice(0, shownRows).map((r, i) => {
          const body = (
            <>
              <div className="min-w-0">
                <p className={r.info ? "text-sm font-semibold text-muted-foreground" : "truncate text-sm font-semibold"}>{r.label}</p>
                {r.date && <p className="text-xs text-muted-foreground">{formatDateTime(r.date)}</p>}
              </div>
              {r.info ? (
                <span className="text-sm font-bold text-muted-foreground">—</span>
              ) : !(Math.abs(Number(r.debit) || 0) >= 0.005 || Math.abs(Number(r.credit) || 0) >= 0.005) ? (
                // الحركة صفر: مفيش «−0» (عيب ٢٥٤) — نفس قاعدة الورق في `statementMove`.
                <span className="text-sm font-bold text-muted-foreground">0</span>
              ) : (
                <span className={`text-sm font-bold ${r.debit ? "text-destructive-deep" : "text-success"}`}>{r.debit ? <>+<Money value={r.debit} settings={settings} /></> : <>-<Money value={r.credit} settings={settings} /></>}</span>
              )}
              <span className={`w-20 text-end text-sm font-semibold ${r.info ? "text-muted-foreground" : ""}`}><Money value={r.balance} settings={settings} /></span>
            </>
          );
          const cls = "grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-border px-3 py-2.5 last:border-0";
          if (r.paymentId) {
            const payment = payments.find((x) => x.id === r.paymentId);
            return (
              <div
                key={i}
                className={`${cls} ${payment ? "cursor-pointer hover:bg-secondary" : ""}`}
                role={payment ? "button" : undefined}
                tabIndex={payment ? 0 : undefined}
                onClick={payment ? () => void printDoc(voucherHtml(settings, printableVoucher(payment), party.name, r.balance, paperParts(payment))) : undefined}
              >
                {body}
                {payment?.notes ? <p className="col-span-3 -mt-1.5 text-xs text-muted-foreground">{payment.notes}</p> : null}
                {payment && (
                  <div className="col-span-3 -mt-1 flex items-center justify-end gap-3">
                    <button type="button" aria-label={t("تعديل السند")} className="tap-32 rounded text-primary" onClick={(e) => { e.stopPropagation(); startEdit(payment); }}>
                      <Pencil className="size-4" />
                    </button>
                    <button type="button" aria-label={t("حذف السند")} className="tap-32 rounded text-destructive-deep" onClick={(e) => { e.stopPropagation(); setToDelete(payment); }}>
                      <Trash2 className="size-4" />
                    </button>
                    <button type="button" aria-label={t("طباعة السند")} className="tap-32 rounded text-primary" onClick={(e) => { e.stopPropagation(); void printDoc(voucherHtml(settings, printableVoucher(payment), party.name, r.balance, paperParts(payment))); }}>
                      <Printer className="size-4" />
                    </button>
                    <button type="button" aria-label={t("مشاركة السند")} className="tap-32 rounded text-primary" onClick={(e) => { e.stopPropagation(); void shareVoucherPdf(payment, r.balance); }}>
                      <Share2 className="size-4" />
                    </button>
                    <button type="button" aria-label={t("السند على واتساب")} className="tap-32 rounded text-primary" onClick={(e) => { e.stopPropagation(); void whatsappVoucher(payment, r.balance); }}>
                      <MessageCircle className="size-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          }
          return r.invoiceId ? (
            <Link key={i} to="/invoice/$id" params={{ id: r.invoiceId }} className={`${cls} hover:bg-secondary`}>{body}</Link>
          ) : (
            <div key={i} className={cls}>{body}</div>
          );
        })}
        {/**
          * **«مفيش حركات» مش إجابة على فترة مقلوبة** (٣٠ ديسمبر ٢٠٢٦، عيب ٣١: «من ٣٠/١٢» و«إلى ٠١/١٢»
          * كانوا بيتقبلوا ويعرضوا نتيجة فاضية كأنها الحقيقة). الفترة المقلوبة بتتقال بالاسم، ومابتدّعيش
          * إن العميل مالهوش حركات.
          */}
        {rangeInverted && (
          <p className="rounded-xl border border-warning/50 bg-warning/10 p-2.5 text-xs font-semibold leading-relaxed text-warning-deep">
            {t("التاريخ «من» بعد التاريخ «إلى» — مفيش فترة أصلاً. بدّل التاريخين، أو اضغط «كل الفترات».")}
          </p>
        )}
        {rows.length === 0 && !rangeInverted && (invoicesMissing ? <NotLoadedState what={t("الحركات")} queryKey={["invoices"]} /> : <EmptyState>{t("مفيش حركات")}</EmptyState>)}
        {screenRows.length > shownRows && (
          <div className="border-t border-border p-2">
            <Button variant="outline" size="sm" className="w-full" onClick={() => setShownRows((n) => n + 100)}>
              {t("عرض المزيد")} ({shownRows} / {screenRows.length})
            </Button>
          </div>
        )}
      </div>
      )}

      {/*
        **الشريط فوق شريط التنقل، مش فوقه بالغلط** (١٩ ديسمبر ٢٠٢٦).
        الاتنين كانوا `fixed bottom-0 z-30` بنفس المستوى، فشريط «الرصيد النهائي» كان **بيغطي شريط
        التنقل بالكامل**: على كشف الحساب مفيش طريقة تروح لأي شاشة تانية غير زرار الرجوع. ولأن
        المساحة تحت الصفحة كانت ٨٠ بكسل بس، آخر الحركات كانت تحت الشريطين.
      */}
      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-border bg-card px-4 py-3 shadow-float">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <span className="font-semibold">{t("الرصيد النهائي")}</span>
          {balance === null ? (
            <span className="text-sm font-bold text-muted-foreground">{t("الرصيد غير متاح")}</span>
          ) : (
            <span className={`text-xl font-bold ${balCls}`}><Money value={balanceSide(balance, isSupplier) ? sideAmount(balance) : balance} settings={settings} after={balanceSide(balance, isSupplier)} /></span>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف السند")}
        description={toDelete ? t("حذف السند بمبلغ {v0}؟ رصيد الحساب هيتغير.", { v0: moneyWithCurrency(Number(toDelete.amount), settings) }) : ""}
        confirmLabel={t("حذف")}
        onConfirm={() => toDelete && removePayment(toDelete)}
      />
      <Dialog open={payOpen} onOpenChange={(o) => (o ? setPayOpen(true) : closeDialog())}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start"><DialogTitle>{editing ? t("تعديل السند") : dir === "in" ? (isSupplier ? t("سند قبض من المورد") : t("سند قبض من العميل")) : isSupplier ? t("سند صرف للمورد") : t("سند صرف للعميل")}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-secondary/40 p-1">
              {voucherChoices(partyType).map((choice) => (
                <button
                  key={choice.dir}
                  type="button"
                  onClick={() => setDir(choice.dir)}
                  className={`rounded-lg px-2 py-2 text-xs font-bold leading-tight ${
                    dir === choice.dir ? "bg-primary-fill text-primary-foreground shadow-sm" : "text-muted-foreground"
                  }`}
                >
                  {t(choice.label)}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t(voucherEffectText(partyType, dir))}</p>
            <div className="space-y-1">
              <span className="text-xs font-bold text-muted-foreground">{t("على فاتورة (اختياري)")}</span>
              <Select value={invoiceId ?? "none"} onValueChange={(v) => setInvoiceId(v === "none" ? null : v)}>
                <SelectTrigger aria-label={t("على فاتورة (اختياري)")}>
                  <SelectValue placeholder={t("بدون فاتورة")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("بدون فاتورة — على رصيد الحساب")}</SelectItem>
                  {invoices.map((inv) => (
                    <SelectItem key={inv.id} value={inv.id}>
                      {t("فاتورة {n}", { n: String(inv.number ?? "") })} · <Money value={Number(inv.total) || 0} settings={settings} />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {parts.map((part, i) => (
              <div key={i} className="space-y-1.5 rounded-xl border border-border p-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-muted-foreground">
                    {parts.length > 1 ? t("الجزء {n}", { n: String(i + 1) }) : t("المبلغ")}
                  </span>
                  {parts.length > 1 && (
                    <button
                      type="button"
                      className="text-xs font-bold text-destructive-deep"
                      onClick={() => setParts(parts.filter((_, j) => j !== i))}
                    >
                      {t("امسح")}
                    </button>
                  )}
                </div>
                <NumberField autoFocus={i === 0} placeholder={t("المبلغ")} value={part.amount} onValue={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, amount: v } : x)))} />
                <Select value={part.method} onValueChange={(m) => setParts(parts.map((x, j) => (j === i ? { ...x, method: m } : x)))}>
                  <SelectTrigger aria-label={t("طريقة الدفع")}>
                    <SelectValue placeholder={t("طريقة الدفع")} />
                  </SelectTrigger>
                  <SelectContent>
                    {PAY_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {t(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {needsReference(part.method) && (
                  <Input
                    placeholder={part.method === "شيك" ? t("رقم الشيك") : t("رقم التحويل")}
                    value={part.reference}
                    onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))}
                  />
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setParts([...parts, { amount: 0, method: "نقدي", reference: "" }])}
            >
              {t("+ جزء بطريقة تانية")}
            </Button>
            {parts.length > 1 && (
              <p className="text-center text-sm font-bold text-primary">
                {t("إجمالي السند: {v0}", { v0: moneyWithCurrency(parts.reduce((sum, x) => sum + (Number(x.amount) || 0), 0), settings) })}
              </p>
            )}
            {/* The balance this voucher leaves behind, as he types: a receipt that takes the account
                below zero is a credit to the customer, and that is a number he should see before
                saving, not discover on the statement afterwards. */}
            {(() => {
              const typed = parts.reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
              if (!(typed > 0)) return null;
              const effect = parts.reduce(
                (sum, x) => sum + voucherEffect(partyType, dir, Number(x.amount) || 0),
                0,
              );
              const after = Math.round(((balance ?? 0) + effect) * 100) / 100;
              return (
                <div className="rounded-xl border border-border bg-secondary/40 p-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">{t("الرصيد قبل")}</span>
                    <span className="font-bold">
                      <Money value={balance} settings={settings} />
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-muted-foreground">{t("الرصيد بعد")}</span>
                    <span className={`font-bold ${after > 0 ? (isSupplier ? "text-warning-deep" : "text-destructive-deep") : "text-success"}`}>
                      <Money value={balanceSide(after, isSupplier) ? sideAmount(after) : after} settings={settings} after={balanceSide(after, isSupplier)} />
                    </span>
                  </div>
                </div>
              );
            })()}
            <Input placeholder={t("ملاحظات (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} />
            {/*
              **التاريخ ظاهر على السند الجديد كمان** (٢٢ ديسمبر ٢٠٢٦). كان بيظهر في التعديل بس،
              فمينا بيعمل سند قبض ومش شايف تاريخ — والتاريخ كان متخزن ومطبوع أصلًا.
            */}
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("التاريخ")}
              <DateField value={editing ? editDate : voucherDay} onChange={editing ? setEditDate : setVoucherDay} />
            </label>
          </div>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={editing ? saveEdit : pay} disabled={saving}>{saving ? "..." : justSaved ? t("تم الحفظ") : t("حفظ")}</Button>
            <Button variant="outline" onClick={closeDialog}>{t("إلغاء")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
