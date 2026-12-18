/**
 * إجمالي السطر — **معادلة واحدة** للجهاز كله.
 *
 * كانت في `data.ts` والعروض بتكرّرها في `promotions.ts` بمعادلة تانية: العروض بتستخدم السعر الخام
 * و`Math.round`، والسيرفر بيقرّب السعر خانتين قبل الضرب. ٣ × ٣٣٫٣٣٥ بخصم عرض ٧٫١٤٢٩٪ كانت تطلع
 * على الشاشة **92.86** والسيرفر يحفظ **92.88** — ونفس السطر بخصم يدوي 92.88 (١٨ ديسمبر ٢٠٢٦).
 *
 * التقريب هنا نفس تقريب Postgres: `round(qty * price * (1 - disc/100), 2)` على `numeric`.
 * `Math.round(x*100)/100` لوحده بيسيب قرش أقل في حالات زي 19.5×53.91، فالسطر المطبوع غير المحفوظ.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

export function lineTotal(qty: number, price: number, discountPct = 0): number {
  const d = Math.min(Math.max(Number(discountPct) || 0, 0), 100);
  const q = Math.round((Number(qty) || 0) * 1000) / 1000;
  const p = Math.round((Number(price) || 0) * 100) / 100;
  return round2(q * p * (1 - d / 100));
}
