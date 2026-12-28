/**
 * خصم الفاتورة: **الخانة اللي المستخدم كتب فيها هي اللي تحكم**.
 *
 * مينا (٢٨ ديسمبر ٢٠٢٦، فاتورة 16729): كتب خصم **٧ ج.م** على إجمالي ٦٬٨٨٧، والبرنامج كتب النسبة
 * **٠٫١٪** لوحده، ووقت الحفظ النسبة هي اللي كسبت ⇒ اتحفظ الخصم **٦٫٨٩** والإجمالي **٦٬٨٨٠٫١١**
 * بدل ٦٬٨٨٠. القاعدة اللي طلبها: المبلغ المكتوب يتحفظ بالحرف، والنسبة تتحسب للعرض بس — والعكس.
 *
 * الشاشة كانت بتحتفظ برقم واحد وبوليان (نسبة/مبلغ)، فأي لمسة على الخانة التانية كانت بتقلب البوليان
 * وتخلي الخانة اللي ما اتكتبتش هي اللي تحكم. بقى الحساب هنا: القيمة النشطة (اللي اتكتبت) بس هي
 * الداخلة في الحساب، والتانية عرض محسوب ما بيرجعش للرقم.
 */

/** الخانة اللي اتكتب فيها آخر رقم. */
export type DiscountMode = "amount" | "percent";

/** المبلغ اللي بيتحفظ في `discount` — وهو اللي بيخصم من الإجمالي فعلًا. */
export function discountValueOf(input: {
  mode: DiscountMode;
  /** المبلغ المكتوب في خانة المبلغ (بيتجاهل في وضع النسبة). */
  amount: number;
  /** النسبة المكتوبة في خانة النسبة (بتتجاهل في وضع المبلغ). */
  percent: number;
  subtotal: number;
}): number {
  const base = Math.max(Number(input.subtotal) || 0, 0);
  if (input.mode === "percent") {
    const pct = Math.min(Math.max(Number(input.percent) || 0, 0), 100);
    return Math.round(((pct / 100) * base + Number.EPSILON) * 100) / 100;
  }
  // المبلغ كما كتبه: مش بيتقرّب ولا بيتحوّل لنسبة. الأكبر من الإجمالي بيتحدّد بالإجمالي زي ما كان.
  return Math.min(Math.max(Number(input.amount) || 0, 0), base);
}

/** نوع الخصم اللي بيتسجل مع الفاتورة (`discount_kind`). */
export function discountKindOf(mode: DiscountMode): "amount" | "percent" {
  return mode === "percent" ? "percent" : "amount";
}

/** النسبة اللي بتتحفظ في `discount_pct` — صفر في وضع المبلغ. */
export function discountPercentOf(mode: DiscountMode, percent: number): number {
  if (mode !== "percent") return 0;
  return Math.min(Math.max(Number(percent) || 0, 0), 100);
}

/** النسبة للعرض فقط: في وضع المبلغ بتتحسب من المبلغ، ومش بتتحفظ ولا بتدخل الحساب. */
export function shownPercent(input: { mode: DiscountMode; amount: number; percent: number; subtotal: number }): number {
  if (input.mode === "percent") return Math.min(Math.max(Number(input.percent) || 0, 0), 100);
  const base = Math.max(Number(input.subtotal) || 0, 0);
  const value = discountValueOf(input);
  if (base <= 0 || value <= 0) return 0;
  return Math.round((value / base) * 100 * 100) / 100;
}
