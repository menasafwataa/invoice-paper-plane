import { savedCopyProvablyCurrent, servedSavedAt } from "./offline-cache";
import { isLocalOnly } from "./local-only";
import type { Cheque, Invoice, InvoiceItem, InvoiceType, PartyKind, Payment, PartyType, PaymentDirection, Product, Expense } from "./types";
import { INVOICE_TYPE_LABELS } from "./types";
import { serverIdOf } from "./sync-id-map";
import { allocatePaidToInvoices } from "./paid-allocation";

import { t } from "./i18n";
import { formatDate, invoiceNo, round2 } from "./format";
import { numberTail } from "./invoice-order";
import { paymentSideOf } from "./balance-keys";
import { lineTotal } from "./line-total";
import { isTaxLine } from "./tax";
import { addDays, cairoDay, cairoInstant, cairoMonth, firstOfMonth, lastOfMonth, weekdayOf } from "./cairo-time";

/** Which way a voucher moves money for this party when nobody chose: the party's normal one. */
export function normalDirection(partyType: PartyType): PaymentDirection {
  return partyType === "customer" ? "in" : "out";
}

/** The direction a stored voucher carries, with the party type answering for the older rows. */
export function directionOf(p: Pick<Payment, "party_type" | "direction">): PaymentDirection {
  return p.direction ?? normalDirection(p.party_type);
}

/**
 * A voucher's signed effect on the party balance: the same number the database's generated
 * balance_effect column holds. Negative in the party's normal direction, positive in the
 * opposite one, so a refund adds to the balance instead of taking from it.
 *
 * A row with no direction was written before vouchers had one. It means the normal direction,
 * and its effect is then exactly the `- amount` this file used for every voucher, so nothing
 * that was on the phone before this change moves by a piastre.
 */
/**
 * The direction word for a party total, in place of a minus sign.
 *
 * «إجمالي حسابات العملاء: -1,000» makes the shop owner ask why it is negative; the truth is a
 * direction, not a negative amount. The word says which way - customers with a negative total are
 * owed by the shop («لهم»), a supplier total above zero is owed to the supplier («علينا») - and a
 * zero total says nothing at all, just «0 ج.م».
 */
export type TotalKind = "customer" | "supplier";

export function totalSideWord(amount: number, kind: TotalKind): string {
  const v = Number(amount) || 0;
  if (Math.abs(v) < 0.004) return "";
  if (kind === "customer") return v < 0 ? "لهم" : "لنا";
  return v > 0 ? "علينا" : "لنا";
}

/**
 * The colour a party balance carries. Zero is not money in hand: it gets the quiet grey, not the
 * green that says there is something to collect.
 */
export type ToneKind = "customer" | "supplier" | "rep";

/**
 * One colour rule for a money balance: zero is grey in every screen, because zero is not money in
 * hand and it is not a warning. Only a real direction gets a colour.
 */
export function balanceTone(balance: number, kind: ToneKind = "customer"): string {
  const v = Number(balance) || 0;
  if (Math.abs(v) < 0.004) return "text-tone-zero";
  if (kind === "rep") return v > 0 ? "text-primary" : "text-destructive";
  return v > 0 ? "text-tone-owed" : "text-tone-credit";
}

export function partyBalanceTone(balance: number, kind: TotalKind): string {
  return balanceTone(balance, kind);
}

/**
 * A custody balance as words: «معاه 500» while the rep holds the shop's cash, «مستحق له 200» when
 * he has spent more than he holds. Zero says nothing - there is no direction to name.
 */
export function custodySideWord(balance: number): string {
  const v = Number(balance) || 0;
  if (Math.abs(v) < 0.004) return "";
  return v > 0 ? "معاه" : "مستحق له";
}

/** Red only when the rep owes the shop money - that is the warning the owner needs to see. */
export function custodyTone(balance: number): string {
  return balanceTone(balance, "rep");
}

export function voucherEffect(
  partyType: PartyType,
  direction: PaymentDirection | null | undefined,
  amount: number,
): number {
  const value = Number(amount) || 0;
  return (direction ?? normalDirection(partyType)) === normalDirection(partyType) ? -value : value;
}

/**
 * The one place the credit rule lives, mirroring public.balance_after_vouchers() in the database.
 * Mena decided on 10 December 2026 that money paid past the debt stays on the account as the party's
 * credit, so a balance may go below zero and reads as credit in the party's favour.
 *
 * It stays one body on purpose: if he ever reverses the rule, this becomes
 * `return Math.max(balance, 0);` and every balance in the app follows, because every balance is
 * built on this call.
 */
export function balanceAfterVouchers(balance: number): number {
  return balance;
}

/** Stock direction: purchases and sale returns add stock; sales and purchase returns remove it. */
export function stockSign(type: InvoiceType): 1 | -1 {
  return type === "purchase" || type === "sale_return" ? 1 : -1;
}

/**
 * Party balance. Customer: what they owe us. Supplier: what we owe them.
 * Opening balance + unpaid part of their invoices − returns − payments.
 */
/**
 * **مستند واحد = حركة واحدة** (٢٠ ديسمبر ٢٠٢٦): القايمة اللي بتيجي من الجهاز فيها نسخة الطابور ونسخة
 * السيرفر لنفس المستند بمعرّفين مختلفين (المعرّف المحلي والسيرفر)، والاتنين كانوا بيتحسبوا في الرصيد:
 * مرتجع اتعدّل من ٥٠ لـ١٠٠ اتخصم ١٥٠، والحساب السابق طلع ٣٥٧٠ بدل ٣٦٢٠.
 *
 * المفتاح: النوع + رقم المستند (الفواتير والمرتجعات ليها أرقام؛ السندات لأ فبتفضل بالمعرّف). لو فيه
 * أكتر من نسخة بناخد اللي الشاشة بتعرضها (نفس معرّف المستند) وإلا الأحدث تعديلًا.
 */
/** مفتاح كل مستند له رقم، بمعرّفه — عشان النسخة المحلية تعرف تاخد مفتاح نسخة السيرفر. */
function numberedKeysById(invoices: Invoice[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const inv of invoices ?? []) {
    if (!inv?.id) continue;
    const number = inv.number == null ? "" : String(inv.number).trim();
    if (number) map.set(inv.id, `${inv.invoice_type}:${number}`);
  }
  return map;
}

/**
 * **هوية المستند**: رقمه لو موجود. والنسخة اللي اتعملت على الجهاز (بلا رقم) بتاخد **مفتاح نسخة
 * السيرفر** لما يكون فيه **إقرار مزامنة** يربط المعرّفين — يعني مستند واحد، مش تخمين من الحقول.
 * من غير إقرار، كل نسخة تفضل مستند لوحدها (ومرتجعين حقيقيين متساويين يفضلوا اتنين).
 */
function identityKeyOf(inv: Invoice, numberedById: Map<string, string>): string | null {
  if (!inv) return null;
  const number = inv.number == null ? "" : String(inv.number).trim();
  const serverId = serverIdOf(inv.id);
  if (serverId && inv.id && serverId !== inv.id) {
    const mapped = numberedById.get(serverId);
    if (mapped) return mapped;
    return `id:${serverId}`;
  }
  if (number) return `${inv.invoice_type}:${number}`;
  return inv.id ? `id:${inv.id}` : null;
}

export function uniqueInvoicesByIdentity(invoices: Invoice[], preferredId?: string | null): Invoice[] {
  // المفتاح بيتبني من رقم المستند أو معرّفه. الصف اللي مالوش الاتنين **ما بيتجمّعش مع غيره**:
  // قبل كده كان المفتاح `id:undefined` لكل الصفوف من غير رقم، فأربع فواتير مختلفة (بيع ومرتجع
  // ومشتريات ومرتجع مشتريات) بقت صف واحد وحساب واحد — رصيد العميل طلع ٢٠٠ بدل ٧٠٠ في حارس
  // `party-balances`. اللي مالوش هوية يفضل صف لوحده، لأن دمج مستندين في حركة واحدة أسوأ من
  // تكرار حركة.
  const numberedById = numberedKeysById(invoices);
  const keyOf = (inv: Invoice): string | null => identityKeyOf(inv, numberedById);
  const kept = new Map<string, Invoice>();
  const unkeyed: Invoice[] = [];
  for (const inv of invoices) {
    if (!inv) continue;
    const key = keyOf(inv);
    if (key === null) {
      unkeyed.push(inv);
      continue;
    }
    const prev = kept.get(key);
    if (!prev) {
      kept.set(key, inv);
      continue;
    }
    if (preferredId && inv.id === preferredId) {
      kept.set(key, inv);
      continue;
    }
    if (preferredId && prev.id === preferredId) continue;
    const at = (i: Invoice) => new Date((i as { updated_at?: string }).updated_at ?? i.created_at ?? 0).getTime() || 0;
    if (at(inv) >= at(prev)) kept.set(key, inv);
  }
  return [...kept.values(), ...unkeyed];
}

/**
 * Every party's balance in ONE pass over the invoices and payments, keyed by
 * `party_type:party_id`. Add the party's opening balance to the stored value.
 * Same math as partyBalance; use it when a screen needs many balances at once
 * (a full scan per party gets slow with thousands of invoices).
 */
/**
 * **البيع النقدي مدفوع بالكامل** (٢٤ ديسمبر ٢٠٢٦، ٣١٤).
 *
 * `paid_amount` على بيع نقدي قديم مكتوب صفر، والبرنامج كله بيقراه `paid_amount || total` في التقارير
 * (`cashIn`) — إلا حساب الرصيد، اللي كان بياخد الصفر ويحسب الفاتورة دينًا كاملًا: عميل دفع نقدي ٣٠
 * كان بيبان عليه ٣٠ مستحقين، ومع فاتورة آجل ٣٠ تبقى القايمة ٦٠ والكشف ٣٠. رقم واحد للحساب.
 */
export function paidOnInvoice(inv: {
  invoice_type?: string | null;
  total?: number | string | null;
  paid_amount?: number | string | null;
  payment_recorded?: boolean | null;
}): number {
  const paid = Number(inv.paid_amount) || 0;
  /**
   * **`paid_amount` صفر مكتوب صراحة يعني «مادفعش»** (٢٥ ديسمبر ٢٠٢٦).
   *
   * قاعدة «البيع النقدي مدفوع بالكامل» موجودة للبيانات القديمة: فواتير نقدية قديمة مكتوب فيها
   * `paid_amount: 0` لأن حد ماكانش بيسجّل المدفوع. تغيير القاعدة على الكل كان هيحوّل كل فاتورة
   * نقدية قديمة لمديونية — أرصدة ناس تتغيّر بلا سبب. فالحقل `payment_recorded` بيتكتب على
   * الفواتير **الجديدة** بس: لما يكون `true`، المدفوع هو `paid_amount` بالحرف (حتى لو صفر)،
   * وغير كده القاعدة القديمة زي ما هي. القديم ما بيتغيّرش، والجديد بيتسجّل صح.
   */
  if (inv.payment_recorded === true) return paid;
  if (inv.invoice_type !== "cash_sale") return paid;
  return paid || Number(inv.total) || 0;
}

export function partyBalanceMap(invoices: Invoice[], payments: Payment[]): Map<string, number> {
  const map = new Map<string, number>();
  const add = (type: PartyType, id: string | null | undefined, delta: number) => {
    if (!id || !delta) return;
    const key = `${type}:${id}`;
    map.set(key, (map.get(key) ?? 0) + delta);
  };
  for (const inv of uniqueInvoicesByIdentity(invoices)) {
    if (!inv.party_id) continue;
    if (inv.invoice_type === "credit_sale" || inv.invoice_type === "cash_sale") add("customer", inv.party_id, (Number(inv.total) || 0) - paidOnInvoice(inv));
    else if (inv.invoice_type === "purchase") add("supplier", inv.party_id, (Number(inv.total) || 0) - paidOnInvoice(inv));
    // **نفس حساب `partyBalance` بالحرف** (٢٠ ديسمبر ٢٠٢٦): المرتجع الكاش أثره الصافي صفر (البضاعة
    // رجعت والكاش خرج). السطرين كانوا `-total` من غير `refund_cash`، والتعليق فوق بيقول «Same math
    // as partyBalance» — وده بقى كذب. فاتورة ٣٠٠ مدفوع ١٠٠ + مرتجع ٣٠٠ بردّ ١٠٠: الصح ٠، والخريطة
    // كانت تطلع −١٠٠.
    else if (inv.invoice_type === "sale_return") add("customer", inv.party_id, returnAccountEffect(inv));
    else if (inv.invoice_type === "purchase_return") add("supplier", inv.party_id, returnAccountEffect(inv));
  }
  for (const p of payments) {
    if (!p.party_id) continue;
    add(p.party_type, p.party_id, voucherEffect(p.party_type, p.direction, p.amount));
  }
  return map;
}

/** Balance of one party from a precomputed map (see partyBalanceMap). */
export function balanceFromMap(map: Map<string, number>, partyType: PartyType, partyId: string, opening: number): number {
  return balanceAfterVouchers((Number(opening) || 0) + (map.get(`${partyType}:${partyId}`) ?? 0));
}

/**
 * What the balance query stores: plain rows, so the saved copy on the device is readable JSON.
 * A Map does not survive `JSON.stringify`, and the balance would come back empty on the next start.
 */
export interface PartyBalancesRows {
  rows: Array<{ party_type: string; party_id: string; balance: number }>;
  withOpening: boolean;
}

/** The server's balances, and whether they already include each party's opening balance. */
/**
 * إجمالي السطر: **الصيغة الواحدة** لكل الأسطح.
 *
 * كانت منسوخة في `data.ts` (الفاتورة اللي بتتبعت) و`pending.ts` (الفاتورة اللي لسه في الطابور)، فأي
 * تعديل في واحدة بيخلّي الجهاز والسيرفر يختلفوا في نفس السطر. السعر بيتقرّب خانتين قبل الضرب زي
 * `round(price,2)` في السيرفر بالحرف.
 */
/**
 * خصم الفاتورة **بالجنيه** — مصدر واحد لكل مكان بيحسب.
 *
 * الخصم ممكن يتكتب مبلغ (`amount`) أو نسبة (`percent`). المبلغ المحسوب من النسبة بيتخزن في
 * `inv.discount` وقت الحفظ، فالأرقام المطبوعة والقديمة ما بتتغيرش لو النسبة اتقرّبت؛ والدالة دي
 * بتحسب من النسبة بس لما المبلغ يكون ناقص (صف قديم أو مستورد). القاعدة: **الرقم المخزّن هو الحقيقة**،
 * والنسبة طريقة إدخال.
 */
export function invoiceDiscountOf(inv: {
  discount?: unknown;
  discount_kind?: unknown;
  discount_pct?: unknown;
  subtotal?: unknown;
}): number {
  const stored = Number(inv.discount);
  if (Number.isFinite(stored) && stored > 0) return Math.round(stored * 100) / 100;
  if (inv.discount_kind === "percent") {
    const pct = Math.min(Math.max(Number(inv.discount_pct) || 0, 0), 100);
    const base = Number(inv.subtotal) || 0;
    return Math.round(base * pct) / 100;
  }
  return 0;
}

export function lineTotalOf(it: { qty?: unknown; price?: unknown; discount?: unknown; total?: unknown }): number {
  const stored = Number(it.total);
  if (stored) return stored;
  // **معادلة تقريب واحدة.** دي كانت نسخة تانية من نفس الحساب بالـfloat، فطلعت ٤٧٦٫٤٢ على الشاشة
  // و٤٧٦٫٤٣ على السيرفر (باني الفواتير، ١٩ ديسمبر ٢٠٢٦). `lineTotal` بتحسب بالقروش الصحيحة زي
  // `round(numeric,2)` في القاعدة، فأي مكان بيحسب سطر بيناديها.
  return lineTotal(Number(it.qty) || 0, Number(it.price) || 0, Number(it.discount) || 0);
}

export interface PartyBalances {
  map: Map<string, number>;
  /**
   * `party_balances_full()` adds the party's opening balance on the server. Until that SQL is run
   * the figure is the movement only, and the opening balance still comes from the party row.
   */
  withOpening: boolean;
}

/**
 * A party's balance as it may be shown. One place, so no screen can get it wrong.
 *
 * When the server figure already includes the opening balance it is used as it is. Otherwise the
 * opening balance is added from the party row - but only while that row is the server's. A party
 * row saved on the device can be older than the server (an opening balance the server has since
 * zeroed), and adding it printed a stale number as a current one: a customer whose real balance is
 * zero showed -39,765, the opening balance the old program had before the import zeroed it.
 */
