/**
 * المرتجع بيرجّع فلوس إزاي؟
 *
 * المرتجع بيفتح بسعر البيع، فقيمته بتتخصم من حساب العميل في الحالتين. الفرق في الخزنة:
 *  - «إشعار دائن»: الحساب بس هو اللي بينقص، والخزنة ما تتلمسش.
 *  - «إرجاع كاش»: الخزنة بتنقص بقيمة المرتجع، والحساب ما بينقصش بالفلوس اللي اتردت (بتتسجل
 *    دفعة سالبة، فترجّع المبلغ على حسابه زي ما كان).
 *
 * الكاش اللي بيترد ما يعدّيش اللي العميل دفعه فعلاً في الفاتورة الأصلية، وناقص أي كاش اترد
 * له قبل كده على نفس الفاتورة. لو مفيش حاجة متبقية، المرتجع يتحول إشعار دائن.
 */
export type RefundKind = "cash" | "account";

export type RefundPlan = { kind: RefundKind; cashAmount: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

export function refundPlan(o: {
  returnTotal: number;
  paidOnSource: number;
  alreadyRefundedCash?: number;
  wantsCash: boolean;
}): RefundPlan {
  if (!o.wantsCash) return { kind: "account", cashAmount: 0 };
  const total = Math.max(round2(Number(o.returnTotal) || 0), 0);
  const paid = Math.max(round2(Number(o.paidOnSource) || 0), 0);
  const already = Math.max(round2(Number(o.alreadyRefundedCash) || 0), 0);
  const available = round2(Math.max(paid - already, 0));
  const cashAmount = round2(Math.min(total, available));
  if (cashAmount <= 0) return { kind: "account", cashAmount: 0 };
  return { kind: "cash", cashAmount };
}

/**
 * سطر بيقول المرتجع رجّع فلوسه إزاي، للعرض على شاشة الفاتورة.
 *
 * المرتجع القديم (قبل ما الخانة تتولد) مالهوش refund_kind، وبنقول عليه «مرتجع قديم» بدل ما
 * نخترع إنه كاش ولا إشعار — الرقم اللي عليه هو اللي بيتحسب، واللي يعرف كان إيه هو اللي عمله.
 */
export type RefundLine = { label: string; amount: number; cash: boolean } | null;

export function refundLineOf(inv: {
  invoice_type: string;
  refund_kind?: string | null;
  refund_cash?: number | null;
  total: number;
}): RefundLine {
  if (inv.invoice_type !== "sale_return" && inv.invoice_type !== "purchase_return") return null;
  const kind = inv.refund_kind ?? null;
  if (kind === "cash") {
    const amount = round2(Number(inv.refund_cash) || 0);
    return { label: "cash", amount, cash: true };
  }
  if (kind === "account") return { label: "account", amount: round2(Number(inv.total) || 0), cash: false };
  return { label: "legacy", amount: round2(Number(inv.total) || 0), cash: false };
}

/**
 * **الخانة متعطلة ولا لأ؟** (٢٤ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * مرتجع على فاتورة **آجل غير مدفوعة** كان بياخد علامة «ردّ الكاش للعميل من الخزنة» ويتجاهلها في
 * الحساب: إشعار دائن بيمسح الدين، ومفيش حركة كاش، و«رد كاش لعميل» في التقرير = صفر. العميل يبقى
 * خد الاتنين: البضاعة اترجعت والدين اتشال، ومفيش كاش خرج — والعلامة بتوهم إنه خرج.
 *
 * القرار: الخانة **تتعطل** على الفاتورة اللي ما اتدفعش فيها حاجة، والسبب يتكتب جنبها. اللي محتاج
 * كاش فعلاً يعمله حركة صرف نقدي منفصلة. ودي دالة واحدة بتحكم الشاشة والمستند والتقرير، عشان
 * الثلاثة ما يختلفوش.
 */
export const CASH_REFUND_BLOCKED_REASON = "الفاتورة مش مدفوعة — مفيش كاش اتدفع يترد";

export function cashRefundBlocked(o: {
  isReturn: boolean;
  /** فيه فاتورة أصلية مربوطة؟ من غير أصل مفيش مدفوع نعرف نحسب عليه، فالسقف هو إجمالي المرتجع. */
  hasSource: boolean;
  /** المدفوع على الفاتورة الأصلية. */
  sourcePaid: number | null | undefined;
}): boolean {
  if (!o.isReturn || !o.hasSource) return false;
  return round2(Math.max(Number(o.sourcePaid) || 0, 0)) <= 0;
}

/** السبب اللي بيتكتب جنب الخانة، أو `null` لو الخانة شغالة. */
export function cashRefundBlockReason(o: {
  isReturn: boolean;
  hasSource: boolean;
  sourcePaid: number | null | undefined;
}): string | null {
  return cashRefundBlocked(o) ? CASH_REFUND_BLOCKED_REASON : null;
}
