import { cairoDay, cairoSameTimeOn } from "./cairo-time";

/**
 * **تاريخ السند بيتخزن زي ما اختاره، والوقت بيفضل وقت الحفظ** (٢٢ ديسمبر ٢٠٢٦، مينا: «السند مفيهوش
 * تاريخ»).
 *
 * التاريخ على السند هو `created_at`. لو المستخدم ساب اليوم زي ما هو، السطر بيتكتب بوقت الحفظ بالظبط
 * (زي ما كان)، عشان ترتيب الكشف يفضل زي ما هو. ولو اختار يوم تاني، بنحط نفس الساعة على اليوم الجديد:
 * اليوم هو اللي بيتغيّر، مش ترتيب السندات اللي في نفس اليوم.
 */
export function voucherCreatedAt(day: string, now: Date = new Date()): string | undefined {
  const wanted = (day ?? "").trim();
  if (!wanted) return undefined;
  if (wanted === cairoDay(now)) return undefined;
  // **بتوقيت القاهرة مش توقيت الموبايل** (٢٢ ديسمبر ٢٠٢٦): السند بتاريخ تاني كان بيتخزن بلحظة
  // بتوقيت الجهاز، فاليوم القاهري بيقع غلط في الكشف والتقارير. نفس الدالة اللي الفواتير بتستخدمها.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wanted)) return undefined;
  return cairoSameTimeOn(wanted, now);
}
