import { round2 } from "./format";

/**
 * **«المدفوع» اللي بيتعرض جنب «الباقي من الفاتورة» لازم يطلع من نفس اللحظة** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الورقة كانت بتطبع «المدفوع» من البلوك المخزّن على الفاتورة و«الباقي من الفاتورة» محسوب دلوقتي،
 * والشاشة كانت بتعمل العكس — فالمستند الواحد بيطبع رقمين مش متوافقين، ومجموعهم مش الإجمالي.
 *
 * القاعدة هنا (نسخة «الاتنين حيّين»): المدفوع = الإجمالي − الباقي اللي بيتعرض + الزيادة المدفوعة.
 * كده `الإجمالي = المدفوع + الباقي` بيتحقق على أي ورقة وأي شاشة، والرقمين يطابقوا بعض للأبد.
 * لما مفيش باقي محسوب (حساب الطرف مش على الجهاز) بنرجع للمخزّن، وبعده للمدفوع اللي معانا.
 */
export function paidShownFor(o: {
  isReturn: boolean;
  total: number;
  /** «الباقي من الفاتورة» اللي هيتعرض/هيتطبع — نفس الرقم، مش رقم تاني. */
  remaining: number | null | undefined;
  overpaid?: number | null;
  /** المدفوع المخزّن في بلوك الفاتورة (لو موجود). */
  storedPaid?: number | null;
  /** paid_amount + السندات المربوطة — آخر حل. */
  fallbackPaid: number;
}): number {
  if (o.isReturn) return 0;
  const total = Number(o.total) || 0;
  if (o.remaining !== null && o.remaining !== undefined && Number.isFinite(Number(o.remaining))) {
    return Math.max(round2(total - (Number(o.remaining) || 0) + (Number(o.overpaid) || 0)), 0);
  }
  const stored = Number(o.storedPaid);
  if (o.storedPaid !== null && o.storedPaid !== undefined && Number.isFinite(stored)) return round2(stored);
  return round2(Number(o.fallbackPaid) || 0);
}