/**
 * الباقي على الفاتورة: الإجمالي − المدفوع، مقرّب لخانتين، ومش أقل من صفر.
 *
 * الرقم ده كان بيتحسب في كل شاشة لوحدها: `invoices.tsx` بيقرّبه و`invoice.$id.tsx` ما بيقرّبوش،
 * ففاتورة إجماليها 100.1 ومدفوع 33.35 بتطلع 66.74999999999999 على شاشة و66.75 على التانية. الرقم
 * اللي بيختلف بين شاشتين هو أسوأ نوع عيب في البرنامج ده، فالحساب بقى واحد في مكان واحد.
 */
export function remainingOf(invoice: {
  invoice_type?: string | null;
  total?: number | null;
  paid_amount?: number | null;
}): number {
  const total = Number(invoice.total) || 0;
  /**
   * **الباقي بيمشي على نفس قاعدة المدفوع** (٢٤ ديسمبر ٢٠٢٦، تدقيق الفلوس): البيع النقدي القديم
   * `paid_amount = 0`، و`paidOnInvoice` بتعتبره مدفوع بالكامل — والرصيد بيمشي على القاعدة دي،
   * والباقي هنا كان بياخد الصفر الخام فورقة الفاتورة تقول «باقي ١٠٠» والحساب يقول صفر.
   */
  const paid = paidOnInvoice(invoice);
  return round2(Math.max(total - paid, 0));
}

export function displayedBalance(
  balances: PartyBalances,
  partyType: PartyType,
  partyId: string,
  opening: number,
  /**
   * الرصيد الافتتاحي من كتابة **لسه في الطابور** (٢٠ ديسمبر ٢٠٢٦).
   *
   * الصف على الجهاز لسه شايل القديم (صفر)، والطابور فيه الجديد (١٠٠). من غير الفرق ده المستخدم
   * بيكتب ١٠٠، يدوس حفظ، يشوف «اتحفظ» — والرقم ما بيتحركش. بنزوّد **الفرق** بس، لأن بعض الفروع
   * تحت بتحسب الافتتاحي جوّه `stored` أصلاً.
   */
  pendingOpening: number | undefined,
): number {
  const stored = balances.map.get(`${partyType}:${partyId}`) ?? 0;
  const pendingDelta = pendingOpening === undefined ? 0 : round2(Number(pendingOpening) - (Number(opening) || 0));
  // **نفس تقريب السيرفر، في آخر خطوة**: `party_balances_full` بترجّع مقرّبة، والصفر والافتتاحي
  // اللي بيتجمعوا هنا ممكن يخلّوا الرقم ١٠٠٠٫٠٠٥ على الشاشة و١٠٠٠٫٠١ في الكشف. رقم واحد للحساب.
  /**
   * **الطرف اللي لسه مالوش صف على السيرفر** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠ على vc247).
   *
   * `withOpening` معناه «الرقم الراجع من السيرفر شامل الافتتاحي خلاص». وده صح للطرف اللي عنده صف.
   * لكن عميل جديد اتولد على الجهاز لسه **مالوش صف في `balances`**، فـ`stored` = ٠ — والشرط كان
   * بيرمي افتتاحي ٢٠٠ خالص، فالقايمة والفاتورة يقولوا ٠ والكشف يقول ٢٠٠.
   * القاعدة: الافتتاحي بيتحسب مرة واحدة بس — جوّه `stored` لو الطرف عنده صف، أو من صفه لو لسه.
   */
  if (balances.withOpening) {
    const hasStoredRow = balances.map.has(`${partyType}:${partyId}`);
    return round2(stored + (hasStoredRow ? 0 : Number(opening) || 0) + pendingDelta);
  }
  // The opening balance may only be added from a list the server answered for. When the party list
  // on screen is the device copy, this number is one fresh part plus one stale part - the exact mix
  // that brought back a pre-import opening balance as a current figure. Callers must ask
  // balancesTrusted() first and print «—»; this branch exists only for the trusted case.
  if (servedSavedAt(partyListKey(partyType)) !== undefined) return round2(stored + pendingDelta);
  return round2(stored + (Number(opening) || 0) + pendingDelta);
}

/** The offline key a party list is mirrored under. */
const partyListKey = (partyType: PartyType): PartyKind =>
  partyType === "supplier" ? "suppliers" : "customers";

/**
 * Whether the figure on screen came from the copy saved on the device rather than the server.
 *
 * Read from the mirror record, not from `withOpening`: that flag is stored inside the cached
 * answer, so one successful read ever makes every later session believe the figure is complete
 * while the server has not answered for it at all. The banner is the thing that has to stay honest,
 * so it asks what the screen is actually showing.
 */
export function balancesFromCopy(): boolean {
  return servedSavedAt("party_balances") !== undefined;
}

/**
 * Whether a balance on this screen can be shown at all.
 *
 * False while the figure is the movement only (no `party_balances_full` yet) and the party list on
 * the device is a saved copy: the opening balance is then unknown, and the screen shows "—" rather
 * than a number made of one fresh part and one stale part.
 */
export function balancesTrusted(balances: PartyBalances, kind: PartyKind): boolean {
  /**
   * **في الوضع المحلي الأرقام محسوبة على الجهاز، مش نسخة من السيرفر** (٢٤ ديسمبر ٢٠٢٦، ٣٤٣):
   * `servedSavedAt` بتتكلم عن نسخة نازلة من السيرفر — والبرنامج المحلي بيحسب الرصيد من مستنداته،
   * فمفيش «نسخة» تتقارن. النتيجة كانت إن كشف الحسابات المطبوع بيطلع «لا توجد بيانات» و«الإجمالي ٠»
   * بينما كشف العميل الواحد بيطبع ٣٠ صح.
   */
  if (isLocalOnly()) return true;
  const balancesCopy = servedSavedAt("party_balances") !== undefined;
  const listCopy = servedSavedAt(kind) !== undefined;
  // The sum is built by walking the party list and reading a figure per party, so the two halves
  // have to be equally fresh or the total is about two different companies at once: a party that
  // exists now and not in the saved list is silently missing from it, and one that was deleted
  // still is. Either both came from the server or both came from the copy - never one of each.
  if (balancesCopy !== listCopy) return false;
  // Both from the server: always show.
  if (!balancesCopy) return true;
  // Both from the copy, and the figure carries its own opening balance: one whole saved figure. It
  // may be printed only when the copy was proven this start to be about the company's current data.
  // A copy written before the import carries the pre-import opening balances and looks exactly like
  // a current one otherwise - that is the -2,099,287 on his screen.
  return balances.withOpening && savedCopyProvablyCurrent();
}

export interface StatementRow {
  date: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
  invoiceId?: string;
  /** Set on receipt/payment voucher rows so they can be printed. */
  paymentId?: string;
  /** A split voucher's parts, so the printed voucher shows each method and its amount. */
  parts?: Array<{ method: string | null; amount: number; reference: string | null }>;
  /**
   * A note that is not money: a cheque still under collection. It sits in the statement so the
   * customer sees it, and it never changes the balance.
   */
  info?: boolean;
}

/**
 * **المستند اللي بيتعدّ مستند حقيقي** (٢٨ ديسمبر ٢٠٢٦، قياس المراجع): ١٢ فاتورة بإجمالي صفر أو
 * سالب (١٠ بقيمة ٠٠٠٫٠٠ و٢ بالسالب) كانت بتتعدّ في عدّاد المستندات وتظهر في التقارير كمستند.
 * أثرها على الرصيد صفر، فالقاعدة هنا للعدّ والعرض بس: المستند بإجمالي موجب هو اللي بيتعدّ.
 */
export function countsAsDocument(inv: { total?: number | string | null } | null | undefined): boolean {
  return round2(Number(inv?.total ?? 0)) > 0;
}

export function statementRows(
  partyId: string,
  opening: number,
  invoices: Invoice[] = [],
  payments: Payment[] = [],
  partyType: PartyType = "customer",
  cheques: Cheque[] = [],
): StatementRow[] {
  const mainTypes: InvoiceType[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType: InvoiceType = partyType === "customer" ? "sale_return" : "purchase_return";
  const rows: Omit<StatementRow, "balance">[] = [];
  // A row with nothing in it is not a movement. One bad row (a queue entry half written, a copy
  // from an older version) used to take the whole statement down with a TypeError, on the screen a
  // man opens to check whether a customer paid: it is skipped here instead.
  for (const inv of uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean))) {
    if (!inv || inv.party_id !== partyId) continue;
    if (inv.invoice_type === returnType) {
      /**
       * **المرتجع بكامله + الكاش اللي رجع، سطرين** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع على vc304).
       *
       * السطر كان بيطلع **٠** على مرتجع ٢٠٠ «ردّ كاش للعميل»: `returnCredit` بترجّع الصافي
       * (٢٠٠ − ٢٠٠ = ٠)، فالمستند موجود في القايمة ومش موجود في الكشف. صاحب المحل ما يقدرش
       * يدافع عن ورقة فيها حركة صفر، والعميل مش شايف إنه رجّع حاجة.
       *
       * القاعدة: **أي مستند في القايمة يبان في الكشف بقيمته**، حتى لو أثره الصافي صفر. الصافي
       * نفسه ما اتغيّرش — السطرين مجموعهما نفس رقم `returnAccountEffect` بالحرف.
       */
      const net = round2(returnCredit(inv));
      const cash = Math.max(Number(inv.refund_cash) || 0, 0);
      const gross = round2(net + cash);
      const label = `${INVOICE_TYPE_LABELS[inv.invoice_type]} ${invoiceNo(inv.number)}`.trim();
      if (cash > 0 && gross !== 0) {
        rows.push({ date: inv.created_at, label, debit: gross < 0 ? -gross : 0, credit: gross > 0 ? gross : 0, invoiceId: inv.id });
        rows.push({
          date: inv.created_at,
          label: `${t("ردّ كاش مرتجع")} ${invoiceNo(inv.number)}`.trim(),
          debit: cash,
          credit: 0,
          invoiceId: inv.id,
        });
      } else {
        rows.push({ date: inv.created_at, label, debit: 0, credit: net, invoiceId: inv.id });
      }
    } else if (mainTypes.includes(inv.invoice_type)) {
      // الفاتورة سطر بقيمتها الكاملة، والمدفوع معاها سطر لوحده — مش سطر واحد بالصافي.
      // مينا بيرجع للكشف يشوف اتحاسب على إيه واتحصّل منه إيه؛ السطر الصافي بيخفي الاتنين.
      // الرصيد الجاري في آخر كل سطر، والختام زي ما هو: افتتاحي + (مدين − دائن).
      const label = `${INVOICE_TYPE_LABELS[inv.invoice_type]} ${invoiceNo(inv.number)}`.trim();
      const total = round2(Number(inv.total) || 0);
      if (total !== 0) rows.push({ date: inv.created_at, label, debit: total > 0 ? total : 0, credit: total < 0 ? -total : 0, invoiceId: inv.id });
      // **نفس قاعدة المدفوع** (٢٤ ديسمبر ٢٠٢٦، تدقيق الفلوس): بيع نقدي قديم بـ`paid_amount = 0`
      // كان بيطلع في الكشف دين كامل، والرصيد بيعدّه مدفوع — فختام الكشف يختلف عن رصيد الطرف.
      /**
       * **المدفوع مصدره سند، مش حقل على الفاتورة** (٢٩ ديسمبر ٢٠٢٦، ٤٤١): في نسخة مينا ٢٣ فاتورة
       * عليها `payment_recorded: true` و**٨ منهم `paid_amount = 0`** — يعني الدفع اتسجل والسند موجود،
       * والرقم اللي على صف الفاتورة مااتكتبش. الكشف كان بيقرا الحقل فيقول «مدفوع ٠» والسند بعد كده
       * بيتحسب تاني، أو (لما السند مش في القايمة) الفلوس تختفي خالص.
       *
       * القاعدة: لو في سند مربوط بالفاتورة، **السند هو المدفوع** — سطر الفاتورة ما بيضيفش حقل تاني
       * فوقه (وإلا المبلغ يتحسب مرتين). الحقل بيفضل للمستندات القديمة اللي مالهاش سند.
       */
      const linkedPaid = round2(
        (payments ?? [])
          .filter((p) => p && p.invoice_id === inv.id)
          .reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
      );
      const paid = linkedPaid !== 0 ? 0 : round2(paidOnInvoice(inv));
      if (paid !== 0) {
        /**
         * **التقسيم ما يتطبعش وهو مش مطابق للمدفوع** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦): المستند القديم
         * اللي اتسجل بأجزاء ١٠٠٠ ومدفوع ٧٠٠ كان الكشف بيطبع تفصيل طرق بيجمع ١٠٠٠ تحت سطر ٧٠٠.
         * التقسيم بيتعرض بس لما يجمّع نفس المبلغ؛ غير كده السطر بيتطبع من غير تفصيل.
         */
        const partsSum = Math.round((inv.paid_parts ?? []).reduce((s, part) => s + (Number(part.amount) || 0), 0) * 100) / 100;
        const partsOk = !!inv.paid_parts?.length && Math.abs(partsSum - round2(paid)) <= 0.004;
        const parts = partsOk
          ? { parts: inv.paid_parts!.map((part) => ({ method: part.method ?? null, amount: Number(part.amount) || 0, reference: part.reference ?? null })) }
          : {};
        rows.push({
          date: inv.created_at,
          label: `${t("مدفوع مع الفاتورة")} ${invoiceNo(inv.number)}`.trim(),
          debit: paid < 0 ? -paid : 0,
          credit: paid > 0 ? paid : 0,
          invoiceId: inv.id,
          ...parts,
        });
      }
    }
  }
  // One voucher, one statement line. A collection split across methods is several payment rows
  // sharing a group_id: summing them into a single row is what stops the statement showing the same
  // money as three receipts, and the total is the sum of the voucher's own parts, never anything else.
  const voucherRow = (parts: Payment[]): Omit<StatementRow, "balance"> => {
    const first = parts[0]!;
    const methods = [...new Set(parts.map((p) => p.method).filter((m): m is string => !!m))];
    // A collected cheque reads as what it is, with its number, not as a plain receipt voucher.
    const isCheque = parts.length === 1 && (first.method ?? "") === "شيك";
    // The voucher's own effect decides which side of the statement it lands on: a normal voucher
    // lowers the balance, a refund raises it. Reading the party type here put every refund on the
    // wrong side and made the closing balance disagree with the party balance.
    const effect = parts.reduce((sum, p) => sum + voucherEffect(partyType, p.direction, p.amount), 0);
    const isRefund = effect > 0;
    // التسمية من اتجاه الفلوس مش من نوع الطرف: فلوس داخلة = «سند قبض»، خارجة = «سند صرف».
    // (كانت على `isRefund` و`partyType`، فكل سندات المورد طلعت «سند دفع» وفرع «سند صرف» كان كود ميت.)
    // الفلوس اللي خرجت من الخزنة بتبان من إشارة المبلغ كمان: مرتجع كاش على عميل بيتسجل في
    // `payments` بمبلغ سالب واتجاه `in` (السيرفر، `20261212120000_return_refund_kind.sql:186`)،
    // فالسطر كان بيطلع «سند قبض» — والفلوس اللي دفعها المحل للعميل اسمها سند صرف.
    const moneyIn = parts.every((p) => directionOf(p) === "in") && parts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0) >= 0;
    const base = isCheque
      ? `${t("تحصيل شيك")}${first.reference ? ` ${t("رقم {n}", { n: first.reference })}` : ""}`
      : moneyIn
        ? t("سند قبض")
        : t("سند صرف");
    return {
      date: parts.reduce((d, p) => (new Date(p.created_at) < new Date(d) ? p.created_at : d), first.created_at),
      label: methods.length > 1 ? `${base} — ${methods.join(" + ")}` : base,
      debit: effect > 0 ? effect : 0,
      credit: effect < 0 ? -effect : 0,
      paymentId: first.id,
      ...(parts.length > 1
        ? { parts: parts.map((p) => ({ method: p.method ?? null, amount: Number(p.amount) || 0, reference: p.reference ?? null })) }
        : {}),
    };
  };
  // **سند بمبلغ صفر مش حركة** (٢٨ ديسمبر ٢٠٢٦): كان بيطلع سطر «سند صرف» بـ0.00 في الكشف
  // (S-13719 عند محمود عليان، ٢٥/٠٤/٢٠٢٥). السطر بلا مبلغ بيشوّش الورق ومش بيمثّل أي فلوس.
  const isZeroVoucher = (parts: Payment[]): boolean =>
    round2(parts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)) === 0;
  const groups = new Map<string, Payment[]>();
  /**
   * **السند المربوط بفاتورة الطرف بيخصه، حتى لو `party_id` مش مكتوب** (٢٩ ديسمبر ٢٠٢٦، ٤٤١).
   *
   * شاشة الفاتورة بتحسب المدفوع بـ`linkedPaidToInvoice` — ودي بتقرا **`invoice_id` بس**، مش
   * `party_id` ولا `party_type`. الكشف كان بيطابق بـ`party_id` + مساواة صارمة على `party_type`، فسند
   * مربوط بالفاتورة و`party_id` بتاعه فاضي أو `party_type` بتاعه null كان **بيتحسب في الفاتورة
   * ويغيب عن الكشف**: ١٬٨٦٠٫٠٢ على L-CR-16720 (محمود فؤاد) — الفاتورة قالت ٥٠٠ والكشف ٢٬٣٦٠٫٠٢.
   *
   * القاعدة: المستند واحد. السند اللي `invoice_id` بتاعه فاتورة من فواتير الطرف ده بيظهر في كشفه،
   * بنفس الوجه اللي الرصيد بيحسب بيه.
   */
  const partyInvoiceIds = new Set((invoices ?? []).filter((inv) => inv && inv.party_id === partyId && inv.id).map((inv) => inv.id));
  const belongsHere = (p: Payment): boolean => {
    if (!p) return false;
    if (p.party_id === partyId) return true;
    return !!(p.invoice_id && partyInvoiceIds.has(p.invoice_id));
  };
  for (const p of payments ?? []) {
    if (!belongsHere(p) || paymentSideOf(p) !== partyType) continue;
    if (p.group_id) {
      const list = groups.get(p.group_id);
      if (list) list.push(p);
      else groups.set(p.group_id, [p]);
    } else if (!isZeroVoucher([p])) {
      rows.push(voucherRow([p]));
    }
  }
  for (const list of groups.values()) if (list.length > 0 && !isZeroVoucher(list)) rows.push(voucherRow(list));
  // **الترتيب في نفس اللحظة مش بالـuuid**: الفواتير القديمة كلها متسجلة ١٢:٠٠ الضهر (والاستيراد
  // بيسجل اليوم كله بنفس الوقت)، فترتيبها بالـuuid بيغيّر «الحساب السابق» بين طبعة وطبعة — نفس
  // الـ٣ فواتير بترتيبين طلعوا «سابق ٠» و«سابق ١٢٠٠» (مني، ١٨ ديسمبر 2026). الفاتورة بتتفصل
  // برقمها، والسند بيفضل بعد الفواتير اللي في نفس اللحظة، وآخر حاجة الـid.
  const numberById = new Map<string, string | null>();
  for (const inv of invoices ?? []) if (inv?.id) numberById.set(inv.id, inv.number ?? null);
  rows.sort((a, b) => {
    const at = new Date(a.date).getTime() - new Date(b.date).getTime();
    if (at !== 0) return at;
    const ai = a.invoiceId ?? "";
    const bi = b.invoiceId ?? "";
    if (ai && bi) {
      const na = numberTail(numberById.get(ai) ?? null);
      const nb = numberTail(numberById.get(bi) ?? null);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    }
    /**
     * **السند قبل الفاتورة في نفس اللحظة** (٢٨ ديسمبر ٢٠٢٦، قرار مينا: «اجمل الفاتورة: حساب سابق ·
     * الإجمالي · المدفوع · الباقي»، والباقي بعد الدفع = ٦٠٠). كان العكس: الفاتورة الأول، فسطرها
     * بيقف قبل السند ويطبع ١٠٠٠، والورق ٦٠٠ — رقمين لنفس الحاجة. دلوقتي السند بيتحسب قبل سطر الفاتورة،
     * فالسطر والورق ٦٠٠، والرصيد النهائي للطرف زي ما هو (الترتيب في نفس اللحظة ما بيغيّرش المجموع).
     */
    if (ai) return 1;
    if (bi) return -1;
    const ap = a.paymentId ?? "";
    const bp = b.paymentId ?? "";
    return ap < bp ? -1 : ap > bp ? 1 : 0;
  });
  const all: Omit<StatementRow, "balance">[] = [];
  if (Number(opening) !== 0) all.push({ date: "", label: t("رصيد افتتاحي"), debit: Number(opening) > 0 ? Number(opening) : 0, credit: Number(opening) < 0 ? -Number(opening) : 0 });
  all.push(...rows);
  let running = 0;
  const out: StatementRow[] = all.map((r) => {
    running += r.debit - r.credit;
    return { ...r, balance: running };
  });
  // Cheques still under collection: shown so the customer sees them, and the balance is untouched.
  if (partyType === "customer") {
    for (const c of [...(cheques ?? [])].filter((c) => c && c.customer_id === partyId && c.status === "pending").sort((a, b) => (a.due_date < b.due_date ? -1 : 1))) {
      out.push({
        date: "",
        label: `${t("شيك تحت التحصيل")}${c.cheque_number ? ` ${t("رقم {n}", { n: c.cheque_number })}` : ""} — ${t("يستحق {d}", { d: formatDate(c.due_date) })}`,
        debit: 0,
        credit: 0,
        // **خانة الرصيد فاضية لسطر «شيك تحت التحصيل»**: ده ملاحظة مش حركة، وكان بيطبع رصيد من كل
        // التاريخ جنب سطر مش داخل في مجموع مدين/دائن.
        balance: 0,
        info: true,
      });
    }
  }
  return out;
}

