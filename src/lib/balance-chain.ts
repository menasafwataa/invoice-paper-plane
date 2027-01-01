import {
  linkedPaidToInvoice,
  paidOnInvoice,
  remainingOf,
  returnAccountEffect,
  voucherEffect,
} from "./accounting";
import { round2 } from "./format";
import { numberTail } from "./invoice-order";
import { balanceBlockOf } from "./invoice-balance-block";
import type { Invoice, InvoiceBalanceBlock, PartyType, Payment, PaymentDirection } from "./types";
import { allocatePaidToInvoices } from "./paid-allocation";

/**
 * **سلسلة الحساب السابق** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الفاتورة بتحفظ بلوك حسابها وقت الحفظ (`invoice-balance-block.ts`). فلما تتحرك فاتورة — تتحفظ جديدة
 * بتاريخ قديم، أو تتعدل، أو تتحذف — كل فاتورة **بعده** لنفس الطرف بيتغيّر «الحساب السابق» بتاعها
 * بالفرق، وإلا ورقة خرجت للعميل تقول رقم والسلسلة تقول رقم تاني.
 *
 * القاعدة: الترتيب هو ترتيب الكشف بالحرف — الوقت، وبعده رقم المستند، وبعده المعرّف (نفس
 * `invoiceBalance`). التغيير بيتطبق على **الأرقام المخزّنة بس**: الفاتورة القديمة اللي مالهاش بلوك
 * ما بتتلمسش، وبتفضل تتحسب لحظيًا زي ما هي.
 *
 * كل ده بيتكتب في **حفظة واحدة** مع الفاتورة: `writeChainAtomically` بيسجّل النسخة القديمة، ولو
 * أي كتابة فشلت بيرجّع اللي اتكتب.
 */

export interface ChainAnchor {
  id: string;
  created_at: string;
  number?: string | null;
}

/** الفرق اللي الفاتورة عملته في حساب طرفها. */
export interface ChainChange {
  partyId: string;
  anchor: ChainAnchor;
  delta: number;
}

/** التاريخ اللي في الصف: نص ISO أو رقم epoch (في ملف مينا ٩ سندات بتاريخ رقمي). */
export function timeOf(value: string | number | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : warnBadDate(value);
  const raw = String(value ?? "");
  if (!raw) return warnBadDate(value);
  // رقم مكتوب كنص («1765...») هو نفس الـepoch، مش تاريخ نصي.
  if (/^\d{10,}$/.test(raw)) {
    const n = Number(raw);
    return Number.isFinite(n) ? n : warnBadDate(value);
  }
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : warnBadDate(value);
}

let warnedBadDate = false;
/** تاريخ مش مفهوم: بنقولها مرة واحدة بدل ما نحط ٠ في السكوت ونودّي السند أول القايمة. */
function warnBadDate(value: unknown): number {
  if (!warnedBadDate) {
    warnedBadDate = true;
    try {
      console.warn("[balance] تاريخ مش مفهوم على مستند — اتحسب صفر:", String(value).slice(0, 40));
    } catch {
      /* مفيش console: مفيش تحذير */
    }
  }
  return 0;
}

function at(iso: string | number | null | undefined): number {
  return timeOf(iso);
}

/** هل الفاتورة دي بعد الفاتورة اللي اتحركت في ترتيب الكشف؟ */
export function isLaterThan(inv: ChainAnchor, anchor: ChainAnchor): boolean {
  if (inv.id === anchor.id) return false;
  const a = at(inv.created_at);
  const b = at(anchor.created_at);
  if (a !== b) return a > b;
  const na = numberTail(inv.number ?? null);
  const nb = numberTail(anchor.number ?? null);
  if (na !== null && nb !== null && na !== nb) return na > nb;
  return String(inv.id) > String(anchor.id);
}

