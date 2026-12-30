import { type InvoiceBalance } from "./accounting";
import { round2 } from "./format";
import { paperAccountFor, type PaperAccountSources } from "./paper-account";
import type { Invoice, InvoiceBalanceBlock } from "./types";

/**
 * **بلوك الحساب المحفوظ على الفاتورة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * المنافس («احفظ الفواتير والحسابات»، `com.muesmat.save_bills`) بيخزّن الحساب السابق على الفاتورة
 * وقت الحفظ، والمندوب كان بيحسبه من جديد كل مرة من قوايم العملاء والسندات — فأي قايمة ناقصة على
 * الجهاز كانت بتغيّر رقم مطبوع على ورقة خرجت للعميل من زمان (١٨,٩٣٤٫٧٦ بدل ١٬٠٠٠٫٠٢، و٧٨٠٫٠٢
 * بدل ٧٧٥٫٠٢). القاعدة الجديدة: **الفاتورة بتحفظ أرقامها لحظة الحفظ**، وكل مخرج ليها (الشاشة،
 * الطباعة الحرارية، A4/PDF، مشاركة واتساب) بيقرا المخزّن.
 *
 * مفيش backfill: الفاتورة القديمة مالهاش بلوك، وبتفضل تتحسب زي ما هي بالظبط. ومفيش رقم بيتكتب في
 * صف قديم.
 */

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Is this document a return? Returns print their own effect, not the invoice total. */
function isReturnType(type: string | null | undefined): boolean {
  return type === "sale_return" || type === "purchase_return";
}

/**
 * البلوك اللي بيتخزن على الفاتورة من حسابها الحقيقي وقت الحفظ.
 *
 * `paid` هو اللي اتحسب فعلًا على الفاتورة (المدفوع + أي سند مربوط بيها) — نفس رقم سطر «المدفوع»
 * على الورق. `grand` = السابق + الفاتورة، وللمرتجع السابق − المرتجع. `null` يعني «الحساب مش
 * معروف» وما بنخزّنش صفر مكانه.
 */
export function balanceBlockOf(
  invoice: Invoice,
  bal: InvoiceBalance | null | undefined,
  savedAt: string = new Date().toISOString(),
): InvoiceBalanceBlock | null {
  if (!bal) return null;
  const total = round2(Number(invoice.total) || 0);
  const previous = round2(Number(bal.previous) || 0);
  const effect = round2(Number(bal.effect) || 0);
  const returns = isReturnType(invoice.invoice_type);
  const block: InvoiceBalanceBlock = {
    previous,
    effect,
    total,
    grand: round2(returns ? previous - total : previous + total),
    paid: returns ? 0 : round2(total - effect),
    remaining: round2(Number(bal.remaining) || 0),
    current: round2(Number(bal.current) || 0),
    saved_at: savedAt,
  };
  const overpaid = round2(Number(bal.overpaid) || 0);
  if (overpaid > 0) block.overpaid = overpaid;
  // رصيد الطرف النهاردة (لو الحساب الحيّ عرفه): الورق بيطبعه آخر سطر، فلازم يفضل مع البلوك.
  const closing = num(bal.closing);
  if (closing !== null) block.closing = round2(closing);
  return block;
}

/**
 * البلوك المخزّن على الفاتورة، أو `null` لما يكون غايب أو ناقص.
 *
 * أي رقم مش سليم (نص، NaN، حقل ناقص) معناه «مفيش بلوك» — الفاتورة ترجع للحساب الحقيقي بدل ما
 * تطبع رقم نصّه بايظ.
 */
export function storedBlockOf(invoice: Invoice | null | undefined): InvoiceBalanceBlock | null {
  const raw = invoice?.balance_block;
  if (!raw) return null;
  const previous = num(raw.previous);
  const effect = num(raw.effect);
  const total = num(raw.total);
  const grand = num(raw.grand);
  const paid = num(raw.paid);
  const remaining = num(raw.remaining);
  const current = num(raw.current);
  if (
    previous === null ||
    effect === null ||
    total === null ||
    grand === null ||
    paid === null ||
    remaining === null ||
    current === null
  ) {
    return null;
  }
  const block: InvoiceBalanceBlock = {
    previous,
    effect,
    total,
    grand,
    paid,
    remaining,
    current,
    saved_at: String(raw.saved_at ?? ""),
  };
  const overpaid = num(raw.overpaid);
  if (overpaid !== null && overpaid > 0) block.overpaid = overpaid;
  // رصيد الطرف النهاردة (١٫٩٤٧٦): اختياري — البلوك القديم مالوش الرقم، والفاتورة ترجع لـ`current`.
  const closing = num(raw.closing);
  if (closing !== null) block.closing = round2(closing);
  return block;
}

/** نفس شكل `InvoiceBalance` اللي الشاشة والورق بياخدوه، من الأرقام المخزّنة. */
/**
 * **`paid` بيسيب البلوك** (٣٠ ديسمبر ٢٠٢٦، بوابة `tsc` في CI): شاشة الفاتورة بقت بتقرا «المدفوع»
 * من البلوك المخزّن (`paidShownFor({ storedPaid })`) عشان رقم واحد للمدفوع على الشاشة والورق —
 * والدالة دي كانت بترجّع الأربعة أرقام وتسيبه، فالشاشة ماكانتش تلاقيه.
 */
export function storedBalanceOf(
  invoice: Invoice | null | undefined,
): (InvoiceBalance & { paid?: number }) | null {
  const block = storedBlockOf(invoice);
  if (!block) return null;
  return {
    previous: block.previous,
    effect: block.effect,
    remaining: block.remaining,
    current: block.current,
    ...(num(block.closing) !== null ? { closing: round2(Number(block.closing)) } : {}),
    ...(block.overpaid ? { overpaid: block.overpaid } : {}),
    ...(typeof block.paid === "number" ? { paid: block.paid } : {}),
  };
}

/**
 * البلوك اللي بيتحسب وقت الحفظ من نفس مصادر الورق (`paperAccountFor`) — نفس الرقم اللي الشاشة
 * والورق بيعرضوه في اللحظة دي، مرة واحدة، وبعد كده بيتقرا من المخزّن.
 */
export function blockForSave(sources: PaperAccountSources, savedAt?: string): InvoiceBalanceBlock | null {
  return balanceBlockOf(sources.invoice, paperAccountFor(sources), savedAt);
}
