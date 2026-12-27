import { notePaymentDeleted } from "@/lib/db-write-through";
import { storedUserId } from "@/lib/auth-session";
import { NotLoadedState } from "@/components/app/NotLoadedState";
import { shopName } from "@/lib/share";
import { Money, moneyTone } from "@/components/app/Money";
import { useNotLoaded } from "@/lib/offline-status";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, HandCoins, MessageCircle, Pencil, Plus, Printer, Share2, Trash2 } from "lucide-react";
import { useDenied } from "@/components/app/NotAllowed";
import { PendingScreen } from "@/components/app/PendingScreen";
import { statementInvoicesFor } from "@/lib/statement-docs";
import { uniqueVouchers } from "@/lib/paper-account";
import { applyQueuedInvoiceWrites, usePendingQueue, usePendingWrites } from "@/lib/pending";
import { NotAllowedError, invoicesQuery, partiesQuery, partyInvoicesQuery, partyPaymentsQuery, paymentsQuery, settingsQuery } from "@/lib/data";
import { useReadAll } from "@/lib/read-all";
import type { Invoice } from "@/lib/types";
import { partiesFromInvoices } from "@/lib/parties-derived";
import { usePartiesWithPending, usePaymentSyncMap, usePaymentsWithPending, usePendingPayments } from "@/lib/pending";
import { dayStart, directionOf, voucherBalanceAfter } from "@/lib/accounting";
import { refreshAfterMoneyChange } from "@/lib/invoice-cache";
import { isNotLoaded } from "@/lib/offline-cache";
import { writeOrQueue } from "@/lib/write-queue";
import { printDoc, printDocPages } from "@/lib/print-doc";
import { buildPdfFile, openWhatsapp, reportHtml, sharePdf, voucherHtml, logoSrc } from "@/lib/share";
import { shareFileToPhone } from "@/lib/share-file";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { VoucherEditDialog } from "@/components/app/VoucherEditDialog";
import { PeriodDetail, newPeriod, periodLabel, periodWindow, type PeriodState } from "@/components/app/PeriodPicker";
import { PaymentsFilters, type PaySort, type Side } from "@/components/app/PaymentsFilters";
import { formatDateTime, moneyWithCurrency, round2, currencyOf } from "@/lib/format";
import { PageHeader, EmptyState } from "@/components/app/PageHeader";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchBox } from "@/components/app/SearchBox";
import { Button } from "@/components/ui/button";
import type { Payment } from "@/lib/types";
import { assignVoucherNumbers, voucherNumberOf } from "@/lib/voucher-numbers";
import { activeCompanyId, voucherCompanyId } from "@/lib/scope";

import { t } from "@/lib/i18n";
import { isLocalOnly } from "@/lib/local-only";
import { useBranchView } from "@/lib/branch-view";
import { filterByBranch } from "@/lib/branch-scope";
import { BranchLine } from "@/components/app/BranchScope";
import { settleWithin } from "@/lib/prefetch";