/**
 * الصفوف اللي بيتغيّر بلوكها، بنسخة جديدة من `balance_block`.
 *
 * «الحساب السابق» و«الإجمالي» و«رصيد الحساب بعد الفاتورة» بيتحركوا بالفرق؛ «إجمالي الفاتورة»
 * و«المدفوع» و«الباقي من الفاتورة» بتاعة الفاتورة نفسها وما بيتغيّروش.
 */
export function chainAdjusted(invoices: readonly Invoice[], change: ChainChange): Invoice[] {
  const delta = round2(Number(change.delta) || 0);
  if (!change.partyId || delta === 0) return [];
  const out: Invoice[] = [];
  for (const inv of invoices) {
    if (!inv || inv.party_id !== change.partyId) continue;
    const block = inv.balance_block;
    if (!block) continue;
    if (!isLaterThan({ id: String(inv.id), created_at: String(inv.created_at ?? ""), number: inv.number ?? null }, change.anchor)) {
      continue;
    }
    const moved: InvoiceBalanceBlock = {
      ...block,
      previous: round2(Number(block.previous) + delta),
      grand: round2(Number(block.grand) + delta),
      current: round2(Number(block.current) + delta),
    };
    out.push({ ...inv, balance_block: moved } as Invoice);
  }
  return out;
}

/**
 * الفروق اللي الحفظة محتاجة تطبقها على السلسلة.
 *
 * - فاتورة جديدة: أثرها بالكامل على اللي بعدها.
 * - تعديل نفس الطرف: الفرق بين الأثر الجديد والقديم.
 * - تعديل لطرف تاني: القديم بيتشال بأثره القديم، والجديد بيتضاف بأثره الجديد.
 * - حذف: الأثر بيتشال (بالسالب).
 */
export function chainChangesFor(input: {
  effect: number;
  partyId: string | null;
  anchor: ChainAnchor;
  /** الفاتورة قبل التعديل/الحذف، لما يكون فيه تعديل أو حذف. */
  before?: { effect: number; partyId: string | null } | null;
}): ChainChange[] {
  const effect = round2(Number(input.effect) || 0);
  const before = input.before ?? null;
  const out: ChainChange[] = [];
  const push = (partyId: string | null, delta: number) => {
    const d = round2(delta);
    if (!partyId || d === 0) return;
    out.push({ partyId, anchor: input.anchor, delta: d });
  };
  if (!before) {
    push(input.partyId, effect);
    return out;
  }
  if (before.partyId === input.partyId) {
    push(input.partyId, effect - before.effect);
    return out;
  }
  push(before.partyId, -before.effect);
  push(input.partyId, effect);
  return out;
}

/** الفاتورة دي أثرها على حساب طرفها — نفس قاعدة `invoiceBalance` للحالة العادية. */
export function effectOf(invoice: Invoice): number {
  const total = Number(invoice.total) || 0;
  if (invoice.invoice_type === "sale_return" || invoice.invoice_type === "purchase_return") {
    return round2(-total + Math.max(Number(invoice.refund_cash) || 0, 0));
  }
  return round2(total - (Number(invoice.paid_amount) || 0));
}

export interface ChainWrite {
  before: Invoice;
  after: Invoice;
}

/**
 * **حفظة واحدة**: بيكتب صفوف السلسلة، ولو أي كتابة فشلت بيرجّع اللي اتكتب منها بالترتيب المعاكس
 * وبيرمي الخطأ. الفاتورة نفسها بتتكتب بعد كده — فلو السلسلة فشلت ما بتتحفظش الفاتورة ناقصة.
 */
export async function writeChainAtomically(
  writes: readonly ChainWrite[],
  write: (row: Invoice) => Promise<void>,
): Promise<number> {
  const done: ChainWrite[] = [];
  try {
    for (const w of writes) {
      await write(w.after);
      done.push(w);
    }
    return done.length;
  } catch (error) {
    for (const w of [...done].reverse()) {
      try {
        await write(w.before);
      } catch {
        /* الرجوع نفسه فشل: الخطأ الأصلي هو اللي بيتقال */
      }
    }
    throw error;
  }
}