/**
 * The balance a voucher prints as its account figure: the party's running balance at that voucher
 * row, computed from that party's own invoices and receipts - the same rows the statement screen
 * reads, so a voucher and a statement can never print two different balances for one customer.
 *
 * Null when that voucher is not among the rows. A voucher that cannot find its own row prints no
 * account block at all: a zero there reads as "the account was settled", a figure nobody computed.
 */
export function statementDisplayOrder<T extends { date: string }>(rows: T[]): T[] {
  const dated: T[] = [];
  const undated: T[] = [];
  for (const r of rows) (r.date ? dated : undated).push(r);
  return [...dated.reverse(), ...undated];
}

export function voucherBalanceAfter(
  party: { id: string; opening_balance?: number | null },
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
  paymentId: string,
): number | null {
  const row = statementRows(party.id, Number(party.opening_balance) || 0, invoices, payments, partyType).find((r) => r.paymentId === paymentId);
  return row ? row.balance : null;
}

export type ReportRange = "today" | "month" | "all" | "custom";

/** A chosen period: two local calendar days, both included (YYYY-MM-DD). */
export type RangeWindow = { from: string; to: string };

/** Local midnight of a YYYY-MM-DD, as a Date. */
// نص الليل **بتوقيت القاهرة**، مش بتوقيت الموبايل: موبايل بتوقيت تاني كان بيعدّ حركة الصنف في يوم
// غير اللي التقارير والشاشات بتعدّ فيه.
// **فرق القاهرة من المنطقة مش `+02:00` مكتوبة**: مصر بترجع التوقيت الصيفي (+٣) من آخر أبريل
// لآخر أكتوبر، فبداية اليوم كانت بتطلع ١:٠٠ ص بالقاهرة في الصيف: حركة ١٢:٣٠ ص يوم ١ يوليو كانت
// تظهر في ٣٠ يونيو، وشاشة حركة الصنف تقول ٠ حركة والختامي ١٠٠ (١٨ ديسمبر ٢٠٢٦).
export const dayStart = (day: string) => new Date(cairoInstant(day, "00:00"));

/**
 * YYYY-MM-DD of a date **بتوقيت القاهرة** — مش توقيت الجهاز.
 *
 * كانت بتاخد `getFullYear/getMonth/getDate`، يعني يوم **الموبايل**: جهاز مضبوط على توقيت تاني
 * (أو ساعته غلط ساعتين) كان بيدّي نفس الحركة يوم غير اللي القاعدة والتقارير بيحسبوا عليه. القاعدة
 * واحدة في البرنامج: `cairoDay`.
 */
export const dayKey = (d: Date) => cairoDay(d);

/** The window a report is asked for: a day, a week, a month, or any two dates. */
export function windowOf(kind: "day" | "week" | "month" | "range" | "all", opts: { day?: string; from?: string; to?: string; month?: string } = {}): RangeWindow | null {
  // A window is a pair of Cairo calendar days, and every step is done on the day names themselves so
  // the phone's own timezone can never shift a report by a day.
  const today = cairoDay(new Date());
  if (kind === "all") return null;
  if (kind === "day") {
    const day = opts.day ?? today;
    return { from: day, to: day };
  }
  if (kind === "week") {
    const anchor = opts.day ?? today;
    // The week runs Saturday to Friday, the way a working week reads here.
    const back = (weekdayOf(anchor) + 1) % 7;
    const start = addDays(anchor, -back);
    return { from: start, to: addDays(start, 6) };
  }
  if (kind === "month") {
    const key = opts.month ?? cairoMonth(new Date());
    return { from: firstOfMonth(key), to: lastOfMonth(key) };
  }
  const from = opts.from ?? today;
  const to = opts.to ?? from;
  return from <= to ? { from, to } : { from: to, to: from };
}

/**
 * The earliest invoice a report range needs. "today" sits inside the month, so one month-long
 * fetch serves both and switching between them costs nothing; "all" means no bound.
 */
export function reportFromIso(range: ReportRange, now = new Date(), win?: RangeWindow | null): string | null {
  if (range === "all") return null;
  const first = range === "custom" && win ? win.from : firstOfMonth(cairoMonth(now));
  // One day earlier than the window asks for: this is only the fetch's lower bound, `inRange` does
  // the exact filtering, and a bound that is one clock a few hours off must never drop a sale.
  return dayStart(addDays(first, -1)).toISOString();
}

/** One stock movement, as much as the balance maths needs. */
export interface MovementLike {
  date: string;
  inQty: number;
  outQty: number;
  /** كم وحدة أساسية في الوحدة اللي اتباعت بيها (١ لو الوحدة الأساسية). */
  unitFactor?: number;
}

/**
 * الكمية بوحدة الأساس: الكمية × معامل الوحدة.
 *
 * الحركة بتتسجل بالوحدة اللي اتباعت بيها (٦ كراتين)، والرصيد بيتسجل بالوحدة الأساسية (٧٢ قطعة).
 * كل جمع أو طرح في شاشة الحركة لازم يعدي من هنا، وإلا «الرصيد بعد» بيجمع ٦ على ١٠٠ ويطلع رقم
 * مالوش معنى (مينا، ١٦ ديسمبر ٢٠٢٦: «صنف كان فيه ١٠، بعت منه ٦، هلاقي ٧»).
 */
/**
 * إجمالي «القطع» في فاتورة: كل سطر بمعامله (٢ كرتونة × ١٢ = ٢٤ قطعة).
 *
 * الشاشة كانت بتجمع `qty` لوحده، ففاتورة ٢ كرتونة كانت تقول «القطع: ٢» — والمخزون بيتحرك ٢٤
 * (السيرفر بيضرب في `unit_factor`). رقم على الشاشة ورقم في المخزون لنفس الفاتورة (٢٠ ديسمبر ٢٠٢٦).
 */
/**
 * فرق المخزون بين نسختين من سطور نفس الفاتورة (٢٠ ديسمبر ٢٠٢٦).
 *
 * تعديل فاتورة محفوظة أوفلاين ما كانش بيلمس المخزون المعروض: الفاتورة الأصلية `stock_applied=true`
 * يعني `products.qty` متضمّنها، وتغيير الكمية بيغيّر التاريخ بس. النتيجة: الفاتورة تقول ٥ مبيعة
 * والمخزون يقول ١٠٠.
 *
 * الدالة بترجّع الفرق بس (جديد − قديم) بإشارة المخزون، فالطابور يقدر يطبّقه على الجهاز من غير ما
 * يخصم الفاتورة كلها تاني.
 */
export function stockDeltaBetween(
  invoiceType: string,
  before: Array<{ product_id?: string | null; qty?: number | null; unit_factor?: number | null }>,
  after: Array<{ product_id?: string | null; qty?: number | null; unit_factor?: number | null }>,
): Array<{ product_id: string; delta: number }> {
  const sign = stockSign(invoiceType as never);
  const total = (rows: typeof before) => {
    const map = new Map<string, number>();
    for (const it of rows) {
      const id = it?.product_id;
      if (!id) continue;
      const qty = (Number(it.qty) || 0) * (Number(it.unit_factor) || 1);
      map.set(id, (map.get(id) ?? 0) + qty);
    }
    return map;
  };
  const oldMap = total(before);
  const newMap = total(after);
  const ids = new Set([...oldMap.keys(), ...newMap.keys()]);
  const out: Array<{ product_id: string; delta: number }> = [];
  for (const id of ids) {
    const diff = Math.round(((newMap.get(id) ?? 0) - (oldMap.get(id) ?? 0)) * 1000) / 1000;
    if (diff === 0) continue;
    out.push({ product_id: id, delta: Math.round(sign * diff * 1000) / 1000 });
  }
  return out;
}

/**
 * فرقين مخزون على نفس الفاتورة = فرق واحد.
 *
 * التعديلات على نفس الفاتورة بتتجمّع في الطابور كسطر واحد (آخر حالة)، فالفرق اللي بيتحفظ مع
 * السطر الجديد لازم يكون **الفرق الكلي من الأصل** — الفرق القديم + فرق التعديل الجديد. من غير
 * الجمع ده كان تعديلين ورا بعض (٢→٤→٣) بيسيبوا فرق التعديل التاني لوحده (+١ بدل −١)، والمخزون
 * يطلع ١٠١ بدل ٩٩ (٢٠ ديسمبر ٢٠٢٦).
 */
export function addStockDeltas(
  a: Array<{ product_id: string; delta: number }> | undefined,
  b: Array<{ product_id: string; delta: number }> | undefined,
): Array<{ product_id: string; delta: number }> {
  const map = new Map<string, number>();
  for (const row of [...(a ?? []), ...(b ?? [])]) {
    const id = row?.product_id;
    if (!id) continue;
    map.set(id, (map.get(id) ?? 0) + (Number(row.delta) || 0));
  }
  const out: Array<{ product_id: string; delta: number }> = [];
  for (const [product_id, delta] of map) {
    const rounded = Math.round(delta * 1000) / 1000;
    if (rounded === 0) continue;
    out.push({ product_id, delta: rounded });
  }
  return out;
}

export function piecesTotal(lines: Array<{ qty?: number | null; unit_factor?: number | null }>): number {
  return Math.round(lines.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_factor) || 1), 0) * 100) / 100;
}

export function baseQtyOf(move: { unitFactor?: number | null } | object | null | undefined, qty: number): number {
  const factor = Number((move as { unitFactor?: number | null } | null | undefined)?.unitFactor) || 1;
  return (Number(qty) || 0) * factor;
}

/**
 * An item's stock over a chosen window.
 *
 * Today's quantity is a fact. The quantity at the end of a past window is that fact with everything
 * that happened after the window taken back off; the opening is the closing minus what moved inside
 * the window. So opening + in - out = closing always, and a window that ends today ends on the real
 * quantity.
 */
export function movementWindow<T extends MovementLike>(moves: T[], currentQty: number, win: RangeWindow | null) {
  const endOfDay = (day: string) => dayStart(day).getTime() + 86_400_000 - 1;
  const inside = (m: T) => inDayWindow(m.date, win);
  const shown = moves.filter(inside);
  const after = win ? moves.filter((m) => new Date(m.date).getTime() > endOfDay(win.to)) : [];
  const net = (list: T[]) => list.reduce((s, m) => s + baseQtyOf(m, m.inQty) - baseQtyOf(m, m.outQty), 0);
  const closing = currentQty - net(after);
  const opening = closing - net(shown);
  return {
    moves: shown,
    opening,
    closing,
    totalIn: shown.reduce((s, m) => s + baseQtyOf(m, m.inQty), 0),
    totalOut: shown.reduce((s, m) => s + baseQtyOf(m, m.outQty), 0),
  };
}

/**
 * هل اللحظة دي جوّه الفترة، بحدود **الأيام القاهرية** بالظبط زي `movementWindow`؟
 *
 * شاشة حركة الصنف كانت بتبني حدودها بـ`new Date(`${day}T00:00:00`)` — نص الليل بتوقيت الموبايل —
 * وسطور التحويلات والطابور بتتفلتر بيها، بينما سطور الفواتير بتتفلتر بـ`dayStart` (القاهرة). على
 * موبايل مش بتوقيت القاهرة الفرق ساعات كاملة: تحويل اتسجل ١١ بالليل يوم ١٧ يظهر في فترة «١٨» عند
 * الفواتير ويختفي عند التحويلات (١٩ ديسمبر ٢٠٢٦).
 */
export function inDayWindow(iso: string, win: RangeWindow | null): boolean {
  if (!win) return true;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return t >= dayStart(win.from).getTime() && t <= dayStart(win.to).getTime() + 86_400_000 - 1;
}

