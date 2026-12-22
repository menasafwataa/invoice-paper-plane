import { cairoDay } from "./cairo-time";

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
  const [year, month, date] = wanted.split("-").map((n) => Number(n));
  if (!year || !month || !date) return undefined;
  const at = new Date(year, month - 1, date, now.getHours(), now.getMinutes(), now.getSeconds(), 0);
  if (Number.isNaN(at.getTime())) return undefined;
  return at.toISOString();
}
