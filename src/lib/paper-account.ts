import { invoiceBalance, type InvoiceBalance } from "@/lib/accounting";
import type { Invoice, PartyType, Payment } from "@/lib/types";

/** Everything the paper's account block needs, as the device has it. */
export interface PaperAccountSources {
  invoice: Invoice;
  partyType: PartyType;
  /**
   * The party's opening balance from his own row on the device. `null` when the list that holds that
   * row is not on the device at all: the opening balance is money, so it is never assumed to be zero.
   */
  openingBalance: number | null;
  /** This party's own invoices on the device. `null` when the device has nothing about this party. */
  invoices: Invoice[] | null;
  /** This party's own receipts and vouchers. `null` when the device has nothing about this party. */
  payments: Payment[] | null;
}

/**
 * The account block the paper carries: «الحساب السابق»، «الحساب الحالي»، «الباقي».
 *
 * `null` means the device cannot know it — the paper then says «الرصيد غير متاح» and the screen asks
 * before printing. That answer is kept for one case only: a party the device has nothing about.
 *
 * Two cases used to land there wrongly:
 *
 * 1. A customer typed on this invoice (no id yet, because a new customer is created when the invoice
 *    is saved). He has no history, so his account starts at zero and this invoice is its only
 *    movement — the sheet printed «الرصيد غير متاح» where «٠» was the whole truth.
 * 2. A customer the device knows, whose invoices and receipts are both on it, while the company-wide
 *    balance list was not. The balance is computable from the rows the device already holds; asking
 *    for a list the paper does not need is what left a hole in the sheet (Mena, 14 December 2026).
 */
/**
 * **الافتتاحي اللي على الجهاز ولسه ما اتبعتش** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٤٧): رصيد العميل الافتتاحي
 * بيتكتب في مخزن محلي (`pending-opening`) قبل ما ينزل في صف الطرف، والشاشات بتقراه
 * (`displayedBalance`) — والورق كان بياخد `p.opening_balance` الخام (صفر)، ففاتورة عميل افتتاحي ٥٠٠
 * كانت تطبع «الحساب السابق ٣٠» والكشف يقول ٥٣٠. رقم واحد: المحلي لو موجود، وإلا الصف.
 */
export function openingForPaper(
  rowOpening: number | string | null | undefined,
  pendingOpening: number | undefined,
): number {
  if (pendingOpening !== undefined && Number.isFinite(Number(pendingOpening))) return Number(pendingOpening);
  return Number(rowOpening) || 0;
}

export function paperAccountFor(sources: PaperAccountSources): InvoiceBalance | null {
  const { invoice } = sources;
  if (!invoice.party_id) {
    // A quick sale with no name at all has no account: the paper prints what is left of the invoice.
    if (!String(invoice.party_name ?? "").trim()) return null;
    // A customer typed on this invoice: nothing has happened to him yet.
    return invoiceBalance(invoice, 0, [], [], sources.partyType);
  }
  if (sources.openingBalance === null || sources.invoices === null || sources.payments === null) return null;
  return invoiceBalance(invoice, sources.openingBalance, sources.invoices, sources.payments, sources.partyType);
}

/**
 * هل الفواتير والسندات اللي الرقم بيتحسب منها موجودة على الجهاز؟
 *
 * `data ?? []` على قايمة مش محمّلة بيقرا «مفيش حركات» بدل «مش عارف»، وده اللي طلّع رصيد الورق
 * 18,934.76 بدل 1,000.02، وكارت «آجل مستحق» وجدول التحصيلات بيقعوا في نفس الحكاية لما يحسبوا
 * على الجهاز: صفر لكل طرف على شغل عمره شهور (14 ديسمبر 2026).
 */
export function moneyListsOnDevice(input: {
  invoicesLoaded: boolean;
  paymentsLoaded: boolean;
  invoicesData: unknown;
  paymentsData: unknown;
}): boolean {
  return (
    input.invoicesLoaded &&
    input.paymentsLoaded &&
    input.invoicesData !== undefined &&
    input.paymentsData !== undefined
  );
}

/**
 * The movement rows a statement may print, or none when the party's receipts were not read.
 *
 * A running balance per row is worked out from invoices **and** vouchers: print the rows with the
 * vouchers missing and every «الرصيد» column on the sheet is a number that is too high. When they are
 * missing the sheet carries «الرصيد غير متاح» and the screen offers the download, instead of a
 * statement the customer can add up and find wrong (14 December 2026).
 */
export function statementRowsForPrint<T>(rows: T[], paymentsKnown: boolean): T[] {
  return paymentsKnown ? rows : [];
}

/**
 * The receipts and vouchers the paper may use for this party, or `null` when the phone cannot say.
 *
 * The per-party read is the only one that survives a statement never opened before, and offline it
 * answers with an empty list. An empty list is not "he never paid": it is "we could not read him".
 * That `?? []` is exactly what printed 18,934.76 as «الحساب السابق» for محمود فؤاد while the
 * database said 1,000.02, because the paper summed invoices and dropped 57 vouchers (14 December 2026).
 *
 * So: his own rows when they answered with something, else the company-wide list the download fills
 * when it is on the device, else `null` — and the paper says «الرصيد غير متاح» instead of a number.
 */