export function inRange(iso: string, range: ReportRange, now = new Date(), win?: RangeWindow | null): boolean {
  // The Cairo calendar day, like the database functions: the phone's own calendar is not the
  // company's calendar, and one sale at 23:30 was landing in a different day on two screens.
  const day = cairoDay(iso);
  if (!day) return false;
  if (range === "custom" && win) return day >= win.from && day <= win.to;
  if (range === "today") return day === cairoDay(now);
  if (range === "month") return day.slice(0, 7) === cairoMonth(now);
  return true;
}

export interface Report {
  sales: number;
  /** Sales at full item prices, before any discount (quantity x price). */
  grossSales: number;
  /** Per-line discounts (includes quantity-promotion discounts). */
  lineDiscounts: number;
  /** Of which given by quantity promotions (percent / amount-off). */
  promoDiscounts: number;
  /** Retail value of free bonus units given by quantity promotions (not part of sales; their cost lowers profit). */
  bonusValue: number;
  /** Invoice-level discounts given on sales. */
  discounts: number;
  /** Extra charges (delivery, loading...) collected on sales. */
  extras: number;
  /**
   * **الضريبة المحصّلة، مش دخل** (١٩ ديسمبر ٢٠٢٦): كانت داخلة في `sales` و`extras` ومستبعدة من
   * الربح (`documentProfit`) — نفس الرقم بمعنيين في شاشتين. دلوقتي بتتجمّع في خانة لوحدها، و`sales`
   * و`extras` فضلوا زي ما هم بالحرف (المستخدم دفعها فعلًا، فالسطر اللي بيقوله «صافي البيع» مش بيتغيّر)،
   * والتقارير بتعرضها في سطر «ضريبة محصّلة (مش دخل)» — يعني معنى واحد في كل شاشة.
   */
  tax: number;
  returns: number;
  purchases: number;
  /**
   * مرتجع الشراء في نفس الفترة (بالإشارة الموجبة) — نفس فلتر `inRange` بتاع باقي الأرقام.
   * كان بيتحسب في الشاشة من كل الفواتير بلا فلتر فترة، فالكارت والورق يقولوا رقم سنة كاملة
   * جنب «مشتريات الشهر» (مراجعة ١٨ ديسمبر).
   */
  purchaseReturns: number;
  cashIn: number;
  /**
   * كاش رجع للعملاء في الفترة (مرتجعات اتردّ كاشها) — بالإشارة الموجبة، و`cashIn` ناقصه.
   * سطر لوحده في التقارير: «رد كاش لعميل» (قرار مينا، ٢٠ ديسمبر ٢٠٢٦).
   */
  refundCash: number;
  /**
   * Cash sales on their own: **إجمالي** فواتير البيع النقدي في الفترة.
   *
   * كانت `paid_amount`، وفاتورة نقدي ١٠٠٠ اتدفع فيها ١٢٠٠ كانت بتطلع «البيع النقدي ١٢٠٠» وهي
   * بيع ١٠٠٠ — الزيادة رصيد دائن للعميل مش بيع. قرار مينا: «الفاتورة النقدي بتساوي قيمة الفاتورة
   * كاملة» (٢٠ ديسمبر ٢٠٢٦). المحصّل (`cashIn`) هو اللي بيمشي على المدفوع.
   */
  cashSales: number;
  /** Credit sales on their own, at their full totals — what was sold on credit, not what was paid. */
  creditSales: number;
  /** Money collected from customers by receipt vouchers (not tied to an invoice). */
  collections: number;
  /** Money paid out to customers by payment vouchers — a line of its own, not a negative collection. */
  customerPaid: number;
  /** Money paid to suppliers by payment vouchers. */
  supplierPaid: number;
  creditOut: number;
  expenses: number;
  grossProfit: number;
  netProfit: number;
  count: number;
  /** Sale lines with no cost recorded at all: left out of grossProfit and counted here instead. */
  uncostedLines: number;
  /** What those lines sold for, so the report can say what it left out. */
  uncostedSales: number;
}

export type ProfitLine = { item: InvoiceItem; qty: number; profit: number };
export type DocumentProfit = {
  /** Signed profit of the whole document: a sale adds, a return takes back. */
  total: number;
  /** The same total split over the lines that have a cost; what the items screen adds up. */
  lines: ProfitLine[];
  uncostedLines: number;
  uncostedSales: number;
};

/**
 * The profit of one sale or return, the only place it is worked out. The reports, «حسب الأصناف» and
 * «حسب العميل» all read this, so a discount and a return move the same total on every screen.
 *
 * A sale: each costed line earns its total minus its cost, less its share of the invoice discount
 * and plus its share of the extra charges, shared by line value. A line with no cost is out of the
 * profit and takes its share with it, so a missing cost never drags the known lines down.
 * A return: the lines' profit is taken back and so is the share of the original invoice's discount
 * that the returned value represents. A return whose original is not at hand gets no share back.
 */
/**
 * الضريبة على الفاتورة: مجموع سطور الضريبة في `extra_charges`.
 * سطر الضريبة اسمه «ضريبة ١٤%» — نفس الدالة اللي بتكتبه (`tax.ts`)، عشان الاسم والمبلغ ما يفترقوش.
 */
export function taxOnInvoice(inv: { extra_charges?: Array<{ name?: string | null; amount?: unknown }> | null }): number {
  let sum = 0;
  for (const c of inv.extra_charges ?? []) {
    if (!isTaxLine(String(c?.name ?? ""))) continue;
    sum += Number(c?.amount) || 0;
  }
  return Math.round(sum * 100) / 100;
}

export function documentProfit(inv: Invoice, orig?: Invoice): DocumentProfit {
  const out: DocumentProfit = { total: 0, lines: [], uncostedLines: 0, uncostedSales: 0 };
  const isReturn = inv.invoice_type === "sale_return";
  const sign = isReturn ? -1 : 1;
  const its = inv.invoice_items ?? [];
  const value = its.reduce((sum, it) => sum + Number(it.total), 0);
  // What the invoice adds on top of the lines (extras, less discount) for a sale; for a return,
  // the discount share it earns back.
  let adjust = 0;
  if (isReturn) {
    const origValue = (orig?.invoice_items ?? []).reduce((sum, it) => sum + Number(it.total), 0);
    const origDiscount = orig ? invoiceDiscountOf(orig) : 0;
    // **نصيب المرتجع من خصم الأصل بيتقرّب لقرشين**: الشاشة بتعرض النصيب مقرّب (٣٣٫٣٣) والربح كان
    // بياخده خام (٣٣٫٣٣٣٣)، فربح الفاتورة يفرق عن مجموع بنودها بقرش (عيب ١٦، ١٨ ديسمبر ٢٠٢٦).
    if (orig && origDiscount > 0 && origValue > 0) adjust = round2(origDiscount * Math.min(1, value / origValue));
    // **المرتجع بيرجّع إضافته غير الضريبية كمان**: مسار البيع بيضيف `extra_charges` للربح (توصيل
    // ١٠٠ مثلًا)، ومسار المرتجع كان بيتعامل مع الخصم بس — فبيع ١٠ × ١٠٠ (تكلفة ٦٠) بإضافة ١٠٠
    // بيربح ٥٠٠، والمرتجع الكامل بيرجّع ٤٠٠، والصافي يفضل ١٠٠ ربح وهمي (عيب ١٤، ١٨ ديسمبر ٢٠٢٦).
    adjust -= (Number(inv.extra_total) || 0) - taxOnInvoice(inv);
  } else {
    // **الضريبة مش إيراد**: هي سطر في `extra_charges`، ولو دخلت في الربح بيعة ١٠٠٠ بتكلفة صفر
    // وضريبة ١٤٪ كانت تطلع ربح ١١٤٠، والمرتجع الكامل بيرجّع ربح البنود بس فيفضل ١٤٠ ربح وهمي.
    // بتتشال من الربح وبتفضل جوه «المبيعات» زي ما هي.
    const tax = taxOnInvoice(inv);
    adjust = (Number(inv.extra_total) || 0) - invoiceDiscountOf(inv) - tax;
  }
  if (its.length === 0) {
    // An invoice with no lines — one imported from the old program — has no line revenue and no cost
    // to weigh against it. Counting only its discount and extras as profit reported a loss that
    // never happened: its discount lowered the profit while its sales were never in it. It is
    // counted as uncosted instead, so the report names it and leaves it out of the profit, and the
    // invoice keeps its place in every total.
    out.uncostedLines += 1;
    out.uncostedSales += Number(inv.total);
    return out;
  }
  for (const it of its) {
    if (!lineHasCost(it)) {
      out.uncostedLines++;
      out.uncostedSales += Number(it.total);
      continue;
    }
    const share = value > 0 ? (adjust * Number(it.total)) / value : 0;
    const profit = sign * (Number(it.total) - Number(it.qty) * lineCost(it)) + share;
    out.lines.push({ item: it, qty: sign * Number(it.qty) * (Number(it.unit_factor) || 1), profit });
    out.total += profit;
  }
  return out;
}

/**
 * رقم المشتريات لوحده، بمرور واحد مباشر على نوع الفاتورة.
 *
 * الشاشة كانت بتبني **تقرير كامل تاني** على كل الفواتير عشان رقم واحد: ٣٠.١ مللي من ٦٧.٨ على
 * ١٠ آلاف فاتورة (٤٤٪ من الشاشة)، وعلى موبايل ٥-٨× أبطأ — يعني ~٢٠٠ مللي كل دوسة فلتر. الحساب
 * هنا **نفس سطور `buildReport` بالحرف**: شراء يزيد، مرتجع شراء ينقص، والفترة بتحكم بالتاريخ
 * ونفس `inRange` (بالـ`win`).
 */
export function purchasesInRange(
  invoices: Invoice[],
  range: ReportRange,
  now = new Date(),
  win?: RangeWindow | null,
): number {
  let n = 0;
  for (const inv of invoices) {
    if (!inRange(inv.created_at, range, now, win)) continue;
    const total = Number(inv.total);
    if (inv.invoice_type === "purchase") n += total;
    else if (inv.invoice_type === "purchase_return") n -= total;
  }
  return n;
}