export const Route = createFileRoute("/_authenticated/payments")({
  validateSearch: (s: Record<string, unknown>): { side?: "in" | "out" | undefined; focus?: string | undefined; from?: string | undefined; to?: string | undefined } => ({
    side: s["side"] === "in" || s["side"] === "out" ? s["side"] : undefined,
    // A tap in the activity log lands here with the voucher it wants opened.
    focus: typeof s["focus"] === "string" ? (s["focus"] as string) : undefined,
    // A card on the reports screen carries its period with it: every voucher card was opening the
    // current month whatever the report was on (مراجعة ١٩ ديسمبر ٢٠٢٦).
    from: /^\d{4}-\d{2}-\d{2}$/.test(String(s["from"] ?? "")) ? (s["from"] as string) : undefined,
    to: /^\d{4}-\d{2}-\d{2}$/.test(String(s["to"] ?? "")) ? (s["to"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "السندات والمدفوعات — المندوب" },
      { name: "description", content: "كل سندات القبض والصرف: من دفع، وكام، وبأي طريقة، وإمتى." },
      { property: "og:title", content: "السندات والمدفوعات — المندوب" },
      { property: "og:description", content: "سندات القبض والصرف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context: { queryClient: qc } }) =>
    // **السندات (٣٬٩٢٣) ما بتمنعش رسم الشاشة** (٢٧ ديسمبر ٢٠٢٦): الـloader كان بيستنى القايمة كلها
    // قبل أول رسم، فشاشة السندات كانت أبطأ شاشة — وهي اللي بيعمل منها مينا السند. القايمة توصل بعد
    // الرسم، والزرارين («سند قبض» · «سند صرف») شغالين من أول لحظة.
    settleWithin([qc.ensureQueryData(partiesQuery("customers")), qc.ensureQueryData(partiesQuery("suppliers")), qc.ensureQueryData(settingsQuery())]),
  /**
   * **الشاشة ما تبقاش فاضية وهي بتحمّل** (٢٣ ديسمبر ٢٠٢٦): المسار ده بيستنى `settleWithin` قبل ما
   * يرسم، ومكانش ليه شاشة انتظار — فاللي يفتح «السندات» على نت بطيء كان يشوف صفحة بيضا لحد ما
   * البيانات توصل. الهيكل العظمي بيقول إن الشاشة بتيجي، ومش بيمنع الدخول.
   */
  pendingComponent: PendingScreen,
  component: PaymentsPage,
});

/**
 * One card per voucher: a collection split across methods is several payment rows sharing a
 * group_id, and it is one receipt. The parts are sorted oldest first and the total is the sum of
 * the parts, so nothing is counted twice.
 */
function groupVouchers(rows: Payment[]) {
  const map = new Map<string, Payment[]>();
  for (const p of rows) {
    const key = p.group_id ? `g:${p.group_id}` : `p:${p.id}`;
    const found = map.get(key);
    if (found) found.push(p);
    else map.set(key, [p]);
  }
  return [...map.values()].map((parts) => {
    parts.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    return { parts, view: voucherView(parts) };
  });
}

/** One voucher's paper: its parts summed into one amount, with each method named. */
const voucherView = (parts: Payment[]): Payment => {
  if (parts.length < 2) return parts[0]!;
  const first = parts[0]!;
  const methods = [...new Set(parts.map((p) => p.method).filter((m): m is string => !!m))];
  return {
    ...first,
    amount: round2(parts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)),
    method: methods.join(" + ") || null,
    reference: null,
  };
};

/** السند زي ما بيطلع على الورق، ومعاه رقمه عشان الورق ما يطلعش من غير رقم. */
function withNumber(parts: Payment[], number?: string | null): Payment {
  const view = voucherView(parts);
  return { ...view, voucher_no: number ?? view.voucher_no ?? null };
}

/** The parts as the printed voucher needs them, so the paper shows the breakdown. */
const paperParts = (parts: Payment[]) =>
  parts.length > 1 ? parts.map((p) => ({ method: p.method ?? null, amount: Number(p.amount) || 0, reference: p.reference ?? null })) : undefined;

/**
 * البوابة: صلاحية «التحصيلات» مقفولة على الدور ده؟ الشاشة تقول «مش متاح لك» بدل ما تفتح فاضية.
 * السندات هي نفسها التحصيلات اللي المالك بيقفلها من شاشة الصلاحيات — مفيش مفتاح جديد (١٩ ديسمبر ٢٠٢٦).
 */
function PaymentsPage() {
  const denied = useDenied("collections", "سندات القبض والصرف");
  if (denied) return denied;
  return <PaymentsPageBody />;
}

function PaymentsPageBody() {
  const { side: sideParam, from: fromParam, to: toParam } = Route.useSearch();
  // Vouchers still on the device are vouchers: the list and every balance read them too.
  const allPayments = usePaymentsWithPending();
  const branchView = useBranchView();
  const payments = useMemo(() => filterByBranch(allPayments, branchView), [allPayments, branchView]);
  /** قايمة الشركة والسجل عشان السند يقرا نفس مستندات الكشف (عيب ٣٦١). */
  const companyInvoices = useQuery({ ...invoicesQuery(), enabled: false }).data ?? null;
  const queue = usePendingQueue();
  const writes = usePendingWrites();
  const pendingPayments = usePendingPayments();
  const syncMap = usePaymentSyncMap();
  const paymentsMissing = useNotLoaded("payments");
  /**
   * **نفس قايمة شاشة العملاء بالحرف** (٢٣ ديسمبر ٢٠٢٦، ٣١٧): المودال كان بيقرا الجداول الرسمية
   * (`partiesQuery`) لوحدها، والقايمة على الجهاز المحلي فاضية — فجهاز فيه عميل واحد («معروض ١ من ١»
   * في شاشة العملاء) كان بيقول «مفيش أسماء محفوظة على الجهاز بعد» ومستحيل تعمل سند قبض.
   * الشاشة بتقرا `usePartiesWithPending` — نفس اللي `/parties` بتقرا بيه (الجدول + الطابور + الأطراف
   * المستخرجة من المستندات).
   */
  const customersRaw = usePartiesWithPending("customers");
  const suppliersRaw = usePartiesWithPending("suppliers");
  /**
   * **نفس مصدر شاشة العملاء** (٢٣ ديسمبر ٢٠٢٦، ٢٩٩): المودال كان بيقرا القايمة الرسمية لوحدها، وهي
   * فاضية على جهاز محلي — فكان بيقول «مفيش أسماء محفوظة» وفيه عميلين عليهم أرصدة. لو القايمة فاضية
   * بنستخرج الأطراف من فواتير الجهاز بنفس دالة `/parties`.
   */
  // **الطابور فوق الجداول** (٢٣ ديسمبر ٢٠٢٦، ٢٩٩): الفواتير على الجهاز في الطابور، وقراءة الجداول
  // لوحدها بتطلع فاضية — فالمودال يقول «مفيش أسماء محفوظة» وفيه عميل برصيد.
  /**
   * **القايمة الكاملة بتتحمّل في الوضع المحلي بس** (٢٨ ديسمبر ٢٠٢٦): `localInvoicesForPicker` بتُستخدم
   * في سطر واحد جوّه `isLocalOnly()`، وكانت بتتحمّل على كل جهاز — ~٦ كيلو للفاتورة × ١٠٬٨٣٠ فاتورة
   * في الرام عشان ميزة مش شغالة على جهازه. مفيش رقم بيتغيّر: نفس الشرط اللي كان بيحكم الاستخدام.
   */
  const localInvoicesForPicker = useReadAll<Invoice>("invoices", { enabled: isLocalOnly() });
  const { data: allInvoicesForPicker } = useQuery({ ...invoicesQuery(), enabled: !isLocalOnly() });
  const customers = useMemo(
    () =>
      customersRaw.length > 0
        ? customersRaw
        : partiesFromInvoices((isLocalOnly() ? localInvoicesForPicker : (allInvoicesForPicker ?? [])) as Invoice[], "customer"),
    [customersRaw, allInvoicesForPicker, localInvoicesForPicker],
  );
  const suppliers = useMemo(
    () =>
      suppliersRaw.length > 0
        ? suppliersRaw
        : partiesFromInvoices((isLocalOnly() ? localInvoicesForPicker : (allInvoicesForPicker ?? [])) as Invoice[], "supplier"),
    [suppliersRaw, allInvoicesForPicker, localInvoicesForPicker],
  );
  const { data: settings } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  // This month until he picks another day, week, month or two dates. Everything is on the device, so it works offline.
  const [period, setPeriod] = useState<PeriodState>(() =>
    fromParam && toParam ? { ...newPeriod("range"), kind: "range", from: fromParam, to: toParam } : newPeriod("month"),
  );
  const [editing, setEditing] = useState<Payment | null>(null);
  const [toDelete, setToDelete] = useState<Payment | null>(null);
  const [side, setSide] = useState<Side>(sideParam ?? "all");
  const [sort, setSort] = useState<PaySort>("newest");
  const [search, setSearch] = useState("");
  const [sharing, setSharing] = useState<string | null>(null);
  /**
   * **«مش عارف اعمل سند قبض»** (٢٠ ديسمبر ٢٠٢٦، مينا). الشاشة اللي اسمها «السندات» كانت قايمة
   * للقراءة بس: مفيش فيها زرار واحد يعمل سند. الزرارين دول بيفتحوا اختيار الطرف، وبعدها نفس نافذة
   * السند اللي في كشف الحساب (`?pay=1`).
   */
  const [picker, setPicker] = useState<null | "customers" | "suppliers">(null);
  const [pickSearch, setPickSearch] = useState("");
  // A link from a report names the side it counted.
  useEffect(() => {
    if (sideParam) setSide(sideParam);
  }, [sideParam]);

  // Coming from the activity log: open that voucher, whatever period the screen is showing.
  const { focus } = Route.useSearch();
  useEffect(() => {
    if (!focus) return;
    const found = payments.find((p) => p.id === focus);
    if (found) setEditing(found);
  }, [focus, payments]);

  const s = search.trim().toLowerCase();
  const win = periodWindow(period);
  // The period decides what the two cards add up; the side toggle and the search box only decide
  // which rows are listed. Adding up the filtered list made «صرف للموردين» read 0.00 while the
  // screen was on «قبض», and made typing a name shrink a total that is printed as the period's.
  const periodRows = useMemo(() => {
    const from = win ? dayStart(win.from).getTime() : -Infinity;
    const to = win ? dayStart(win.to).getTime() + 86_400_000 - 1 : Infinity;
    return payments.filter((p) => {
      const at = new Date(p.created_at).getTime();
      return at >= from && at <= to;
    });
  }, [payments, win?.from, win?.to]);
  const list = useMemo(() => {
    const rows = periodRows.filter((p) => {
      // In and out are the direction the money moved, not the party type: a refund to a customer
      // is money out, and it belongs on that side of the screen.
      if (side !== "all" && directionOf(p) !== side) return false;
      if (!s) return true;
      return [p.party_name, p.method, p.reference, p.notes, String(p.amount), moneyWithCurrency(Number(p.amount), settings), formatDateTime(p.created_at)]
        .join(" ")
        .toLowerCase()
        .includes(s);
    });
    const sorted = [...rows];
    if (sort === "oldest") sorted.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    else if (sort === "amountDesc") sorted.sort((a, b) => Number(b.amount) - Number(a.amount));
    else if (sort === "amountAsc") sorted.sort((a, b) => Number(a.amount) - Number(b.amount));
    else sorted.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
    return sorted;
  }, [periodRows, side, s, sort]);

  // One card per voucher. A split collection is one receipt here too: the parts that make it, the
  // total they add up to, and which of them are still on the phone. The totals below still read the
  // parts, so nothing is counted twice.
  const vouchers = useMemo(() => groupVouchers(list), [list]);
  // The paper is the period, not the view: it carries every voucher of the period with the two
  // totals that go with them, so the sheet a rep hands over always adds up on its own.
  const paperVouchers = useMemo(() => groupVouchers(periodRows), [periodRows]);
  /**
   * **رقم السند** (عيب ٣٣٥، ٢٤ ديسمبر ٢٠٢٦): السند كان بيطلع من غير رقم. الرقم بيتولّد على الجهاز
   * مرة واحدة ويثبت في خزنته (`voucher-numbers.ts`)، وبيتحسب على **كل** سندات الشركة مش الشهر اللي
   * على الشاشة، عشان سند الشهر اللي فات ياخد رقمه بالتاريخ مش رقم جديد كل ما نفتح فترة.
   */
  const companyId = voucherCompanyId();
  const voucherNumbers = useMemo(() => assignVoucherNumbers(companyId, allPayments), [companyId, allPayments]);
  const onPhone = useMemo(() => new Set(pendingPayments.map((p) => p.id)), [pendingPayments]);

  // **الفلوس الداخلة والخارجة بإشارة المبلغ مش بالاتجاه لوحده**: سند إرجاع كاش مرتجع بيتسجل بمبلغ
  // سالب واتجاه `in` (`20261212120000:186`)، فكان بيتحسب «قبض» — تحصيل ١٠٬٠٠٠ وإرجاع ١٬١٤٠ كان
  // يطلع «قبض ٨٬٨٦٠ · صرف ٠»، والكشف بيقول «سند صرف» (١٨ ديسمبر ٢٠٢٦).
  const moneyIn = (p: Payment) => (directionOf(p) === "in" ? 1 : -1) * (Number(p.amount) || 0);
  /**
   * «قبض من العملاء» فلوس العملاء بس، و«صرف للموردين» فلوس الموردين بس.
   *
   * الكارتين كانوا بيجمعوا **كل** الفلوس الداخلة والخارجة: سند مرتجع من مورد (فلوس داخلة من مورد)
   * كان بيتحسب «قبض من العملاء» — ٣٣٠ مقابل ٢٥٠ على المراجعة (١٩ ديسمبر ٢٠٢٦). الفلوس الراجعة
   * بتقال في سطرها بدل ما تتخبى جوّا رقم اسمه حاجة تانية.
   */
  const sum = (rows: Payment[]) => round2(rows.reduce((s, p) => s + Math.abs(moneyIn(p)), 0));
  const inTotal = sum(periodRows.filter((p) => p.party_type === "customer" && moneyIn(p) > 0));
  const outTotal = sum(periodRows.filter((p) => p.party_type === "supplier" && moneyIn(p) < 0));
  const fromSuppliers = sum(periodRows.filter((p) => p.party_type === "supplier" && moneyIn(p) > 0));
  const toCustomers = sum(periodRows.filter((p) => p.party_type === "customer" && moneyIn(p) < 0));

  // نفس القاعدة على التسمية: المبلغ السالب داخل = فلوس خرجت، يعني «سند صرف».
  const typeLabel = (p: Payment) => (moneyIn(p) >= 0 ? t("سند قبض") : t("سند صرف"));

  // The account figures on a voucher are that party's own rows, exactly the ones the statement
  // screen reads: the company-wide list on the device can be empty or half-downloaded, and a
  // balance built from it printed a number no other screen showed. When the rows are not here,
  // the paper leaves the account block off instead of printing a figure nobody computed.
  const voucherBalance = async (parts: Payment[]): Promise<number | null> => {
    const p = parts[0]!;
    const party = (p.party_type === "customer" ? customers : suppliers).find((x) => x.id === p.party_id);
    if (!party || !p.party_id) return null;
    if (isNotLoaded("invoices") || isNotLoaded("payments")) return null;
    const [ownInvoices, ownPayments] = await Promise.all([qc.ensureQueryData(partyInvoicesQuery(p.party_id)), qc.ensureQueryData(partyPaymentsQuery(p.party_id))]);
    if (isNotLoaded("invoices") || isNotLoaded("payments")) return null;
    /**
     * **نفس مستندات الكشف بالحرف** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦١).
     *
     * سند `RC-00002` طبع «قبل ٥٠٨ · بعد ٤٩٨» وكشف نفس العميل «٥٢٨ ← ٥١٨» — فرق ٢٠ بالظبط،
     * وهو مرتجع البيع `00003`. السند كان بيقرا صفوف الطرف من السيرفر + الطابور بس، والكشف بيقرا
     * `statementInvoicesFor` (صفوف الطرف **وقايمة الشركة**) ثم `applyQueuedInvoiceWrites` — فالمرتجع
     * اللي في القايمة الكبيرة كان موجود في الكشف وغايب عن الورق. رقمين لنفس الحساب لازم يخرجوا من
     * نفس الدالة، وإلا يختلفوا.
     */
    const invoices = applyQueuedInvoiceWrites(
      statementInvoicesFor(ownInvoices, companyInvoices, p.party_id),
      queue,
      writes,
    ).filter((i) => i.party_id === p.party_id);
    /**
     * **سند واحد = صف واحد** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦١ على vc248): السند `RC-00003` طبع «قبل ٤٨٨»
     * والكشف «٥١٨» — فرق ٣٠ = مجموع السندين اللي قبله. السند كان بيجمع سندات الطرف من السيرفر
     * والطابور، ونفس السند موجود في الاتنين بمعرّفين (معرّف الجهاز ومعرّف السيرفر) — فكل سند قديم
     * بيتخصم مرتين. الفلترة هنا بالمعرّف **وبصمة السند** (الطرف + المبلغ + التاريخ + المرجع).
     */
    const receipts = uniqueVouchers([...pendingPayments.filter((x) => x.party_id === p.party_id), ...ownPayments]);
    // The statement keeps one row per voucher; it is keyed by whichever part came first there, so
    // any part of this voucher finds the same closing balance.
    for (const part of parts) {
      const after = voucherBalanceAfter(party, invoices, receipts, p.party_type, part.id);
      if (after !== null) return after;
    }
    return null;
  };

  const printVoucher = async (parts: Payment[]) => {
    try {
      const p = parts[0]!;
      const party = (p.party_type === "customer" ? customers : suppliers).find((x) => x.id === p.party_id);
      const balanceAfter = await voucherBalance(parts);
      await printDoc(voucherHtml(settings, withNumber(parts, voucherNumberOf(voucherNumbers, p.id)), p.party_name || party?.name || t("بدون عميل"), balanceAfter, paperParts(parts)));
    } catch {
      toast.error(t("تعذر تجهيز السند للطباعة — جرّب تاني"));
    }
  };

  // One voucher as a PDF through the phone's own share sheet: WhatsApp or any app, any contact.
  // The paper is the same voucherHtml the printer gets, so the file matches what he already sends.
  /**
   * **السند بيتبعت كمرفق** (٢٦ ديسمبر ٢٠٢٦). القياس على vc370: «مشاركة السند» بتنزّل ملف واحد،
   * ومفيش مسار بيوصّل الملف لواتساب — الرسالة بتوصل فاضية من المرفق. الاتنين بقوا على
   * `shareFileToPhone`: جسر التطبيق في الـAPK، وقايمة المشاركة بالملف في المتصفح، وتنزيل + رسالة
   * صريحة لو الجهاز مش بيدعم مشاركة ملفات.
   */
  const voucherPdf = async (parts: Payment[]) => {
    const p = parts[0]!;
    const party = (p.party_type === "customer" ? customers : suppliers).find((x) => x.id === p.party_id);
    const name = p.party_name || party?.name || t("بدون عميل");
    const balanceAfter = await voucherBalance(parts);
    return buildPdfFile(
      voucherHtml(settings, withNumber(parts, voucherNumberOf(voucherNumbers, p.id)), name, balanceAfter, paperParts(parts)),
      `${directionOf(p) === "in" ? t("سند قبض") : t("سند صرف")}-${name}.pdf`,
    );
  };

  const shareVoucher = async (parts: Payment[]) => {
    const p = parts[0]!;
    setSharing(p.id);
    try {
      const result = await shareFileToPhone(await voucherPdf(parts));
      if (result === "downloaded") toast.success(t("تم تنزيل الملف"));
      else if (result === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (result === "failed") toast.error(t("تعذر فتح المشاركة — جرّب تاني"));
    } catch {
      toast.error(t("تعذر تجهيز السند للمشاركة — جرّب تاني"));
    } finally {
      setSharing(null);
    }
  };

  /** نفس السند، بس للمحادثة: الملف نفسه هو اللي بيتبعت مش نص بس. */
  const whatsappVoucher = async (parts: Payment[]) => {
    const p = parts[0]!;
    setSharing(p.id);
    try {
      const result = await shareFileToPhone(await voucherPdf(parts));
      if (result === "shared") toast.success(t("اختار واتساب من قائمة المشاركة"));
      else if (result === "downloaded") toast(t("الملف اتحمّل على الجهاز — لازم تبعته بإيدك في المحادثة"), { duration: 30_000 });
      else if (result === "failed") toast.error(t("تعذر فتح المشاركة — جرّب تاني"));
    } catch {
      toast.error(t("تعذر تجهيز السند للمشاركة — جرّب تاني"));
    } finally {
      setSharing(null);
    }
  };

  const removePayment = async (p: Payment) => {
    try {
      const outcome = await writeOrQueue({ op: "payment_delete", args: { id: p.id } });
      /**
       * **الحذف بالمعرّف على القاعدة كمان** (٢٨ ديسمبر ٢٠٢٦): السند كان بيتشال من القايمة على السيرفر
       * والجهاز يفضل شايفه، لأن القاعدة ما كانتش بتعرف مين اتشال غير بقص القايمة — والقص هو اللي
       * مسح سندات حقيقية. بقى المعرّف بيتسجّل والقاعدة تشيله هو بس.
       */
      notePaymentDeleted(storedUserId() ?? "", p.id);
      qc.setQueryData<Payment[]>(["payments"], (rows) => rows?.filter((x) => x.id !== p.id));
      // **الحذف في الطابور بيمشي على نفس مسار الحفظ** (٢٥ ديسمبر ٢٠٢٦، vc281): كان بيتخطّى
      // التحديث لما الحذف يتخزّن على الجهاز (`outcome === "queued"`)، فعدّاد المستندات في تذييل
      // شاشة العملاء فضل «٤ سند» بعد ما السند اتشال والرصيد رجع — والعدّاد بيقرا من الجهاز،
      // والجهاز اتغيّر. الأرقام بتتحدّث في الحالتين.
      void qc.invalidateQueries({ queryKey: ["payments"] });
      refreshAfterMoneyChange(qc);
      toast.success(outcome === "queued" ? t("اتحفظ على الجهاز وبيتبعت لوحده") : t("تم حذف السند"));
    } catch (e) {
      toast.error(e instanceof NotAllowedError ? t("مش مسموح بحذف السند ده — كلّم صاحب الحساب") : t("تعذر حذف السند"));
    }
  };

  const listLine = (p: Payment) => `${typeLabel(p)} • ${p.party_name || (p.party_type === "customer" ? t("عميل") : t("مورد"))}${p.method ? ` • ${p.method}` : ""} • ${formatDateTime(p.created_at)}`;
  const listPages = () => {
    const per = 40;
    const rows = paperVouchers.map(({ view }) => [listLine(view), `${moneyIn(view) >= 0 ? "+" : "−"}${moneyWithCurrency(Math.abs(Number(view.amount) || 0), settings)}`] as [string, string]);
    const totals: Array<[string, string]> = [
      [t("قبض من العملاء"), moneyWithCurrency(inTotal, settings)],
      [t("صرف للموردين"), moneyWithCurrency(outTotal, settings)],
      ...(fromSuppliers > 0 ? [[t("مرتجع من موردين"), moneyWithCurrency(fromSuppliers, settings)] as [string, string]] : []),
      ...(toCustomers > 0 ? [[t("مرتجع لعملاء"), moneyWithCurrency(toCustomers, settings)] as [string, string]] : []),
    ];
    const chunks = Math.max(1, Math.ceil(rows.length / per));
    return Array.from({ length: chunks }, (_, i) => {
      const part = rows.slice(i * per, (i + 1) * per);
      return reportHtml(shopName(settings), `${t("السندات")} — ${periodLabel(period)}${chunks > 1 ? ` (${i + 1}/${chunks})` : ""}`, i === chunks - 1 ? part.concat(totals) : part, currencyOf(settings), logoSrc(settings.logo_path), [settings.phone, settings.address].filter(Boolean).join(" — "), [settings.rep_name, settings.rep_phone].filter(Boolean).join(" "));
    });
  };
  const listText = () =>
    `${t("السندات")}: ${periodLabel(period)}\n------------------------\n` +
    paperVouchers.map(({ view }) => `${listLine(view)}: ${moneyWithCurrency(Number(view.amount), settings)}`).join("\n") +
    `\n------------------------\n${t("قبض من العملاء")}: ${moneyWithCurrency(inTotal, settings)}\n${t("صرف للموردين")}: ${moneyWithCurrency(outTotal, settings)}` +
    (fromSuppliers > 0 ? `\n${t("مرتجع من موردين")}: ${moneyWithCurrency(fromSuppliers, settings)}` : "") +
    (toCustomers > 0 ? `\n${t("مرتجع لعملاء")}: ${moneyWithCurrency(toCustomers, settings)}` : "");

  const row = (p: Payment, parts: Payment[] = [p]) => {
    const split = parts.length > 1;
    const waiting = parts.filter((x) => onPhone.has(x.id)).length;
    const body = (
      <>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">
            {p.party_name || (p.party_id ? (p.party_type === "customer" ? t("عميل") : t("مورد")) : t("بدون عميل"))}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {directionOf(p) === "in" ? t("سند قبض") : t("سند صرف")}
            {voucherNumberOf(voucherNumbers, p.id) ? ` ${voucherNumberOf(voucherNumbers, p.id)}` : ""}
            {p.method ? ` • ${p.method}` : ""}
            {p.reference ? ` • ${p.reference}` : ""}
            {" • "}
            {formatDateTime(p.created_at)}
          </p>
          {p.notes ? <p className="truncate text-[11px] text-muted-foreground">{p.notes}</p> : null}
          {/* A voucher with no party is money that moved but lands on nobody's balance. Saying so on
              the row is the only way the total here and the customer's statement stop disagreeing
              without him knowing why. */}
          {p.party_id ? null : (
            <p className="mt-0.5 text-[11px] font-semibold text-warning-deep">
              {t("السند ده مش مربوط بعميل — المبلغ مش محسوب على رصيد حد")}
            </p>
          )}
          {split ? (
            <div className="mt-1.5 space-y-0.5 rounded-md bg-secondary/60 px-2 py-1">
              {parts.map((part) => (
                <div key={part.id} className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">
                    {part.method ? t(part.method) : t("بدون طريقة")}
                    {part.reference ? ` • ${part.reference}` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums"><Money value={Number(part.amount) || 0} settings={settings} /></span>
                </div>
              ))}
            </div>
          ) : null}
          {split ? (
            <p className="mt-1 text-[11px] text-primary">
              {p.party_type === "customer" ? t("تعديل السند كله من كشف حساب العميل") : t("تعديل السند كله من كشف حساب المورد")}
            </p>
          ) : null}
          {/* المزامنة فشلت: السند موجود ومحسوب، وبيتعلم «مش مترفع» بسببه — مفيش سند بيختفي. */}
          {syncMap[p.id]?.sync === "refused" ? (
            <p className="mt-1 text-[11px] font-semibold text-destructive-deep">
              {t("مش مترفع — {why}", { why: syncMap[p.id]?.error || t("السيرفر رفضه") })}
            </p>
          ) : null}
          {waiting > 0 ? (
            <p className={`mt-1 text-[11px] font-semibold ${waiting === parts.length ? "text-muted-foreground" : "text-warning-deep"}`}>
              {waiting === parts.length
                ? isLocalOnly()
                  ? t("محفوظ على الموبايل")
                  : t("لسه على الموبايل — هيتبعت لوحده")
                : t("ناقص — {n} من {m} لسه على الموبايل", { n: waiting, m: parts.length })}
            </p>
          ) : null}
        </div>
        <span className={`font-bold ${split ? "self-start text-end" : ""} ${p.party_type === "customer" ? "text-success" : "text-info"}`}>
          <Money value={Number(p.amount)} settings={settings} />
          {split ? <span className="block text-[10px] font-normal text-muted-foreground">{t("إجمالي السند")}</span> : null}
        </span>
      </>
    );
    const actions = (
      <div className="-mt-1 flex items-center justify-end gap-3 px-3.5 pb-2.5">
        <button type="button" aria-label={t("طباعة السند")} className="p-1 text-primary" onClick={() => void printVoucher(parts)}><Printer className="size-4" /></button>
        <button
          type="button"
          aria-label={t("مشاركة السند")}
          className="p-1 text-primary disabled:opacity-50"
          disabled={sharing === p.id}
          onClick={() => void shareVoucher(parts)}
        >
          <Share2 className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t("السند على واتساب")}
          className="p-1 text-primary disabled:opacity-50"
          disabled={sharing === p.id}
          onClick={() => void whatsappVoucher(parts)}
        >
          <MessageCircle className="size-4" />
        </button>
        {split ? null : (
          <>
            <button type="button" aria-label={t("تعديل السند")} className="p-1 text-primary" onClick={() => setEditing(p)}><Pencil className="size-4" /></button>
            <button type="button" aria-label={t("حذف السند")} className="p-1 text-destructive-deep" onClick={() => setToDelete(p)}><Trash2 className="size-4" /></button>
          </>
        )}
      </div>
    );
    const wrap = "rounded-xl border border-border bg-card shadow-card";
    const inner = "flex items-center gap-3 p-3.5";
    return (
      <div key={p.id} className={wrap}>
        {p.party_id ? (
          <Link to="/statement/$kind/$id" params={{ kind: p.party_type === "customer" ? "customers" : "suppliers", id: p.party_id }} className={inner}>{body}</Link>
        ) : (
          <div className={inner}>{body}</div>
        )}
        {actions}
      </div>
    );
  };

  return (
    <div>
      <PageHeader back title={t("السندات والمدفوعات")} />
      <BranchLine view={branchView} />
      {/* **شكل واحد لنفس النوع** (٢٦ ديسمبر ٢٠٢٦): الزرارين دول نفس الحاجة (إنشاء سند)، وكان واحد
          أخضر مليان والتاني أبيض بحدود — فبيتقروا كأنهم مش نفس المستوى. الاتنين بقوا بنفس الشكل،
          والفرق بينهم في النص والأيقونة بس. */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <Button className="h-11 w-full gap-1.5" onClick={() => { setPickSearch(""); setPicker("customers"); }}>
          <HandCoins className="size-4" /> {t("سند قبض")}
        </Button>
        <Button className="h-11 w-full gap-1.5" onClick={() => { setPickSearch(""); setPicker("suppliers"); }}>
          <HandCoins className="size-4" /> {t("سند صرف")}
        </Button>
      </div>
      {/*
        **صف فلاتر واحد** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧): كان تلات صفوف شرائح بارتفاعات وأشكال
        مختلفة (نوع السند · الفترة · الترتيب). بقى صف واحد بتلات اختيارات بنفس الشكل، وتفاصيل الفترة
        (الشهر/التواريخ) كارت تحته لوحده.
      */}
      <PaymentsFilters
        value={{ side, period, sort }}
        onChange={(next) => {
          setSide(next.side);
          setPeriod(next.period);
          setSort(next.sort);
        }}
      />
      <PeriodDetail value={period} onChange={setPeriod} />
      <div className="mt-2">
        <SearchBox value={search} onChange={setSearch} placeholder={t("بحث بالاسم أو المبلغ أو الطريقة...")} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("قبض من العملاء")}</p>
          <p className={`mt-1 text-base font-bold ${moneyTone(inTotal, "text-success")}`}>{paymentsMissing ? "—" : <Money value={inTotal} settings={settings} />}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3 text-center shadow-card">
          <p className="text-[11px] text-muted-foreground">{t("صرف للموردين")}</p>
          <p className="mt-1 text-base font-bold text-info">{paymentsMissing ? "—" : <Money value={outTotal} settings={settings} />}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t("{n} سند", { n: String(list.length) })}</p>
      {(fromSuppliers > 0 || toCustomers > 0) && (
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {fromSuppliers > 0 ? t("مرتجع من موردين {v}", { v: moneyWithCurrency(fromSuppliers, settings) }) : ""}
          {fromSuppliers > 0 && toCustomers > 0 ? " · " : ""}
          {toCustomers > 0 ? t("مرتجع لعملاء {v}", { v: moneyWithCurrency(toCustomers, settings) }) : ""}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <Button variant="outline" className="h-11 flex-1 gap-1" disabled={list.length === 0} onClick={() => void printDocPages(listPages())}><Printer className="size-4" /> {t("طباعة")}</Button>
        <Button variant="outline" className="h-11 flex-1 gap-1" disabled={list.length === 0} onClick={() => openWhatsapp(listText())}><MessageCircle className="size-4" /> {t("مشاركة")}</Button>
      </div>
      <div className="mt-2 space-y-2">
        {vouchers.map(({ view, parts }) => row(view, parts))}
        {list.length === 0 && (paymentsMissing ? <NotLoadedState what={t("السندات")} queryKey={["payments"]} /> : (
          /**
           * **«مفيش سندات» مش دايمًا معناها مفيش سندات** (٢٥ ديسمبر ٢٥ ديسمبر ٢٠٢٦): القايمة بتتفلتر
           * بالفترة والفرع، والعدّاد فوق بيعدّ الجهاز كله. بعد استرجاع نسخة قديمة كان العدّاد يقول
           * «٤ سند» والقايمة تقول «مفيش سندات بالفلتر ده» — والاتنين صح، والمستخدم يفهم إن السندات
           * ضاعت. لما يكون فيه سندات برّه الفترة المختارة، الشاشة بتقولها بالرقم بدل ما تنفي وجودها.
           */
          periodRows.length === 0 && payments.length > 0 ? (
            <EmptyState hint={t("وسّع الفترة من فوق عشان تشوفهم")}>
              {t("مفيش سند في الفترة المختارة — فيه {n} سند برّاها", { n: String(payments.length) })}
            </EmptyState>
          ) : (
            <EmptyState>{t("مفيش سندات بالفلتر ده")}</EmptyState>
          )
        ))}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <HandCoins className="size-4" /> {t("اضغط على اسم صاحب السند تفتح كشف حسابه.")}
        <ChevronLeft className="size-3.5 ltr:rotate-180" />
      </div>
      <VoucherEditDialog payment={editing} onClose={() => setEditing(null)} />
      {/* اختيار الطرف للسند الجديد: نفس الشاشتين اللي في البرنامج، والضغط يفتح كشفه بنافذة السند. */}
      <Dialog open={picker !== null} onOpenChange={(o) => !o && setPicker(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>
              {picker === "suppliers" ? t("سند صرف — اختار المورد") : t("سند قبض — اختار العميل")}
            </DialogTitle>
          </DialogHeader>
          <Input
            placeholder={t("بحث بالاسم")}
            value={pickSearch}
            onChange={(e) => setPickSearch(e.target.value)}
          />
          <div className="max-h-[50vh] space-y-1 overflow-y-auto">
            {(picker === "suppliers" ? suppliers : customers)
              .filter((p) => !pickSearch.trim() || p.name.toLowerCase().includes(pickSearch.trim().toLowerCase()))
              .slice(0, 50)
              .map((p) => (
                <Link
                  key={p.id}
                  to="/statement/$kind/$id"
                  params={{ kind: picker === "suppliers" ? "suppliers" : "customers", id: p.id }}
                  search={{ pay: true }}
                  className="block rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-secondary"
                  onClick={() => setPicker(null)}
                >
                  {p.name}
                </Link>
              ))}
            {(picker === "suppliers" ? suppliers : customers).length === 0 && (
              /**
               * **سند قبض على جهاز فيه صفر عملاء: خطوة واحدة، مش طريق مسدود** (٢٦ ديسمبر ٢٠٢٦).
               * الشاشة كانت بتقول «مفيش أسماء محفوظة على الجهاز بعد» وخلاص — مفيش زرار، ومفيش
               * كلام يقول إن الحل هو عميل جديد. دلوقتي بتقول السبب والخطوة اللي بعدها، والزرار
               * بيفتح شاشة العملاء **وفورم العميل مفتوح** (`?new=1`)، والسند يتحفظ على حسابه بعدها.
               */
              <div className="space-y-2 py-3 text-center">
                <p className="text-xs text-muted-foreground">
                  {picker === "suppliers"
                    ? t("مفيش موردين على الجهاز لسه — اعمل مورد الأول، وبعدها سند الصرف يتحفظ على حسابه.")
                    : t("مفيش عملاء على الجهاز لسه — اعمل عميل الأول، وبعدها سند القبض يتحفظ على حسابه.")}
                </p>
                <Button asChild size="sm" className="gap-1">
                  <Link
                    to="/parties"
                    search={{ kind: picker === "suppliers" ? "suppliers" : "customers", new: true }}
                    onClick={() => setPicker(null)}
                  >
                    <Plus /> {picker === "suppliers" ? t("أضف مورد") : t("أضف عميل")}
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("حذف السند")}
        description={toDelete ? t("حذف السند بمبلغ {v0}؟ رصيد الحساب هيتغير.", { v0: moneyWithCurrency(Number(toDelete.amount), settings) }) : ""}
        confirmLabel={t("حذف")}
        onConfirm={() => toDelete && removePayment(toDelete)}
      />
    </div>
  );
}