export function paperPaymentsFor(
  ownRows: Payment[] | null | undefined,
  companyRows: Payment[] | null | undefined,
  companyOnDevice: boolean,
): Payment[] | null {
  // **الدمج بالـid مش «واحد أو التاني»**: السند اللي في الطابور (أو اللي لسه ما نزلش في قايمة
  // الطرف) كان بيتشال لما قايمة الطرف ترجّع أي صف — فورق «الحساب السابق» كان أقل من الكشف بمقدار
  // السند الجديد بالظبط (٥٠٠ مقابل ٥٠٠ مع سند ٢٠٠: ورق ٧٠٠ وقايمة ٥٠٠) (١٨ ديسمبر ٢٠٢٦).
  const own = ownRows ?? null;
  const company = companyOnDevice ? (companyRows ?? null) : null;
  if (!own || own.length === 0) return company;
  if (!company || company.length === 0) return own;
  /**
   * **النسخة الأحدث تكسب — نفس قاعدة الكشف** (٢٨ ديسمبر ٢٠٢٦): الكشف كان بياخد العامة، والورق بياخد
   * صفوف الطرف، فلما النسختين يختلفوا نفس السند بيطلع برقمين (١٢٣٬٣٧٨٫٠٠ في الكشف و١٢٤٬٤٦٢٫٣٦ في
   * الورق). القاعدة الموحدة: الأحدث `updated_at` بيكسب في الاتنين.
   */
  const stamp = (row: Payment): number => {
    const raw = (row as { updated_at?: string | null; created_at?: string | null }).updated_at ?? (row as { created_at?: string | null }).created_at;
    const at = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  const byId = new Map<string, Payment>();
  for (const row of own) if (row?.id) byId.set(row.id, row);
  for (const row of company) {
    if (!row?.id) continue;
    const seen = byId.get(row.id);
    if (!seen || stamp(row) > stamp(seen)) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/**
 * Do we know this party's rows, or are we guessing?
 *
 * Three ways to know: the party's own saved copy answered, the company-wide list the download fills
 * is on the device, or a local (unsent) invoice of his is here. One way to be unsure: the per-party
 * read came back empty AND the company list is not on the device. The second case is what put
 * «الرصيد غير متاح» on a customer whose invoices were sitting on the phone all along: the per-party
 * read is the only one that survives a statement never opened before, and offline it answers empty.
 */
export function partyRowsKnown(
  ownRows: number | undefined,
  ownMissing: boolean,
  rowsOnDevice: number,
): boolean {
  if (ownRows !== undefined && !ownMissing) return true;
  return rowsOnDevice > 0;
}

/** Which piece the phone is missing, so the screen can say it instead of a shrug. */
export type BalanceGap = "parties" | "payments" | "invoices";

/**
 * Why the account block cannot be worked out on this phone, or null when it can.
 *
 * «الرصيد غير متاح — حساب العميل مش محفوظ على الجهاز» was printed for three different causes, and one
 * of them was not even about the customer: a sale invoice asked for BOTH lists (customers and
 * suppliers), so a missing suppliers list killed the account block of a customer's invoice, and the
 * customer list is exactly what was still downloading on Mena's phone (14 December 2026, invoice
 * 10688). A sale needs the customer list; a purchase needs the supplier list; nothing else.
 */
export function balanceGapFor(args: {
  partyId: string | null | undefined;
  sideListReady: boolean;
  paymentsReady: boolean;
  invoicesKnown: boolean;
}): BalanceGap | null {
  if (!args.partyId) return null;
  if (!args.sideListReady) return "parties";
  if (!args.paymentsReady) return "payments";
  if (!args.invoicesKnown) return "invoices";
  return null;
}

/**
 * **سند واحد = صف واحد** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦١).
 *
 * السند بيقرا سندات الطرف من السيرفر ومن الطابور؛ ونفس السند ممكن يكون في الاتنين بمعرّفين مختلفين
 * (معرّف الجهاز ومعرّف السيرفر). النتيجة: كل سند قديم بيتخصم مرتين، فورق «قبل التحصيل» بيطلع أقل
 * من الكشف بمجموع السندات السابقة (٤٨٨ مقابل ٥١٨ في `RC-00003`).
 *
 * الفلترة بالمعرّف **وببصمة السند**: الطرف + المبلغ بالسنت + التاريخ + المرجع.
 */
export function uniqueVouchers<T extends { id?: string | null; party_id?: string | null; amount?: unknown; created_at?: string | null; reference?: string | null }>(
  rows: T[],
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const print = `${row?.party_id ?? ""}|${Math.round((Number(row?.amount) || 0) * 100)}|${row?.created_at ?? ""}|${row?.reference ?? ""}`;
    const id = row?.id ? String(row.id) : "";
    if ((id && seen.has(id)) || seen.has(print)) continue;
    if (id) seen.add(id);
    seen.add(print);
    out.push(row);
  }
  return out;
}