export function buildReport(
  invoices: Invoice[],
  expenses: Expense[],
  products: Product[],
  range: ReportRange,
  now = new Date(),
  payments: Payment[] = [],
  win?: RangeWindow | null,
  /**
   * Invoices fetched only because a return in the window points at them. A return dated inside the
   * period often belongs to a sale dated before it, and without that sale the discount share the
   * return earns back is lost, so the period reads short.
   */
  refInvoices: Invoice[] = [],
  /**
   * **كل مستندات الشركة** لما `invoices` مقصوصة على جانب التقرير (٢٠ ديسمبر ٢٠٢٦).
   *
   * شاشة التقارير بتبني `r` على فواتير الجانب المختار: في تقرير المبيعات مفيش ولا فاتورة شراء،
   * فـ`supplierPaid` تطلع صفر — والرقم صح على تقرير المشتريات بس. القرار: رقم واحد لسطر واحد،
   * والكارت والورقة والواتساب كلهم من `r.supplierPaid`، فالفلوس اللي خرجت للموردين بتتحسب على كل
   * المستندات. العدّ والإجماليات بتفضل على جانب التقرير زي ما هي.
   */
  allDocs: Invoice[] = [],
): Report {
  const r: Report = { sales: 0, grossSales: 0, lineDiscounts: 0, promoDiscounts: 0, bonusValue: 0, discounts: 0, extras: 0, tax: 0, returns: 0, purchases: 0, purchaseReturns: 0, cashIn: 0, refundCash: 0, cashSales: 0, creditSales: 0, collections: 0, customerPaid: 0, supplierPaid: 0, creditOut: 0, expenses: 0, grossProfit: 0, netProfit: 0, count: 0, uncostedLines: 0, uncostedSales: 0 };

  /**
   * **مستند واحد = حركة واحدة في التقرير كمان** (٢٧ ديسمبر ٢٠٢٦، عيب «بيع زايد ١٠٠»).
   *
   * `invoiceBalance` و`statementRows` وأرصدة الأطراف بيمرّوا على `uniqueInvoicesByIdentity`،
   * و`buildReport` ما كانش بيمر عليها. فقايمة الجهاز اللي فيها نسخة الطابور ونسخة السيرفر لنفس
   * المستند (معرّفين مختلفين، رقم واحد) كانت بتتحسب مرتين في «بيع» و«إجمالي الآجل» و«قبل الخصم»،
   * ومرة واحدة في الأرصدة: ٦ فواتير ٣٬٠٥٠ + مرتجع ١٠٠ كان التقرير يقول «بيع ٣٬١٥٠» والصح ٣٬٠٥٠.
   *
   * نفس الدالة، نفس القاعدة: النوع + رقم المستند، والنسخة اللي الشاشة بتعرضها بتفضل.
   */
  const list = uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean));
  const refs = uniqueInvoicesByIdentity((refInvoices ?? []).filter(Boolean));
  const docs = uniqueInvoicesByIdentity((allDocs ?? []).filter(Boolean));
  const costMap = new Map<string, number>();
  for (const p of products) costMap.set(p.id, Number(p.cost_price) || 0);
  // **خريطة بالـid للمرتجع**: كل مرتجع كان بيلف على كل الفواتير يدوّر على أصله (٤٠٠ × ١٠٦٦٧).
  const invoiceById = new Map<string, Invoice>();
  for (const inv of list) invoiceById.set(inv.id, inv);
  for (const inv of refs) if (!invoiceById.has(inv.id)) invoiceById.set(inv.id, inv);
  for (const inv of list) {
    if (!inRange(inv.created_at, range, now, win)) continue;
    const total = Number(inv.total);
    if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") {
      r.sales += total;
      const its = inv.invoice_items ?? [];
      if (its.length === 0) r.grossSales += Number(inv.subtotal) || 0;
      for (const it of its) {
        const g = Number(it.qty) * Number(it.price);
        r.grossSales += g;
        r.lineDiscounts += Math.max(g - Number(it.total), 0);
        if (it.promo_kind === "bonus") r.bonusValue += Number(it.promo_discount) || 0;
        else if (it.promo_name) r.promoDiscounts += Number(it.promo_discount) || 0;
      }
      r.discounts += invoiceDiscountOf(inv);
      r.extras += Number(inv.extra_total) || 0;
      r.tax += taxOnInvoice(inv);
      r.count++;
      if (inv.invoice_type === "cash_sale") {
        /**
         * **المدفوع من القاعدة الواحدة** (٢٥ ديسمبر ٢٠٢٦): كان `Number(paid_amount) || total` —
         * ففاتورة نقدية جديدة بـ«المدفوع = ٠» كانت تتحسب **كاش ١٠٠٠** في التقارير، والكشف يقول
         * «مدفوع مع الفاتورة −١٠٠٠» وهي ما حصلتش. الفواتير القديمة زي ما هي (`paidOnInvoice` بتحفظ
         * لها القاعدة القديمة)، والجديدة بتقرا المدفوع الحقيقي.
         */
        r.cashIn += paidOnInvoice(inv);
        // البيع النقدي بقيمة الفاتورة كاملة، مش المدفوع.
        r.cashSales += total;
      } else {
        r.cashIn += Number(inv.paid_amount) || 0;
        // What was sold on credit, whole — not the part that was paid. «آجل مستحق» is the rest.
        r.creditSales += total;
        r.creditOut += total - (Number(inv.paid_amount) || 0);
      }
      // One profit rule for every screen: see documentProfit.
      const pr = documentProfit(inv);
      r.grossProfit += pr.total;
      r.uncostedLines += pr.uncostedLines;
      r.uncostedSales += pr.uncostedSales;
    } else if (inv.invoice_type === "sale_return") {
      r.returns += total;
      // **الكاش اللي رجع للعميل**: المحصّل بينزل بقيمته، وبيبان في سطر لوحده («رد كاش لعميل»).
      const cashBack = Number(inv.refund_cash) || 0;
      if (cashBack > 0) {
        /**
         * **الكاش اللي رجع بيتخصم من المحصّل في مكان واحد** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٤٥).
         *
         * ٢٢ ديسمبر اتشال الخصم من هنا بحجة إن «السند هو المسار الوحيد اللي بيحرّك الفلوس» —
         * بس في الوضع المحلي مفيش سند بيتكتب أصلاً (السيرفر هو اللي بيكتبه جوه الحفظ)، فالنتيجة
         * كانت محصّل ما بينزلش خالص: مرتجع ٣٠ كاش على محصّل ٤٠ كان يفضل ٤٠.
         *
         * القاعدة دلوقتي: **الفاتورة هي المسار الوحيد** — `refund_cash` بيتخصم هنا، وسند الصرف
         * السالب اللي بيكتبه السيرفر ما بيتعدّش تحصيل تحت (شوف `for (const p of payments)`).
         * نفس الرقم قبل المزامنة وبعدها، ومفيش خصم مزدوج في أي حالة.
         */
        r.refundCash += cashBack;
        r.cashIn -= cashBack;
      }
      // ضريبة المرتجع بتقلّل الضريبة المحصّلة (الفلوس رجعت للعميل).
      r.tax -= taxOnInvoice(inv);
      const orig = inv.ref_invoice_id
        ? invoiceById.get(inv.ref_invoice_id)
        : undefined;
      const pr = documentProfit(inv, orig);
      r.grossProfit += pr.total;
      r.uncostedLines += pr.uncostedLines;
      // **قيمة البند كمان**: كان بيتضاف العدد بلا القيمة، فالبانر يقول «١ بند (بقيمة ٠٫٠٠)»
      // والقايمة اللي بيفتحها تعرض −١٠ ج.م (مراجعة ١٨ ديسمبر ٢٠٢٦).
      r.uncostedSales += pr.uncostedSales;
    } else if (inv.invoice_type === "purchase") {
      r.purchases += total;
      // **المدفوع مع الفاتورة** (٢٠ ديسمبر ٢٠٢٦): تقرير المشتريات كان بيجمع سندات الصرف بس، فشراء
      // نقدي ٤٥٠ مدفوع كامل كان يطلع «مدفوعات للموردين ٠» والفرق يبان كأنه آجل. جانب العملاء بيعمل
      // كده من الأول (`cashIn` بياخد `paid_amount`)، والطرفين بقوا بنفس القاعدة.
      r.supplierPaid += Number(inv.paid_amount) || 0;
    } else if (inv.invoice_type === "purchase_return") {
      r.purchases -= total;
      r.purchaseReturns += total;
      // فلوس رجعت من المورد مع المرتجع: بتنزل من المدفوع.
      // **الكاش في `refund_cash` مش في `paid_amount`** (٢٠ ديسمبر ٢٠٢٦): `paidAmountOnSave` بترجّع
      // صفر لأي مرتجع، فالسطر ده كان بيخصم صفر دايمًا. جانب البيع بيعملها صح من الأول.
      r.supplierPaid -= (Number(inv.paid_amount) || 0) + (Number(inv.refund_cash) || 0);
    }
  }
  // المدفوع للموردين على كل المستندات، مش على جانب التقرير. `payments` تحت بتضيف السندات عليه.
  if (allDocs.length > 0) {
    r.supplierPaid = 0;
    for (const inv of docs) {
      if (!inRange(inv.created_at, range, now, win)) continue;
      if (inv.invoice_type === "purchase") r.supplierPaid += Number(inv.paid_amount) || 0;
      else if (inv.invoice_type === "purchase_return") r.supplierPaid -= (Number(inv.paid_amount) || 0) + (Number(inv.refund_cash) || 0);
    }
  }
  for (const p of payments) {
    if (!inRange(p.created_at, range, now, win)) continue;
    /**
     * **سند صرف المرتجع مش تحصيل** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٤٥).
     *
     * حفظ المرتجع الكاش بيكتب سند صرف بمبلغ **سالب** للعميل جوه نفس الحفظ
     * (`20261212120000_return_refund_kind.sql:193`). والمرتجع نفسه شايل `refund_cash` اللي بيتخصم
     * من المحصّل فوق. فلو السند السالب اتعدّ تحصيل بالسالب كمان، الكاش الواحد بيتخصم مرتين، والرقم
     * يتغيّر لوحده لما السند يوصل. المسار الوحيد للخصم هو `refund_cash`.
     *
     * السندات اليدوية (سند استرداد باتجاه `out`) مالهاش `refund_cash`، فبتفضل محسوبة هنا زي ما هي.
     */
    if (p.party_type === "customer" && Number(p.amount) < 0) continue;
    /**
     * **سند ردّ كاش المورد** (٢٥ ديسمبر ٢٠٢٦): نفس العيب اللي اتصلح للعميل، على جانب المورد.
     * السيرفر بيكتب سند المورد **بمبلغ موجب واتجاه `in`** (`20261212120000_return_refund_kind.sql:196`)،
     * والمرتجع نفسه شايل `refund_cash` اللي بيتخصم من «المدفوع للموردين» فوق. فالنتيجة كانت الخصم
     * مرتين: مرتجع شراء ٢٠٠ بكاش ٢٠٠ كان ينقص ٤٠٠.
     *
     * الشرط هنا مش الشكل لوحده: لازم يكون في **مرتجع شراء لنفس المورد في نفس الفترة بنفس مبلغ
     * `refund_cash`** — عشان السند اليدوي (استرداد من مورد بلا مرتجع) يفضل محسوب زي ما هو.
     */
    if (p.party_type === "supplier" && Number(p.amount) > 0 && directionOf(p) === "in") {
      const refunded = Math.abs(Number(p.amount) || 0);
      // نفس مصدر الرقم: `allDocs` لما الشاشة بتبعتها، وإلا فواتير التقرير نفسها — كده أي مستدعي
      // (تقرير، تصدير، تست) بياخد نفس النتيجة بدل ما الرقم يتغيّر مع اللي نادى.
      const matched = (allDocs.length > 0 ? allDocs : invoices).some(
        (d) =>
          d.invoice_type === "purchase_return" &&
          d.party_id === p.party_id &&
          Math.abs((Number(d.refund_cash) || 0) - refunded) < 0.005 &&
          inRange(d.created_at, range, now, win),
      );
      if (matched) continue;
    }
    // Net of refunds: a voucher in the opposite direction takes the money back out.
    const cash = -voucherEffect(p.party_type, p.direction, p.amount);
    /**
     * **سند صرف العميل فلوس خرجت، مش تحصيل بالسالب** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع: تحصيلات ٣٤٥
     * والمفروض ٤٠٠، و«اللي صرفه» ٠ والمفروض ٥٥ — ٣٤٥ = ٤٠٠ − ٥٥). `voucherEffect` بترجّع موجب
     * لسند `out`، فكان بيتخصم من التحصيلات بدل ما يتحسب في خانته. التحصيلات بقت سندات `in` بس،
     * والفلوس الخارجة ليها خانتها (`customerPaid`) — والمجموع (تحصيلات − صرف) ما اتغيّرش.
     */
    if (p.party_type === "customer") {
      /**
       * **الاتجاه من `directionOf`، مش من الخام** (٢٧ ديسمبر ٢٠٢٧، قياس السندات السبعة: الخمسة اللي
       * كتبهم الموبايل `direction` فيهم **المفتاح مش موجود خالص**، فقراءة الخام كانت بتعاملهم
       * بقاعدة مختلفة عن `/payments` — تحصيلات ٤٤٥ في التقارير و٥٠٠ في `/payments` لنفس السندات).
       * القاعدة: دالة واحدة (`directionOf`) هي الحكم، والطرف هو اللي بيحدد الطبيعي.
       */
      if (directionOf({ party_type: p.party_type, direction: p.direction }) === "out") r.customerPaid += Math.abs(Number(p.amount) || 0);
      else r.collections += cash;
    } else r.supplierPaid += cash;
  }
  r.cashIn += r.collections;
  /**
   * **المحصّل ما ينزلش تحت الصفر** (٢٥ ديسمبر ٢٠٢٦، مراجعة الفلوس): مرتجع كاش ١٥٠ لعميل رصيده ٠
   * كان بيطلّع «إجمالي المحصّل من العملاء = −١٥٠» على التقارير — رقم سالب مالوش سطر يفسّره، ومينا
   * بيقارن أرقامه بالبرنامج القديم. الرد نفسه ليه سطره («رد كاش لعميل» من `refundCash`)، فالمحصّل
   * بيقف عند صفر. مفيش صفر صامت: اللي رجع باين في سطره بالرقم.
   */
  if (r.cashIn < 0) r.cashIn = 0;
  r.expenses = expenses.filter((e) => inRange(e.created_at, range, now, win)).reduce((s, e) => s + Number(e.amount), 0);
  r.netProfit = r.grossProfit - r.expenses;
  return r;
}

/** Cost basis of one line: the stored unit cost when it is above zero, else the product's current cost scaled to the line's unit. */
export function lineCost(it: InvoiceItem): number {
  // The cost frozen on the line when it was saved, and nothing else. The product's card cost is a
  // figure that changes today; reading it here would rewrite the profit of a past period every time
  // a purchase price moves. A line that stored no cost stays uncosted and is counted as such, so
  // the screen names it and he fixes the item himself.
  const stored = it.unit_cost != null ? Number(it.unit_cost) : 0;
  return stored > 0 ? stored : 0;
}

/**
 * The cost to compare against RIGHT NOW, while a sale is being written: the stored snapshot if the
 * line has one, otherwise the item's current card cost scaled to the line's unit. Only the live
 * checks use this (the below-cost alert while he is still editing). Past figures never do: they
 * read lineCost(), so a price change today cannot move an old period.
 */
export function liveLineCost(it: InvoiceItem, costMap: Map<string, number>): number {
  const stored = it.unit_cost != null ? Number(it.unit_cost) : 0;
  if (stored > 0) return stored;
  return (costMap.get(it.product_id ?? "") ?? 0) * (Number(it.unit_factor) || 1);
}

/** How a sale price sits against what the item cost: below it, or exactly at it. */
export interface PriceVsCost {
  kind: "below" | "at";
  /** The price actually taken per unit, after the line's own discount. */
  net: number;
  /** What that unit cost. */
  cost: number;
  /** How much under cost, per unit. Zero when it is exactly at cost. */
  diff: number;
}

/**
 * The check behind the warning on a sale line: selling at or below cost loses money on every unit,
 * and the man should see it on the line he is typing, not find it in the profit report later.
 * A line discount counts, because that is money he does not take. No cost on the item means no
 * warning: a zero cost is an item nobody priced for purchase, not a free one.
 */
export function priceVsCost(price: number, unitCost: number, lineDiscountPct = 0): PriceVsCost | null {
  const cost = Number(unitCost) || 0;
  if (cost <= 0) return null;
  const pct = Math.min(Math.max(Number(lineDiscountPct) || 0, 0), 100);
  const net = round2((Number(price) || 0) * (1 - pct / 100));
  // **المساوي مش أقل** (٢٥ ديسمبر ٢٠٢٦، vc286): تحذير «لا يمكن البيع بأقل من التكلفة» كان بيطلع
  // على البيع بسعر التكلفة بالحرف (١٠ شراء و١٠ بيع)، والمندوب يفتكر إنه بيبيع بخسارة وهو مش كده.
  /**
   * **المقارنة على القرش، مش على الكسر** (٣٠ ديسمبر ٢٠٢٦): سعر شراء ٣٨٫٧٢٢٨ (ناتج قسمة بند شراء على
   * معامله) وسعر بيع ٣٨٫٧٢ — الفرق ٢٨ قرش جزء من ألف جنيه، وكان بيطلع سطر «اتبيع أقل من التكلفة».
   * الرقمين اللي بيتقارنوا هما اللي بيتعرضوا: التقريب لقرشين قبل المقارنة.
   */
  if (net >= round2(cost)) return null;
  return { kind: "below", net, cost: round2(cost), diff: round2(cost - net) };
}

/** One sale line that went out at or below what the item cost. */
export interface BelowCostLine {
  name: string;
  /** What was taken per unit, after the line discount. */
  price: number;
  /** What that unit cost. */
  cost: number;
  /** How much under cost, per unit. Zero when it went at exactly cost. */
  diff: number;
}

/** The sale lines of an invoice sold at or below cost, for the alert the manager and owner get. */
export function belowCostLines(items: InvoiceItem[], costById: Map<string, number>): BelowCostLine[] {
  const out: BelowCostLine[] = [];
  for (const it of items) {
    const warn = priceVsCost(Number(it.price) || 0, liveLineCost(it, costById), Number(it.discount) || 0);
    if (warn) out.push({ name: it.product_name, price: warn.net, cost: warn.cost, diff: warn.diff });
  }
  return out;
}

/**
 * True when a line has a cost worth using: a stored snapshot, or a product cost that is not zero.
 * A zero cost is what an item that was never priced for purchase looks like, so it counts as none.
 */
export function lineHasCost(it: InvoiceItem): boolean {
  return lineCost(it) > 0;
}

/** Profit of one line: net revenue (after its line/promo discount) minus cost. Free bonus units count at cost. */
export function lineProfit(it: InvoiceItem): number {
  return Number(it.total) - Number(it.qty) * lineCost(it);
}

export interface UncostedItem {
  /** The item these lines belong to, so the screen can open it and take its purchase cost. */
  productId: string | null;
  name: string;
  /** Sale lines left out of the profit because no cost was recorded for them. */
  lines: number;
  /** Base units sold on those lines, returns subtracted. */
  qty: number;
  /** What those lines sold for, so the profit report can say what it left out. */
  sales: number;
  /**
   * **صنف في المخزن بسعر شراء صفر ومبيعش** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: صنف له رصيد وسعره صفر
   * مش ظاهر في الشاشة). الشاشة كانت بتعدّ بنود الفواتير بس، فالصنف اللي لسه ما اتباعش ما بيظهرش
   * أبدًا — والتكلفة بتاعته تفضل صفر في تقرير الربح أول ما يتباع. الصف ده مالوش بنود: `lines: 0`.
   */
  stockOnly?: boolean;
}

/**
 * The items whose sale lines carry no cost, so the profit report leaves them out.
 * Same rule as buildReport: no stored line cost and no product cost means uncosted.
 */
export function uncostedItems(invoices: Invoice[], products: Product[], range: ReportRange, now = new Date(), win?: RangeWindow | null, costOf?: (p: Product) => number): UncostedItem[] {
  const costMap = new Map<string, number>();
  const nameById = new Map<string, string>();
  for (const p of products) {
    costMap.set(p.id, costOf ? costOf(p) : Number(p.cost_price) || 0);
    nameById.set(p.id, p.name);
  }
  const out = new Map<string, UncostedItem>();
  for (const inv of invoices) {
    if (!inRange(inv.created_at, range, now, win)) continue;
    const sign = inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale" ? 1 : inv.invoice_type === "sale_return" ? -1 : 0;
    if (!sign) continue;
    for (const it of inv.invoice_items ?? []) {
      if (lineHasCost(it)) continue;
      const key = it.product_id ?? `name:${it.product_name}`;
      const cur = out.get(key) ?? {
        productId: it.product_id ?? null,
        name: nameById.get(it.product_id ?? "") ?? it.product_name,
        lines: 0,
        qty: 0,
        sales: 0,
      };
      cur.lines += 1;
      cur.qty += sign * Number(it.qty) * (Number(it.unit_factor) || 1);
      cur.sales += sign * Number(it.total);
      out.set(key, cur);
    }
  }
  /**
   * **الأصناف اللي في المخزن وسعرها صفر** (٢٥ ديسمبر ٢٠٢٦): الشاشة اسمها «بنود من غير تكلفة»، لكن
   * الصنف اللي لسه ما اتباعش مالهوش بنود — فما كانش بيظهر خالص، والتكلفة بتاعته تفضل صفر أول ما
   * يتباع. الصنف اللي له رصيد (`qty > 0`) وسعر شراء صفر بيتضاف كصف بدون بنود.
   */
  for (const p of products) {
    const id = String(p.id ?? "");
    if (!id || out.has(id)) continue;
    if ((costMap.get(id) ?? 0) > 0) continue;
    if ((Number((p as { qty?: number }).qty) || 0) <= 0) continue;
    out.set(id, {
      productId: id,
      name: p.name,
      lines: 0,
      qty: Number((p as { qty?: number }).qty) || 0,
      sales: 0,
      stockOnly: true,
    });
  }
  return [...out.values()].sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name, "ar"));
}

export interface Movement {
  /** "transfer" rows move stock between warehouses: they change no total, so inQty/outQty are 0. */
  kind?: "invoice" | "transfer";
  transferNote?: string;
  transferQty?: number;
  invoiceId: string;
  number: string | null;
  date: string;
  type: InvoiceType;
  party: string | null;
  price: number;
  total: number;
  inQty: number;
  outQty: number;
  /** معامل الوحدة اللي اتباعت بيها، واسمها — عشان السطر يقول ٦ كرتونة × ١٢ = ٧٢. */
  unitFactor: number;
  unit?: string | null;
}