/**
 * **بلوك كل فاتورة لطرف واحد، من نفس دوال الحساب اللي الشاشة والورق بيستخدموها** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الترحيل كان بيجمع «أثر الفاتورة» بنفسه (`total − paid_amount`)، وده غلط على بيانات مينا: الفاتورة
 * النقدية القديمة مخزّنة `paid_amount = 0` وهي مدفوعة، والسند المربوط بالفاتورة بيتخصم منها. النتيجة
 * رقم بيشبه مجموع المدفوعات مش الرصيد (مورد كريم صابر · PU-60624: اتكتب ٦٬٤٧٥٬٩٣٠٫٧٩ والصح
 * ٤٬٢٧٨٬١٦٤٫٥٩).
 *
 * القاعدة هنا: نفس `invoiceBalance` بالحرف — نفس الديدوب، ونفس الترتيب (وقت ← رقم ← معرّف، والفواتير
 * قبل السندات في نفس اللحظة)، ونفس دوال الأثر (`paidOnInvoice` · `linkedPaidToInvoice` ·
 * `returnAccountEffect` · `voucherEffect`)، ونفس «بعد الفاتورة» (سندات أحدث منها بس، من غير اللي
 * داخل في أثرها).
 */
export function blocksForParty(input: {
  invoices: readonly Invoice[];
  payments: readonly Payment[];
  partyType: PartyType;
  opening: number;
}): Map<string, InvoiceBalanceBlock> {
  const { partyType } = input;
  const invoices = uniqueDocuments(input.invoices as Invoice[]);
  const payments = input.payments as Payment[];
  const isReturn = (inv: Invoice) => inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return";
  const mainTypes: string[] = partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType = partyType === "customer" ? "sale_return" : "purchase_return";

  const linkedByInvoice = new Map<string, number>();
  for (const inv of invoices) {
    linkedByInvoice.set(String(inv.id), linkedPaidToInvoice(String(inv.id), payments, partyType));
  }

  const moves: Array<{ at: number; isInvoice: boolean; id: string; number?: string | null; delta: number; invoice?: Invoice }> = [];
  for (const inv of invoices) {
    if (inv.invoice_type !== returnType && !mainTypes.includes(inv.invoice_type)) continue;
    // **السند المربوط بيتحسب مرة واحدة**: حركة الفاتورة = إجماليها ناقص مدفوعها، والسند حركة لوحده
    // بعد كده. خصمه هنا كمان كان بيحسبه مرتين (سند eb5da8d6 بـ١٥٨٫٥٠).
    const delta = isReturn(inv)
      ? returnAccountEffect(inv as unknown as { total?: number | null; refund_cash?: number | null })
      : round2(Number(inv.total) - paidOnInvoice(inv));
    moves.push({ at: timeOf(inv.created_at as string | number | null | undefined), isInvoice: true, id: String(inv.id), number: inv.number ?? null, delta, invoice: inv });
  }
  for (const p of payments) {
    moves.push({
      at: timeOf((p as { created_at?: string | number }).created_at),
      isInvoice: false,
      id: String(p.id),
      delta: voucherEffect((p.party_type ?? partyType) as PartyType, directionFor(p, partyType), Number(p.amount) || 0),
    });
  }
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

  /**
   * **نصيب السندات غير المربوطة** (٢٩ ديسمبر ٢٠٢٦): الكشف كان بيخصم السند المربوط بس، و٣٬٩٢٣ سند
   * من ٣٬٩٢٤ مش مربوطين — فسطر «الباقي من الفاتورة» في الكشف كان يقول الإجمالي كله. التوزيع وقت
   * العرض بس، وبيدخل «الباقي» مش أثر الفاتورة (الأثر بيفضل زي ما هو عشان الرصيد ما يتغيّرش).
   */
  const fifoPaid = allocatePaidToInvoices(invoices, payments);
  const out = new Map<string, InvoiceBalanceBlock>();
  let running = round2(Number(input.opening) || 0);
  for (let i = 0; i < moves.length; i += 1) {
    const move = moves[i]!;
    if (!move.isInvoice) {
      running = round2(running + move.delta);
      continue;
    }
    const inv = move.invoice!;
    const id = String(inv.id);
    const linked = linkedByInvoice.get(id) ?? 0;
    // أثر الفاتورة على حسابها = اللي اتحصّل فعلًا عليها، والسند المربوط جزء منه.
    const effect = isReturn(inv) ? move.delta : round2(move.delta - linked);
    const block = balanceBlockOf(
      inv,
      {
        previous: running,
        effect,
        remaining: isReturn(inv) ? 0 : Math.max(round2(remainingOf(inv) - round2(linked + (fifoPaid.get(id) ?? 0))), 0),
        // الرصيد بعد الفاتورة **عند لحظتها**: أثرها هي بس. أي سند بعدها سطر بعدها في الكشف،
        // وما بيغيّرش الرقم اللي اطبع على الورقة (قرار مينا ٢٨ ديسمبر).
        current: round2(running + effect),
      },
      String(inv.created_at ?? new Date().toISOString()),
    );
    if (block) out.set(id, block);
    running = round2(running + effect);
  }
  return out;
}

