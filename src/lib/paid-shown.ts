import { round2 } from "./format";

/**
 * **بلوك حساب الفاتورة لازم يقفل حسابيًا، وكل رقم فيه = رقم كشف الحساب** (٣٠ ديسمبر ٢٠٢٦).
 *
 * اللي كان بيحصل على الورق (ق-06307 وCR-10722):
 *  - «الإجمالي» = الحساب السابق + إجمالي الفاتورة، و«الباقي من الفاتورة» كان محسوب بتوزيع السندات
 *    غير المربوطة (صفر)، فالسطور ما كانتش تقفل: ٣٬٣٤٠ − ٢٬٠٣٠ ≠ ٠.
 *  - «رصيد الحساب بعد الفاتورة» كان بيجمع **كل السندات اللي بعد الفاتورة** من غير فواتيرها — ففاتورة
 *    فبراير ٢٠٢٦ طلعت «٣٩٬٨١٠ علينا» وحساب العميل الحقيقي ٤٬٢٧٢ لنا.
 *
 * القاعدة (قرار مينا: الورق = كشف الحساب، والباقي = الإجمالي − المدفوع):
 *  - `effect` (أثر المستند على حساب الطرف) هو الرقم المرجعي: مدفوع الفاتورة = إجماليها − أثرها،
 *    والباقي منها = أثرها (مش أقل من صفر، والزيادة بتتقال لوحدها).
 *  - رصيد الحساب بعد المستند = الحساب السابق + أثره — يعني الرقم اللي الكشف بيقف عليه عند المستند ده،
 *    مش رصيد النهاردة.
 */

/** المدفوع على المستند: الإجمالي − أثره (أثره = اللي لسه على العميل من المستند ده). */
export function paidShownFor(o: {
  isReturn: boolean;
  total: number;
  /** أثر المستند على حساب الطرف (`InvoiceBalance.effect`). `null` لما الحساب الحيّ مش متاح. */
  effect: number | null | undefined;
  /** مدفوع البلوك المخزّن (لو الفاتورة عليها بلوك والحيّ مش متاح). */
  storedPaid?: number | null;
  /** آخر حل: `paid_amount` من الصف. */
  fallbackPaid: number;
}): number {
  if (o.isReturn) return 0;
  if (o.effect !== null && o.effect !== undefined && Number.isFinite(Number(o.effect))) {
    return Math.max(round2((Number(o.total) || 0) - Number(o.effect)), 0);
  }
  const stored = Number(o.storedPaid);
  if (o.storedPaid !== null && o.storedPaid !== undefined && Number.isFinite(stored)) return round2(stored);
  return round2(Number(o.fallbackPaid) || 0);
}

/**
 * **الزيادة المدفوعة على الفاتورة** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: دفع ١٬٣٠٠ على فاتورة ١٬١٦٤ فالشاشة
 * «المدفوع ١٬٣٠٠ · الباقي ٠» — والـ١٣٦ الزيادة مش ظاهرة في أي سطر، والمجموع مش بيساوي الإجمالي).
 *
 * الأثر السالب معناه إن المستند خبّط الحساب لتحت: اللي اتدفع أكبر من الإجمالي. الرقم ده بيتقال
 * في سطره، فالمدفوع + الباقي − الزيادة = الإجمالي على الشاشة والورق.
 */
export function overpaidShownFor(o: { isReturn: boolean; effect: number | null | undefined }): number {
  if (o.isReturn) return 0;
  if (o.effect === null || o.effect === undefined || !Number.isFinite(Number(o.effect))) return 0;
  return Math.max(round2(-Number(o.effect)), 0);
}

/** الباقي من المستند = أثره (مش أقل من صفر). */
export function remainingShownFor(o: {
  isReturn: boolean;
  effect: number | null | undefined;
  /**
   * **الباقي بتاع الحساب** (`InvoiceBalance.remaining` — بعد توزيع سندات الطرف).
   *
   * **حكم مينا (٣٠ ديسمبر ٢٠٢٦): كشف الحساب هو الحقيقة.** الباقي اللي على الورق = اللي القايمة
   * والكشف بيقولوه، مش أثر المستند. مقاس: ٢٬٣٢٤ فاتورة عند مينا «باقيها» على الورق غلط، بمجموع
   * 7,220,394.68، منها ٢٬٣٠١ فاتورة باقيها لازم يبقى صفر.
   */
  remaining?: number | null;
  storedRemaining?: number | null;
  /** لو مفيش أثر: الإجمالي − المدفوع. */
  total: number;
  paid: number;
}): number {
  if (o.isReturn) return 0;
  if (o.remaining !== null && o.remaining !== undefined && Number.isFinite(Number(o.remaining))) {
    return Math.max(round2(Number(o.remaining)), 0);
  }
  if (o.effect !== null && o.effect !== undefined && Number.isFinite(Number(o.effect))) {
    return Math.max(round2(Number(o.effect)), 0);
  }
  const stored = Number(o.storedRemaining);
  if (o.storedRemaining !== null && o.storedRemaining !== undefined && Number.isFinite(stored)) return round2(stored);
  return Math.max(round2((Number(o.total) || 0) - (Number(o.paid) || 0)), 0);
}

/** رصيد الحساب بعد المستند = الحساب السابق + أثره. */
export function balanceAfterFor(o: {
  previous: number | null | undefined;
  effect: number | null | undefined;
  /** شبكة أمان: رقم البلوك المخزّن لما الأثر مش متاح. */
  storedCurrent?: number | null;
}): number | null {
  if (o.previous !== null && o.previous !== undefined && o.effect !== null && o.effect !== undefined) {
    return round2((Number(o.previous) || 0) + (Number(o.effect) || 0));
  }
  const stored = Number(o.storedCurrent);
  if (o.storedCurrent !== null && o.storedCurrent !== undefined && Number.isFinite(stored)) return round2(stored);
  return null;
}

/**
 * **الجزء اللي اتغطّى من حساب العميل** (٣٠ ديسمبر ٢٠٢٦، حكم مينا: الكشف هو الحقيقة).
 *
 * أثر المستند أكبر من باقيه يعني سندات الطرف على الحساب غطّت الفرق: فاتورة ٥٠٠ مدفوع منها ٣٠٠،
 * وسند ١٠٠ على الحساب ⇒ أثر ٢٠٠، باقي ١٠٠، والـ١٠٠ التانية **مسدَّدة من حسابه**. السطر ده بيقولها
 * باسمها، فمافيش رقمين اسمهم «باقي» على نفس الورقة.
 */
export function coveredFromAccountFor(o: {
  isReturn: boolean;
  effect: number | null | undefined;
  remaining: number | null | undefined;
}): number {
  if (o.isReturn) return 0;
  if (o.effect === null || o.effect === undefined || o.remaining === null || o.remaining === undefined) return 0;
  const diff = round2(Number(o.effect) - Number(o.remaining));
  return diff > 0.004 ? diff : 0;
}