export function productMovements(productId: string, invoices: Invoice[], includeUnapplied = false): Movement[] {
  const rows: Movement[] = [];
  for (const inv of invoices) {
    /**
     * **الفاتورة المحلية بتحرّك المخزون فعلاً** (٢٣ ديسمبر ٢٠٢٦): على الجهاز الحفظ ما بيطبّقش الرصيد
     * (`APPLY_STOCK_ON_SAVE` مقفول)، فكل فاتورة محفوظة عندها `stock_applied: false` — ومعناها هنا
     * «ما لمستش المخزون» فكانت بتتشال من «داخل/خارج» ومن سلسلة الرصيد، والصنف يفضل صفر.
     */
    /**
     * **المستند اللي حركته متطبقة على الرصيد المخزّن ما بيتعدّش تاني** (٢٨ ديسمبر ٢٠٢٦، قرار مينا:
     * «الصح رقم المخزون»). `stock_applied: true` معناها إن `products.qty` شايل الحركة دي خلاص —
     * فجمعها هنا فوقه هو اللي خلّى «داخل/خارج» وسلسلة الرصيد يقولوا ١٬٩٥٤ لصنف رصيده ١٢٤.
     *
     * `includeUnapplied` بقت تعني: هات المستندات اللي **لسه ما اتطبقتش** كمان (الطابور) — وهي
     * اللي بتتحسب على الرصيد. المطبّق بيتشال من الحساب، ويفضل في القايمة كسجل للعرض بس.
     */
    if (inv.stock_applied === true) continue;
    if (inv.stock_applied === false && !includeUnapplied) continue;
    for (const it of inv.invoice_items ?? []) {
      if (it.product_id !== productId) continue;
      const qty = Number(it.qty);
      const incoming = stockSign(inv.invoice_type) === 1;
      rows.push({
        invoiceId: inv.id,
        number: inv.number,
        date: inv.created_at,
        type: inv.invoice_type,
        party: inv.party_name,
        price: Number(it.price),
        total: Number(it.total),
        inQty: incoming ? qty : 0,
        outQty: incoming ? 0 : qty,
        unitFactor: Number(it.unit_factor) || 1,
        unit: it.unit ?? null,
      });
    }
  }
  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return rows;
}

/**
 * One list for the item's whole history: a count, a hand-typed quantity, an invoice and a transfer
 * in the same order on the page, and every line starting where the one above it ended.
 *
 * Time alone is not enough. A count typed while the phone was offline is written at the time it was
 * typed and lands on the server later, so sorting by time put a 06:34 count above an 08:00 invoice
 * that was applied before it: the chain read 115 → 95 → 85 → 95, and the last line disagreed with
 * the quantity on the item. The log rows carry their own before and after, so the chain is rebuilt
 * from those numbers: at each step the line whose `before` equals the running balance goes next, and
 * an invoice that fits nowhere in the log goes in at its own time.
 */
export type ChainRow<L, M> =
  | { kind: "log"; date: string; log: L; after: number }
  | { kind: "move"; date: string; move: M; after: number };

export function movementChain<
  L extends { created_at: string; applied_at?: string | null; qty_before: number; qty_after: number },
  M extends { date: string; inQty: number; outQty: number },
>(
  currentQty: number,
  log: L[],
  moves: M[],
  /**
   * الافتتاحي المسجّل في السجل (`kind: "opening"`)، لو موجود (٢٠ ديسمبر ٢٠٢٦).
   *
   * من غيره الافتتاحي = الرصيد الحالي − الحركات، فأي حركة الرصيد بيحسبها والقايمة ما شافتهاش
   * (صف استيراد، حركة خارج الفترة، سطر الطابور) بتظهر كرقم افتتاحي مخترع. شاشة «فحص الأرصدة»
   * بتقرا السطر المسجّل، فالشاشتين كانوا يقولوا ٢٠ و٢٣ لنفس الصنف.
   */
  recordedOpening?: number | null,
): { rows: Array<ChainRow<L, M>>; opening: number; closing: number; broken: boolean } {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const same = (a: number, b: number) => Math.abs(round(a) - round(b)) < 0.0005;
  // كل الأثر بوحدة الأساس: الرصيد اللي السلسلة بتمشي عليه بالوحدة الأساسية.
  const effect = (m: M) => baseQtyOf(m, m.inQty) - baseQtyOf(m, m.outQty);
  /**
   * **صف بلا «قبل/بعد» ما بيكسرش السلسلة** (٢٨ ديسمبر ٢٠٢٦): صف الجرد في قاعدة مينا متسجل بـ
   * `qty_before: null` و`qty_after: null`، فمجموع السجل كان `NaN` ⇒ الافتتاحي `NaN` ⇒ كل سطر
   * «الرصيد بعد: ٠» والسلسلة `broken`. الصفوف دي بتتخطى في الحساب (وزيها اللي مش رقم)، واللي ليه
   * رقمين بيتحسب عادي.
   */
  const usable = log.filter((l) => Number.isFinite(Number(l.qty_before)) && Number.isFinite(Number(l.qty_after)));
  const total =
    usable.reduce((sum, l) => sum + (Number(l.qty_after) - Number(l.qty_before)), 0) +
    moves.reduce((sum, m) => sum + effect(m), 0);
  const opening =
    recordedOpening === undefined || recordedOpening === null
      ? round((Number(currentQty) || 0) - total)
      : round(Number(recordedOpening) || 0);

  const appliedOf = (l: { created_at: string; applied_at?: string | null }) => l.applied_at || l.created_at;
  const leftLog = [...usable].sort((a, b) => new Date(appliedOf(a)).getTime() - new Date(appliedOf(b)).getTime());
  const leftMoves = [...moves].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const rows: Array<ChainRow<L, M>> = [];
  let running = opening;
  let broken = false;
  while (leftLog.length || leftMoves.length) {
    const at = leftLog.findIndex((l) => same(Number(l.qty_before), running));
    if (at >= 0) {
      const l = leftLog.splice(at, 1)[0]!;
      running = round(Number(l.qty_after));
      rows.push({ kind: "log", date: appliedOf(l), log: l, after: running });
      continue;
    }
    /**
     * **الجرد بيمشي على الرصيد، مش بيتعلق** (٢٨ ديسمبر ٢٠٢٦): صف الجرد اللي جاي من الطابور بيقول
     * «الرصيد بقى ١٢٤» — رقم مطلق مش فرق. لو مفيش صف سجل يبدأ من الرصيد الحالي، الجرد نفسه هو
     * اللي بيمشي عليه، بدل ما السلسلة تتكسر والافتتاحي يطلع رقم مخترع.
     */
    const countAt = leftLog.findIndex(
      (l) => String((l as { kind?: string }).kind ?? "") === "count" && Number.isFinite(Number(l.qty_after)),
    );
    if (countAt >= 0) {
      const l = leftLog[countAt]!;
      const beforeNextMove = !leftMoves.length || new Date(appliedOf(l)).getTime() <= new Date(leftMoves[0]!.date).getTime();
      if (beforeNextMove) {
        leftLog.splice(countAt, 1);
        running = round(Number(l.qty_after));
        rows.push({ kind: "log", date: appliedOf(l), log: l, after: running });
        continue;
      }
    }
    if (leftMoves.length) {
      const m = leftMoves.shift()!;
      running = round(running + effect(m));
      rows.push({ kind: "move", date: m.date, move: m, after: running });
      continue;
    }
    // No invoice left and no log row starts where the balance stands: the log does not explain this
    // item. Keep the rest in time order rather than dropping it, so nothing disappears from the page,
    // and say so — a chain that reads straight while the numbers do not is worse than a warning.
    broken = true;
    for (const l of leftLog.splice(0)) {
      running = round(Number(l.qty_after));
      rows.push({ kind: "log", date: appliedOf(l), log: l, after: running });
    }
  }
  return { rows, opening, closing: running, broken };
}

/**
 * What the item's quantity holds that no dated line explains: opening stock, hand edits of the
 * quantity, a restored backup, reversals. Shown as its own line instead of hiding inside the
 * period's opening balance. Zero when the lines add up to the quantity.
 */
export function unexplainedStock(currentQty: number, moves: MovementLike[]): number {
  const net = moves.reduce((sum, m) => sum + baseQtyOf(m, m.inQty) - baseQtyOf(m, m.outQty), 0);
  const diff = Math.round((currentQty - net) * 1000) / 1000;
  return Math.abs(diff) < 0.0005 ? 0 : diff;
}

/** Warehouse transfers of one item as zero-quantity rows for the movement list. */
export function transferMovements(productId: string, transfers: Array<{ id: string; product_id: string; from_warehouse: string; to_warehouse: string; qty: number; created_at: string }>, warehouseName: (id: string) => string): Movement[] {
  return transfers
    .filter((tr) => tr.product_id === productId)
    .map((tr) => ({
      kind: "transfer" as const,
      transferNote: `${warehouseName(tr.from_warehouse)} ← ${warehouseName(tr.to_warehouse)}`,
      transferQty: Number(tr.qty),
      invoiceId: tr.id,
      number: null,
      date: tr.created_at,
      type: "cash_sale" as InvoiceType,
      party: null,
      // التحويل بين المخازن ما بيغيّرش رصيد الصنف الكلي، فمعامله ١ وأثره صفر.
      unitFactor: 1,
      unit: null,
      price: 0,
      total: 0,
      inQty: 0,
      outQty: 0,
    }));
}

/**
 * حركات الصنف اللي لسه على الجهاز: فاتورة في الطابور أو تحويل ما اترفعش.
 *
 * شاشة «حركة الصنف» كانت بتجيب سطورها من السيرفر بس (`productMovementsQuery` و
 * `productTransfersQuery`)، فالكمية بقت صح (من الطابور) والسطر اللي شرحها مش موجود — يعني رصيد
 * اتغيّر من غير حركة تشرحه (مراجعة حركة المخزون، 16 ديسمبر 2026). السطور دي بتتضاف بنفس الشكل
 * اللي السطور الجاية من السيرفر بيه، فالسلسلة والطباعة ما بيفرقوش.
 */
export function pendingMovementRows(
  productId: string,
  pending: Array<{
    id: string;
    invoice_type: InvoiceType;
    created_at: string;
    party_name?: string | null;
    invoice_items?: Array<{ product_id?: string | null; qty: number; price?: number | null; total?: number | null; unit_factor?: number | null; unit?: string | null }> | null;
  }>,
  transfers: Array<{ qid: string; from: string; to: string; qty: number; createdAt: number }>,
  warehouseName: (id: string) => string,
): Movement[] {
  const rows: Movement[] = [];
  for (const inv of pending) {
    for (const it of inv.invoice_items ?? []) {
      if (it.product_id !== productId) continue;
      const qty = Number(it.qty) || 0;
      const incoming = stockSign(inv.invoice_type) === 1;
      rows.push({
        invoiceId: inv.id,
        number: null,
        date: inv.created_at,
        type: inv.invoice_type,
        party: inv.party_name ?? null,
        price: Number(it.price) || 0,
        total: Number(it.total) || 0,
        inQty: incoming ? qty : 0,
        outQty: incoming ? 0 : qty,
        unitFactor: Number(it.unit_factor) || 1,
        unit: it.unit ?? null,
      });
    }
  }
  for (const tr of transfers) {
    rows.push({
      kind: "transfer",
      transferNote: `${warehouseName(tr.from)} ← ${warehouseName(tr.to)}`,
      transferQty: Math.abs(Number(tr.qty) || 0),
      invoiceId: tr.qid,
      number: null,
      date: new Date(tr.createdAt).toISOString(),
      type: "cash_sale",
      party: null,
      unitFactor: 1,
      unit: null,
      price: 0,
      total: 0,
      inQty: 0,
      outQty: 0,
    });
  }
  rows.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return rows;
}

/** Last price each product was sold at to a given party (newest sale wins). */
export function lastPartyPrices(
  partyId: string,
  invoices: Invoice[],
  types: InvoiceType[] = ["cash_sale", "credit_sale"],
): Map<string, number> {
  const map = new Map<string, number>();
  const sorted = [...invoices]
    .filter((i) => i.party_id === partyId && types.includes(i.invoice_type))
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  // **السعر لكل وحدة أساس**: العميل اشترى كرتونة بـ٢٤٠ (معامل ١٢، القطعة ٢٥)، والفاتورة الجديدة
  // لقطعة واحدة كانت تاخد ٢٤٠ — ×١٢ (مراجعة ٦/١٠٠، ١٨ ديسمبر ٢٠٢٦). نفس اللي `purchase-price.ts`
  // بيعمله للشراء بالحرف.
  for (const inv of sorted)
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      const price = Number(it.price);
      const factor = Number(it.unit_factor) || 1;
      map.set(it.product_id, Math.round((price / factor) * 10000) / 10000);
    }
  return map;
}

/**
 * Last NET unit price each product was actually charged at in dealings with a given party
 * (line price after its discount percentage — quantity-promotion discounts are stored in that
 * same percentage, so the net already includes them). Free bonus units (price 0) never count
 * as a price reference. Newest invoice wins. Used to price standalone returns at the original deal.
 */
export function lastPartyNetPrices(partyId: string, invoices: Invoice[], types: InvoiceType[]): Map<string, number> {
  const map = new Map<string, number>();
  const sorted = [...invoices]
    .filter((i) => i.party_id === partyId && types.includes(i.invoice_type))
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  for (const inv of sorted)
    for (const it of inv.invoice_items ?? []) {
      if (!it.product_id) continue;
      const price = Number(it.price);
      if (!(price > 0)) continue; // free bonus units are not a price reference
      const d = Math.min(Math.max(Number(it.discount) || 0, 0), 100);
      // نفس القاعدة: الصافي لكل وحدة أساس، مش لسطر الكرتونة.
      const factor = Number(it.unit_factor) || 1;
      map.set(it.product_id, Math.round(((price * (1 - d / 100)) / factor) * 10000) / 10000);
    }
  return map;
}

export interface InvoiceBalance {
  previous: number;
  /** Change this invoice makes to the party's balance (returns are negative). */
  effect: number;
  /** Unpaid part of this invoice alone (0 for returns). Never negative. */
  remaining: number;
  /**
   * Money paid past this invoice. It is not a debt and it is not a negative «remaining»: it settles
   * the party's old balance, which is already inside `current`. مثال مينا: عليه ١٠٠٠٠، فاتورة ٥٠٠٠،
   * دفع ٧٠٠٠ → الباقي من الفاتورة ٠، والزيادة ٢٠٠٠ بتتخصم من القديم، والحساب الحالي ٨٠٠٠.
   */
  overpaid?: number;
  current: number;
  /**
   * **رصيد الطرف النهاردة** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): مجموع حركات الحساب كلها — كل الفواتير
   * وكل السندات — يعني الرقم اللي آخر سطر في كشف الحساب بيقف عليه. الورق بيطبع ده كآخر سطر، مش
   * «الرصيد بعد الفاتورة»: عميل مخالص كان بياخد ورقة مكتوب فيها «بعد الفاتورة ٥٬٥٠٠» فيفتكره لسه عليه.
   */
  closing?: number;
  /** Set when the figures come from the copy on the device: when that copy was saved («HH:MM»). */
  asOf?: string;
}

/**
 * Party account as of an invoice: balance before it, its effect, and the balance right after it.
 *
 * The movements are the statement's own movements, in the statement's own order (invoices first,
 * then vouchers, each as the caller listed them, sorted by time). Reading only the rows strictly
 * older than this invoice dropped everything written in the same second: every invoice of one day
 * carries the same noon stamp, and a collected cheque is stamped at noon of its due date too. A
 * customer with two sales that day then saw a «الحساب السابق» that left the first one out, and the
 * paper disagreed with the statement for the same account.
 */
/**
 * أثر المرتجع على حساب الطرف: البضاعة رجعت (بينقص اللي عليه بقيمة المرتجع)، والفلوس اللي رجعت معاها
 * كاش بتلغي الجزء ده من الأثر — لأن اللي أخد فلوسه مابقاش عليه حاجة منها. نفس القاعدة اللي الشاشة
 * بتحسبها، في مكان واحد، عشان الورقة والشاشة مايقدروش يختلفوا.
 */
export function returnAccountEffect(inv: { total?: number | null; refund_cash?: number | null }): number {
  const total = Number(inv.total) || 0;
  const cash = Math.max(Number(inv.refund_cash) || 0, 0);
  return round2(-total + cash);
}

/**
 * اللي بيتخصم من حساب الطرف بسبب مرتجع = قيمة المرتجع **ناقص الكاش اللي رجع معاه** (٢٠ ديسمبر ٢٠٢٦).
 *
 * `returnAccountEffect` بالسالب. كل مكان بيحسب «دائن» لمرتجع لازم يمشي على القاعدة دي؛ أي مكان
 * بياخد `total` لوحده بيكبّر الدين بمقدار الكاش اللي رجع — وده اللي كان بيخلّي كشف الحساب يقول
 * ٣٠٠ وبلوك الفاتورة يقول ٥٠٠ لنفس الحساب.
 */
