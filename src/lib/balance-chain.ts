import { round2 } from "./format";
import { numberTail } from "./invoice-order";
import type { Invoice, InvoiceBalanceBlock } from "./types";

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

function at(iso: string | null | undefined): number {
  const t = new Date(String(iso ?? "")).getTime();
  return Number.isFinite(t) ? t : 0;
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