/** مستند واحد = حركة واحدة: نفس النوع ونفس الرقم = نفس المستند. */
export function uniqueDocuments(invoices: readonly Invoice[]): Invoice[] {
  const seen = new Set<string>();
  const out: Invoice[] = [];
  for (const inv of invoices) {
    const key = inv.number ? `${inv.invoice_type}|${inv.number}` : `id|${inv.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(inv);
  }
  return out;
}

/**
 * اتجاه السند، والافتراضي لما يكون `null` (في ملف مينا ١٦ سند كده): عميل ⇒ قبض (ينزّل)،
 * مورد ⇒ صرف (ينزّل). أي اتجاه مخزّن بيتحترم زي ما هو.
 */
export function directionFor(p: Payment, partyType: PartyType): PaymentDirection {
  const side = (p.party_type ?? partyType) as PartyType;
  return (p.direction ?? (side === "customer" ? "in" : "out")) as PaymentDirection;
}

/** رصيد الطرف بعد كل حركاته — نفس مجموع `blocksForParty` بالحرف (سندات بعد آخر فاتورة داخلة). */
export function partyBalanceOf(input: {
  invoices: readonly Invoice[];
  payments: readonly Payment[];
  partyType: PartyType;
  opening: number;
}): number {
  const isReturn = (inv: Invoice) => inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return";
  const mainTypes: string[] = input.partyType === "customer" ? ["credit_sale", "cash_sale"] : ["purchase"];
  const returnType = input.partyType === "customer" ? "sale_return" : "purchase_return";
  let balance = round2(Number(input.opening) || 0);
  for (const inv of uniqueDocuments(input.invoices as Invoice[])) {
    if (inv.invoice_type !== returnType && !mainTypes.includes(inv.invoice_type)) continue;
    balance = round2(
      balance +
        (isReturn(inv)
          ? returnAccountEffect(inv as unknown as { total?: number | null; refund_cash?: number | null })
          : round2(
              Number(inv.total) -
                paidOnInvoice(inv) -
                linkedPaidToInvoice(String(inv.id), input.payments as Payment[], input.partyType),
            )),
    );
  }
  for (const p of input.payments) {
    // السند المربوط بفاتورة داخل في أثرها خلاص (`linkedPaidToInvoice`) — ما بيتحسبش مرتين.
    if (p.invoice_id) continue;
    balance = round2(
      balance + voucherEffect((p.party_type ?? input.partyType) as PartyType, directionFor(p, input.partyType), Number(p.amount) || 0),
    );
  }
  return balance;
}