export function returnCredit(inv: { total?: number | null; refund_cash?: number | null }): number {
  return round2(-returnAccountEffect(inv));
}

/**
 * اللي اتحصّل على فاتورة معيّنة بسند قبض **مربوط بيها** (`payments.invoice_id`).
 *
 * `paid_amount` على الفاتورة ما بيتغيّرش لما سند يتسجل من كشف الحساب؛ الربط في العمود. الشاشة
 * والورق بيخصموه (`invoiceBalance`)، لكن **قايمة الفواتير** كانت بتحسب `total − paid_amount` بس:
 * فاتورة آجلة ١٠٠٠ وسند ٤٠٠ مربوط بيها كانت تفضل «غير مدفوعة» في القايمة والفلتر وإكسل، واللي
 * دفعها كاملة يفضل في «غير المدفوع» بباقي ١٠٠٠ (١٨ ديسمبر ٢٠٢٦).
 */
export function linkedPaidToInvoice(invoiceId: string, payments: Payment[] = [], partyType: PartyType = "customer"): number {
  // **الاتجاه لوحده مش إجابة** (مراجعة الفلوس، ١٩ ديسمبر ٢٠٢٦). «السند ده بيقلّل الدين؟» بتختلف
  // حسب الطرف: العميل بيسدّد بسند `in`، والمورد بيسدّد بسند `out`. الفلتر القديم (`direction !== "out"`)
  // كان مكتوب للعميل بس، فسند دفع المورد المربوط بفاتورة شراء كان بيتجاهَل: فاتورة شراء ٥٬٠٠٠
  // مدفوع ٢٬٠٠٠ + سند ٢٬٠٠٠ مربوط بيها كانت تطبع «الباقي ٣٬٠٠٠» والصح ١٬٠٠٠.
  // وسند الاسترداد (`out` للعميل، `in` للمورد) بيزوّد الباقي بدل ما يقلّله، فإشارته سالبة هنا.
  // **السند بلا اتجاه** (٢٧ ديسمبر ٢٠٢٦، مينا: «المدفوع −100 والباقي 600»): السندات القديمة كلها
  // `direction: null`، والقاعدة الخام `p.direction === "out"` كانت بتطلع `false` للمورد فبتخصم
  // بدل ما تجمع. `directionOf` بترجّع الاتجاه الطبيعي للطرف لما يكون `null` — والاتجاه الطبيعي هو
  // نفسه «ده بيسدّد»: العميل بـ`in` والمورد بـ`out`. لما الاتجاه مكتوب النتيجة مطابقة للقاعدة القديمة
  // بالحرف، فاللي كان شغال ما بيتغيّرش؛ اللي بيتغيّر هو الصف اللي كان `null` على المورد.
  const reduces = (p: Payment) => (p.direction ?? normalDirection(p.party_type ?? partyType)) === normalDirection(partyType);
  return round2(
    (payments ?? []).reduce((sum, p) => {
      if (!p || p.invoice_id !== invoiceId) return sum;
      const amount = Number(p.amount) || 0;
      return reduces(p) ? sum + amount : sum - amount;
    }, 0),
  );
}

/**
 * **توزيع مدفوعات الطرف على فواتيره، محسوب مرة لكل قايمة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * `invoiceBalance` بتتنادى لكل فاتورة، والتوزيع بيلف على فواتير الطرف كلها — من غير كاش ده يبقى
 * O(n²) على ١٠٨٣٢ فاتورة. الكاش بالمصفوفة نفسها (مرجع واحد لكل شاشة) وبمرجع السندات.
 */
const allocCache = new WeakMap<readonly Invoice[], { payments: readonly Payment[] | null; map: Map<string, number> }>();
function fifoPaidFor(invoices: readonly Invoice[], payments: readonly Payment[]): Map<string, number> {
  const hit = allocCache.get(invoices);
  if (hit && hit.payments === payments) return hit.map;
  const map = allocatePaidToInvoices(invoices, payments);
  allocCache.set(invoices, { payments, map });
  return map;
}

export function invoiceBalance(
  invoice: Invoice,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
): InvoiceBalance {
  const isReturn = invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return";
  const total = Number(invoice.total) || 0;
  // **مصدر واحد للمدفوع** (٢٥ ديسمبر ٢٠٢٦، قائمة المراجع): البيع النقدي القديم بيتخزّن `paid_amount = 0`
  // وهو مدفوع بالكامل، و`paidOnInvoice` هي اللي بتعرف القاعدة دي. القراءة الخام هنا كانت بتخلي
  // «أثر الفاتورة» و«الزيادة» يخالفوا الباقي والرصيد لنفس الفاتورة.
  const paid = paidOnInvoice(invoice);
  // الأثر على الحساب بإشارته (ممكن يكون سالب لو دفع أكتر من الفاتورة)، والباقي من الفاتورة نفسها
  // مينفعش يبقى سالب: اللي زاد مش دين، ده فلوس راحت على الرصيد القديم.
  const net = isReturn ? 0 : total - paid;
  // **السند المربوط بالفاتورة بيقلّل الباقي منها** (`payments.invoice_id`): فاتورة آجل ١٠٠٠ وسند
  // ٤٠٠ مربوط بيها كانت تطبع «الباقي من الفاتورة ١٠٠٠» والرصيد ٦٠٠ — والورق بيطبع ١٠٠٠
  // (١٨ ديسمبر ٢٠٢٦). الربط موجود في الشاشة (`statement.$kind.$id.tsx`) ومحدش كان بيقراه.
  const linkedToInvoice = linkedPaidToInvoice(invoice.id, payments, partyType);
  /**
   * **نصيب السندات غير المربوطة بيدخل «الباقي» بس، مش أثر الفاتورة** (٢٩ ديسمبر ٢٠٢٦).
   *
   * لو دخل في `effect` كمان، السند بيتخصم مرتين: مرة من الفاتورة ومرة كسطر سند في الكشف — ورصيد
   * الطرف يتغيّر، وده ممنوع. `remaining` هو سطر «الباقي من الفاتورة» اللي بيسأل «فاضل كام على
   * المستند ده؟»، وده اللي التوزيع بيجاوب عليه.
   */
  const fifoShare = fifoPaidFor(invoices, payments).get(String(invoice.id)) ?? 0;
  // نفس رقم «الباقي» اللي الشاشات والورق بيستخدموه: مقرّب، ومش أقل من صفر.
  const remaining = isReturn ? 0 : Math.max(round2(remainingOf(invoice) - round2(linkedToInvoice + fifoShare)), 0);
  const overpaid = Math.max(-net, 0);
  // A return that handed cash back carries the money it returned in a voucher of its own. That
  // voucher is dated the same instant and listed after the invoice, so it is not in «previous»:
  // the return's own effect has to net it out here, or «الرصيد الحالي» reads lower than the
  // party's real balance by exactly the cash that went back.
  const netAfterLinked = round2(net - linkedToInvoice);
  const effect = isReturn ? returnAccountEffect(invoice as unknown as { total?: number | null; refund_cash?: number | null }) : netAfterLinked;
  const extra = overpaid > 0 ? { overpaid } : {};
  if (!invoice.party_id) return { previous: 0, effect, remaining, ...extra, current: effect, closing: effect };
  const mainTypes: InvoiceType[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType: InvoiceType = partyType === "customer" ? "sale_return" : "purchase_return";
  const moves: Array<{ at: number; id: string; isInvoice: boolean; delta: number; number?: string | null }> = [];
  /**
   * **مستند واحد = حركة واحدة** (٢٠ ديسمبر ٢٠٢٦، عيب مطبوع المرتجع 10759).
   *
   * القايمة اللي بتيجي هنا فيها نسخة الجهاز ونسخة السيرفر لنفس المستند بمعرّفين مختلفين (اللي
   * اتعمل على التليفون بياخد معرّف محلي، والسيرفر بيرجّع نفس الرقم بمعرّف تاني). الحركتين كانوا
   * بيتحسبوا: مرتجع اتعدّل من ٥٠ لـ١٠٠ اتخصم ١٥٠ — والحساب السابق طلع ٣٥٧٠ بدل ٣٦٢٠.
   *
   * القاعدة: المفتاح هو النوع + رقم المستند (والسندات مالهاش أرقام فبتفضل بالمعرّف). لو فيه أكتر
   * من نسخة، بناخد اللي الشاشة بتعرضه (نفس معرّف الفاتورة) وإلا الأحدث تعديلًا.
   */
  /**
   * **المستند الواحد ليه مفتاح واحد**: رقم المستند لو موجود، وإلا **معرّف السيرفر** من إقرار
   * المزامنة (النسخة اللي على الجهاز بلا رقم بتبقى نفس مستند نسخة السيرفر — `sync-id-map`).
   */
  const identity = (inv: Invoice) => identityKeyOf(inv, numberedKeysById(invoices)) ?? `id:${inv.id}`;
  const newest = new Map<string, Invoice>();
  for (const inv of invoices) {
    const key = identity(inv);
    const kept = newest.get(key);
    if (!kept) {
      newest.set(key, inv);
      continue;
    }
    if (inv.id === invoice.id) {
      newest.set(key, inv);
      continue;
    }
    if (kept.id === invoice.id) continue;
    const a = new Date((inv as { updated_at?: string }).updated_at ?? inv.created_at ?? 0).getTime() || 0;
    const b = new Date((kept as { updated_at?: string }).updated_at ?? kept.created_at ?? 0).getTime() || 0;
    if (a >= b) newest.set(key, inv);
  }
  for (const inv of newest.values()) {
    if (inv.party_id !== invoice.party_id) continue;
    let delta = 0;
    if (inv.invoice_type === returnType) delta = returnAccountEffect(inv);
    else if (mainTypes.includes(inv.invoice_type)) delta = (Number(inv.total) || 0) - paidOnInvoice(inv);
    else continue;
    moves.push({ at: new Date(inv.created_at).getTime(), id: inv.id, isInvoice: true, delta, number: inv.number ?? null });
  }
  /**
   * **السند المربوط بفاتورة الطرف بيخصه** (٣٠ ديسمبر ٢٠٢٦): الكشف بيسنده بالفاتورة (`belongsHere`)،
   * والسطر الجديد «رصيد الحساب الحالي» على الورق بيطلع من `moves` دي — وكان بيشترط `party_id` مساوي
   * للطرف، فسند مربوط و`party_id` فاضي كان بيقع: الورق ١٠٠٠ والكشف ٧٥٠ على نفس الحساب.
   */
  const partyInvoiceIds = new Set(
    invoices.filter((inv) => inv.party_id === invoice.party_id).map((inv) => String(inv.id)),
  );
  for (const p of payments) {
    if (paymentSideOf(p) !== partyType) continue;
    const belongs = p.party_id === invoice.party_id || !!(p.invoice_id && partyInvoiceIds.has(String(p.invoice_id)));
    if (!belongs) continue;
    moves.push({ at: new Date(p.created_at).getTime(), id: p.id, isInvoice: false, delta: voucherEffect(p.party_type, p.direction, p.amount) });
  }
  // Stable sort: at the same instant the invoices stay ahead of the vouchers, exactly as
  // statementRows lists them.
  // نفس قاعدة الكشف: في نفس اللحظة الفواتير برقمها (مش بالـuuid)، والسند بعدها.
  moves.sort((a, b) => {
    if (a.at !== b.at) return a.at - b.at;
    if (a.isInvoice && b.isInvoice) {
      const na = numberTail(a.number ?? null);
      const nb = numberTail(b.number ?? null);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    }
    if (a.isInvoice) return -1;
    if (b.isInvoice) return 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  let previous = Number(opening) || 0;
  const index = moves.findIndex((m) => m.isInvoice && m.id === invoice.id);
  if (index >= 0) {
    for (let i = 0; i < index; i++) previous += moves[i]!.delta;
  } else {
    // The invoice is not in the list handed in: fall back to everything older than it.
    const at = new Date(invoice.created_at).getTime();
    for (const m of moves) if (m.at < at) previous += m.delta;
  }
  previous = round2(previous);
  /**
   * **سند القبض على الحساب بيدخل رصيد الفاتورة** (٢٦ ديسمبر ٢٠٢٦، عيب فلوس مقيس).
   *
   * `effect` بيخصم السندات **المربوطة بالفاتورة** بس (`linkedPaidToInvoice`)، و`previous` بيجمع
   * اللي قبل الفاتورة. فسند قبض اتعمل **بعد** الفاتورة على الحساب (مش مربوط بيها) ما كانش يدخل لا
   * هنا ولا هناك: فاتورة آجل ١٠٠٠ مدفوع ٤٠٠، وبعدها سند ٢٠٠ ⇒ الورق يقول «الرصيد بعد الفاتورة ٦٠٠»
   * والكشف والرئيسية يقولوا ٤٠٠. العميل عليه ٤٠٠ والورق بيطارد ٦٠٠.
   *
   * القاعدة (قرار الوالد): الرقم المطبوع على الورقة = نفس الرقم في كشف الحساب. فبنجمع السندات اللي
   * بعد الفاتورة في ترتيب الكشف، **ما عدا** اللي `effect` حسبها خلاص (المربوطة بالفاتورة) عشان ما
   * نخصمهمش مرتين. الفواتير اللي بعد الفاتورة مش داخلة: السؤال «الرصيد بعد **هذه** الفاتورة».
   */
  const countedInEffect = new Set(
    (payments ?? [])
      .filter(
        (p) =>
          p &&
          p.invoice_id === invoice.id &&
          // نفس القاعدة: الاتجاه الفعلي للطرف، مش الخام (٢٧ ديسمبر ٢٠٢٦).
          directionOf({ party_type: p.party_type ?? partyType, direction: p.direction }) ===
            (partyType === "customer" ? "in" : "out"),
      )
      .map((p) => p.id),
  );
  /**
   * **الحركة اللي بنفس لحظة الفاتورة مش «بعدها»** (٢٧ ديسمبر ٢٠٢٦، بوابة البناء وقعت على
   * `accounting.test.ts` «الشيك اللي بنفس الظهر»: الورق ٦٠٠ والكشف ١٠٠٠).
   *
   * `statementRows` بيحط الفواتير قبل السندات في نفس اللحظة، فسطر الفاتورة في الكشف بيقف **قبل**
   * الشيك. لو `after` جمع سند بنفس اللحظة، رقم الورق هيبقى بعد الشيك وسطر الكشف قبله — رقمين لنفس
   * الحاجة، وده اللي مينا رافضه. القاعدة: `after` بياخد اللي **أحدث بصرامة** من لحظة الفاتورة،
   * بنفس صرامة `previous` اللي بياخد الأقدم بصرامة. سند بتوقيت لاحق لسه بيتحسب (`b36aaa80`).
   */
  const atMs = new Date(invoice.created_at).getTime();
  let after = 0;
  if (index >= 0) {
    for (let i = index + 1; i < moves.length; i++) {
      const m = moves[i]!;
      if (m.isInvoice) continue;
      if (countedInEffect.has(m.id)) continue;
      /**
       * **السند اللي في نفس لحظة الفاتورة بيتحسب بعدها** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد): مينا بيسجّل
       * الدفعة مع الفاتورة على طول، فالسند اللي بنفس التوقيت كان بيتحسب في الحساب ويتجاهله
       * «الرصيد بعد الفاتورة» — رقمين لنفس الحاجة. القياس على دامب مينا: **١١ طرف** كلهم عندهم
       * سند واحد بنفس لحظة الفاتورة، والفرق بين الصفحة والحسابات = قيمته بالحرف (مثال: اسلام خالد
       * −٢٬٠٠٠ · كيرلس ٢٨٥ · صنداي ٢٬٦٦٣). كان هنا `if (m.at === atMs) continue;` واتشال.
       *
       * **و رجع تاني (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد مراجعة مستقلة):** «الورق والكشف يطابقوا **نفس
       * سطر الفاتورة**، والاتنين ما يختلفوش أبدًا». `statementRows` بيحط الفواتير قبل السندات في نفس
       * اللحظة، فسطر الفاتورة **قبل** الشيك — ولو الورق جمع الشيك، الورق ٦٠٠ والسطر ١٠٠٠. القاعدة
       * القديمة (السند اللي بنفس اللحظة يتحسب) بتكسر «رقم واحد» اللي هي أهم من أي تفسير للحظة.
       */
      /**
       * **السند اللي بنفس اللحظة بيتحسب** (٢٨ ديسمبر ٢٠٢٦، قرار مينا): «الباقي بعد الدفع». مينا بيسجّل
       * الدفعة مع الفاتورة على طول، والورق لازم يطبع الباقي **بعد** الدفع. والكشف بقى يحط السند قبل
       * سطر الفاتورة في نفس اللحظة، فالسطر والورق بيطلعوا نفس الرقم (٦٠٠) من غير ما يختلفوا.
       */
      if (m.at < atMs) continue;
      after += m.delta;
    }
  }
  // **رصيد الحساب النهاردة** = الافتتاحي + كل حركة في الحساب (فواتير وسندات) — نفس آخر سطر الكشف.
  const closing = round2(moves.reduce((sum, m) => sum + m.delta, Number(opening) || 0));
  return { previous, effect, remaining, ...extra, current: round2(previous + effect + after), closing };
}

/** Limit statement rows to a date range (yyyy-mm-dd, inclusive); earlier rows collapse into one carried-forward row. */
/**
 * **عدّاد السندات بيتفلتر بنفس الفترة** (٣٠ ديسمبر ٢٠٢٦، عيب ٣٢: العدّاد ثابت على ٢٨ مهما غيّرت
 * التاريخ، والصفوف بتتغيّر). الرقم اللي جنب الجدول لازم يعدّ **اللي معروض**، مش كل سندات الطرف —
 * وإلا الشاشة تقول رقمين متناقضين عن نفس الفترة.
 *
 * نفس حدود `statementInRange`: أيام القاهرة، «من» شامل و«إلى» شامل، وسند بلا تاريخ بيتشال لما فيه فلتر.
 */
export function statementPaymentsInRange<T extends { paid_at?: string | null; created_at?: string | null }>(
  payments: T[],
  from: string,
  to: string,
): T[] {
  if (!from && !to) return payments;
  return payments.filter((p) => {
    const d = cairoDay(String(p?.paid_at ?? p?.created_at ?? ""));
    if (from && (!d || d < from)) return false;
    if (to && d && d > to) return false;
    return true;
  });
}

export function statementInRange(rows: StatementRow[], from: string, to: string): StatementRow[] {
  const localDay = (iso: string) => (iso ? cairoDay(iso) : "");
  const out: StatementRow[] = [];
  const notes: StatementRow[] = [];
  let carried: number | null = null;
  for (const r of rows) {
    // A cheque under collection is a note, not a movement: it stays whatever period is shown.
    if (r.info) {
      notes.push(r);
      continue;
    }
    const d = localDay(r.date);
    if (from && (!d || d < from)) {
      carried = r.balance;
      continue;
    }
    if (to && d && d > to) break;
    out.push(r);
  }
  if (carried !== null) {
    out.unshift({ date: "", label: t("رصيد سابق"), debit: carried > 0 ? carried : 0, credit: carried < 0 ? -carried : 0, balance: carried });
  }
  return out.concat(notes);
}

export interface Aging {
  /** Not yet 31 days old */
  d0_30: number;
  d31_60: number;
  d61_90: number;
  over90: number;
  /** Total still owed (sum of the four buckets). */
  owed: number;
  /** Credit in the party's favour when they paid or returned more than they owed. */
  credit: number;
  /**
   * Age in days of the oldest unpaid amount that has a date (0 when nothing is owed), or `null` when
   * the oldest thing still owed is the opening balance — its age is not known, and «91 يوم» was a
   * number nobody computed. الشاشة بتكتب «افتتاحي»، والرسالة بتسيب سطر الأيام.
   */
  oldestDays: number | null;
}

/**
 * How old each unpaid amount is. Payments and returns are applied to the oldest debts first (FIFO).
 * Opening balance counts as the oldest debt.
 */
export function agingBuckets(
  partyId: string,
  opening: number,
  invoices: Invoice[],
  payments: Payment[],
  partyType: PartyType,
  now = new Date(),
): Aging {
  const mainTypes: InvoiceType[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType: InvoiceType = partyType === "customer" ? "sale_return" : "purchase_return";
  const debts: Array<{ at: number; amount: number }> = [];
  let credits = 0;
  const open = Number(opening) || 0;
  if (open > 0) debts.push({ at: 0, amount: open });
  else credits += -open;
  /**
   * **المستند الواحد حركة واحدة** (٢٨ ديسمبر ٢٠٢٦): نفس قاعدة `devicePartyBalances` و`statementRows`
   * و`salesBreakdown`. من غيرها، الفاتورة اللي على الجهاز بنسختين (نسخة الجهاز + نسخة السيرفر)
   * بتتحسب مرتين في خانات ٣٠/٦٠/٩٠ — فالخانات تجمع أكتر من «المستحق» اللي جنبها في نفس الصف.
   */
  for (const inv of uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean))) {
    if (!inv || inv.party_id !== partyId) continue;
    if (inv.invoice_type === returnType) credits += returnCredit(inv);
    else if (mainTypes.includes(inv.invoice_type)) {
      const net = round2((Number(inv.total) || 0) - paidOnInvoice(inv));
      // An invoice paid past its total is money in the account, exactly as partyBalance reads it.
      // Dropping that difference made «مستحق» disagree with «الرصيد» for the same party; carried as
      // credit, the age buckets add up to the balance itself.
      if (net > 0) debts.push({ at: new Date(inv.created_at).getTime(), amount: net });
      else credits += -net;
    }
  }
  for (const p of payments) {
    if (p.party_id !== partyId || paymentSideOf(p) !== partyType) continue;
    // A voucher in the opposite direction (a refund, or the old app's negative amount) is a new
    // debt dated the day it happened; a normal one is credit that settles the oldest debt first.
    // The database's party_aging splits on the same sign.
    const effect = voucherEffect(p.party_type, p.direction, p.amount);
    if (effect > 0) debts.push({ at: new Date(p.created_at).getTime(), amount: round2(effect) });
    else credits += -effect;
  }
  debts.sort((a, b) => a.at - b.at);
  for (const d of debts) {
    const use = Math.min(d.amount, credits);
    d.amount = round2(d.amount - use);
    credits = round2(credits - use);
  }
  const out: Aging = { d0_30: 0, d31_60: 0, d61_90: 0, over90: 0, owed: 0, credit: round2(Math.max(credits, 0)), oldestDays: 0 };
  const day = 86_400_000;
  for (const d of debts) {
    if (d.amount <= 0) continue;
    // **الرصيد الافتتاحي مالوش تاريخ.** عمره كان بيتحسب ٩١ يوم بالظبط — رقم مخترع بيغطي على عمر
    // الفواتير الحقيقية اللي بعده، وبيتبعت للعميل في رسالة الواتساب (١٨ ديسمبر ٢٠٢٦). الافتتاحي
    // بيروح في +90 زي ما هو، لكن **مش بيدخل** في عمر «أقدم مستحق»: العمر بيتحسب من الأقدم اللي له
    // تاريخ، ولو مفيش، العمر `null` والشاشة تكتب «افتتاحي».
    if (d.at === 0) { out.over90 += d.amount; out.owed += d.amount; continue; }
    const days = Math.max(Math.floor((now.getTime() - d.at) / day), 0);
    if (days <= 30) out.d0_30 += d.amount;
    else if (days <= 60) out.d31_60 += d.amount;
    else if (days <= 90) out.d61_90 += d.amount;
    else out.over90 += d.amount;
    out.owed += d.amount;
    out.oldestDays = Math.max(out.oldestDays ?? 0, days);
  }
  if (out.owed > 0 && out.oldestDays === 0 && !debts.some((d) => d.amount > 0 && d.at > 0)) out.oldestDays = null;
  // **الخانات بتجمع على «المستحق» بالقرش**: كل خانة كانت بتتقرّب لوحدها في الآخر و«المستحق»
  // بيتقرّب لوحده، فافتتاحي ٠٫٠٠٥ + فاتورة ١٠٠٠ + سند ٤٠٠ كانت تطلع ٦٠٠٫٠١ في SQL و٦٠٠ في
  // الشاشة، والخانات نفسها ما تجمعش على الإجمالي (عيب ١٥، ١٨ ديسمبر ٢٠٢٦). التقريب في الآخر
  // مرة واحدة، والفرق على أكبر خانة.
  out.owed = round2(out.owed);
  const buckets: Array<keyof Pick<Aging, "d0_30" | "d31_60" | "d61_90" | "over90">> = ["d0_30", "d31_60", "d61_90", "over90"];
  let biggest: (typeof buckets)[number] = "over90";
  for (const b of buckets) {
    out[b] = round2(out[b]);
    if (out[b] > out[biggest]) biggest = b;
  }
  const drift = round2(out.owed - buckets.reduce((sum, b) => sum + out[b], 0));
  if (drift !== 0) out[biggest] = round2(out[biggest] + drift);
  return out;
}

/**
 * اللي لسه على طرف، مجموع من نفس صفوف أعمار الديون اللي شاشة التحصيلات بتعرضها.
 *
 * كارت «آجل مستحق» في التقارير كان بياخد `creditOut` من buildReport: الجزء اللي ماتدفعش من فواتير
 * الآجل اللي اتباعت في الفترة المختارة، من غير رصيد افتتاحي ومن غير مرتجعات. والكارت مكتوب تحته
 * «اللي لسه على العميل» وبيفتح شاشة التحصيلات اللي بتقول رقم تاني — رقمين لنفس السؤال في نفس اليوم.
 * جمع واحد، في مكان واحد، الشاشتين بتستخدموه.
 */
/**
 * مبيعات يوم واحد من مستندات الجهاز، **صافي بعد المرتجعات** (قرار مينا ١٣ ديسمبر).
 * ملاحظة: `home_summary` على السيرفر لسه بتحسب الإجمالي — الشاشة بقت من الجهاز فمش بتقرأها للأرقام دي:
 * مجموع `total` لفواتير البيع (نقدي + آجل)، واليوم بتوقيت القاهرة (نفس `cairoDay` اللي كل الشاشات
 * والتقارير بتستخدمه)، مش توقيت الموبايل ولا UTC.
 *
 * السبب: الرقم ده كان بييجي من السيرفر بس، فبيعة اتعملت أوفلاين مكانت تتحسبش غير لما تتزامن.
 * المستندات موجودة على الجهاز كاملة، فالرقم بيتحسب هنا والشاشة بتعرضه أوفلاين زي أونلاين.
 */
/**
 * What one invoice does to «sales»: a sale adds, a sale return takes away, anything else is not a sale.
 *
 * Mena's definition (13 Dec): sales are **net of returns**. One rule, used by the home screen, the
 * reports cards and the team card, so the same day never reads two different numbers on two screens.
 */
export function salesEffect(inv: Invoice): number {
  if (!inv) return 0;
  if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") return Number(inv.total) || 0;
  if (inv.invoice_type === "sale_return") return -(Number(inv.total) || 0);
  return 0;
}

/**
 * **المبيعات والمرتجعات والصافي — تلاتة مش رقم واحد بالسالب** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307).
 *
 * «بيع اليوم» كان بيعرض صافي بعد المرتجعات، فيوم فيه مرتجع ١٥٠ وبس كان بيقول **«بيع اليوم = −١٥٠»**.
 * مفيش «بيع» بالسالب: البيع موجب دايمًا، والمرتجع سطر لوحده، والصافي هو اللي بيقلّ.
 */
export function salesBreakdown(
  invoices: Invoice[],
  filter: (inv: Invoice) => boolean,
): { sales: number; returns: number; net: number } {
  let sales = 0;
  let returns = 0;
  /**
   * **نفس قاعدة التقرير والكشف والأرصدة** (٢٧ ديسمبر ٢٠٢٦): المستند الواحد حركة واحدة. نسخة الجهاز
   * ونسخة السيرفر لنفس الفاتورة (معرّفين مختلفين · رقم واحد) كانت بتتحسب مرتين في «بيع اليوم/الشهر»
   * ومرة واحدة في الكشف — يعني رقمين لنفس الحاجة من باب تاني.
   */
  for (const i of uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean))) {
    if (!i) continue;
    if (!filter(i)) continue;
    const effect = salesEffect(i);
    if (effect >= 0) sales += effect;
    else returns += -effect;
  }
  const s = round2(sales);
  const r = round2(returns);
  return { sales: s, returns: r, net: round2(s - r) };
}

export function salesOnDay(invoices: Invoice[], day: string, by?: string): number {
  let sum = 0;
  // نفس قاعدة المستند الواحد (٢٧ ديسمبر ٢٠٢٦): نسخة الجهاز ونسخة السيرفر لنفس الرقم ما بيتحسبوش مرتين.
  for (const i of uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean))) {
    if (by && i.created_by !== by) continue;
    if (cairoDay(i.created_at) !== day) continue;
    sum += salesEffect(i);
  }
  return round2(sum);
}

/** مبيعات الشهر (YYYY-MM) بنفس القاعدة: نفس أنواع الفواتير، والشهر بتوقيت القاهرة. */
export function salesInMonth(invoices: Invoice[], month: string, by?: string): number {
  let sum = 0;
  // نفس قاعدة المستند الواحد (٢٧ ديسمبر ٢٠٢٦): نسخة الجهاز ونسخة السيرفر لنفس الرقم ما بيتحسبوش مرتين.
  for (const i of uniqueInvoicesByIdentity((invoices ?? []).filter(Boolean))) {
    if (by && i.created_by !== by) continue;
    if (cairoMonth(i.created_at) !== month) continue;
    sum += salesEffect(i);
  }
  return round2(sum);
}

/**
 * هل رقم رصيد الطرف رقم مؤكد، ولا ممكن يكون محسوباً من مستندات ناقصة؟
 *
 * الرقم بيتحسب من مستندات الجهاز (رصيد افتتاحي + فواتير + سندات + اللي في الطابور)، فأي مستند ناقص
 * بيغيّر الرقم: عميل فواتيره متقفلة بسندات بيبان مديون لو السندات مش على الجهاز. التحذير وحده مش
 * كفاية — رقم المديونية ده هو اللي بيتطالب بيه العميل.
 *
 * ما ينفعش نعتبر «العددين متساويين» أو «خطوة خلصت» دليل كفاية:
 *  - عدّاد المستندات نفسه ممكن يكون مجهول (ما وصلش)، وساعتها مفيش أي مقارنة.
 *  - خطوة واحدة خلصت ما تقولش إن التانية خلصت.
 *  - المستندات لازم تكون من نفس نسخة البيانات: نسخة قديمة على الجهاز بأعداد مطابقة تفضل قديمة.
 */
export function balanceFigureTrusted(input: {
  /** عدّاد المستندات من السيرفر. null = مجهول. */
  counts: { invoices: number; payments: number } | null;
  /** عدد المستندات اللي على الجهاز فعلاً. */
  invoicesOnDevice: number;
  paymentsOnDevice: number;
  /** نسخة الجهاز من نفس نسخة بيانات الشركة الحالية (مش نسخة قبل استيراد أو epoch قديم). */
  sameDataVersion: boolean;
}): boolean {
  if (!input.sameDataVersion) return false;
  // العدّاد مجهول = مفيش دليل. والمساواة مع عدّاد السيرفر هي الدليل: أي مستند ناقص بيكسرها.
  if (!input.counts) return false;
  return input.counts.invoices === input.invoicesOnDevice && input.counts.payments === input.paymentsOnDevice;
}

/**
 * What one invoice does to its party's balance. The same rule the balance function and the statement
 * use, in one place, so the queued overlay cannot invent a fourth version of it.
 */
export function invoiceEffect(
  inv: Pick<Invoice, "invoice_type" | "total" | "paid_amount"> & { refund_cash?: number | null; payment_recorded?: boolean | null },
): { side: "customer" | "supplier"; amount: number } | null {
  const total = Number(inv.total) || 0;
  /**
   * **المدفوع من دالة واحدة** (٢٥ ديسمبر ٢٠٢٦): القاعدة كانت مكتوبة هنا **مرة تانية** بالحرف
   * (`cash_sale ? paid || total : paid`) جنب `paidOnInvoice` في `accounting.ts` — فتصليح واحدة
   * بيسيب التانية، والشاشة والورق يختلفوا. المصدر بقى `paidOnInvoice` بس.
   */
  const paidNow = paidOnInvoice(inv);
  if (inv.invoice_type === "credit_sale" || inv.invoice_type === "cash_sale") return { side: "customer", amount: total - paidNow };
  if (inv.invoice_type === "purchase") return { side: "supplier", amount: total - paidNow };
  // **المرتجع الكاش**: أثره الصافي صفر (البضاعة رجعت والكاش خرج). كانت هنا `-total` من غير
  // `refund_cash`، فكل مرتجع كاش كان بينزّل رصيد العميل بقيمته كاملة على شاشة الجهاز — حتى بعد ما
  // الفاتورة نفسها بقت بتحمل `refund_cash` (٢٠ ديسمبر ٢٠٢٦).
  if (inv.invoice_type === "sale_return") return { side: "customer", amount: returnAccountEffect(inv) };
  if (inv.invoice_type === "purchase_return") return { side: "supplier", amount: returnAccountEffect(inv) };
  return null;
}
