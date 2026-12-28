import { persistedWriteSeq } from "./write-seq";

/**
 * **أرقام الرئيسية محفوظة، والقراءة فورية** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد قياس ×8).
 *
 * الرئيسية كانت بتاخد **٤٬٢٩٣ مللي** على موبايل ضعيف (×8) و٣٧٠ على جهاز سريع، لأنها الشاشة الوحيدة
 * اللي أرقامها بتتقري من قاعدة sql.js — فبناء القاعدة (١٥٫٥ ميجا SQLite من لقطة المخزن) كان على
 * المسار الحرج لأول شاشة يفتحها. الأرقام نفسها تلاتة: بيع اليوم، بيع الشهر، وعدّاد الفواتير.
 *
 * الحل مش رقم جديد: **نفس الأرقام المحسوبة من القاعدة بتتحفظ**، والقراءة الجاية بتاخدها فورًا.
 * البوابة هي **بصمة الكتابة** (`persistedWriteSeq`): الملخص بيتحفظ مع البصمة اللي اتولد عليها،
 * وبيتستخدم بس لو البصمة المحفوظة = البصمة الحالية **ونفس يوم القاهرة ونفس الشهر**. أي حفظ فاتورة،
 * تعديل، حذف أو استعادة بيزوّد البصمة ⇒ الملخص بقى قديم ⇒ الشاشة ما بتستخدمهوش وبتقرا من القاعدة.
 * يعني مفيش رقم قديم بيتعرض في السكوت.
 */
export interface SalesSplitNumbers {
  sales: number;
  returns: number;
  net: number;
}

export interface HomeSalesNumbers {
  today: SalesSplitNumbers;
  month: SalesSplitNumbers;
  count: number;
  /** أحدث صفوف للعرض (اختياري): نفس بوابة البصمة، فمفيش صف قديم بيتعرض. */
  recent?: unknown[];
}

export interface HomeSalesCache extends HomeSalesNumbers {
  /** أحدث ٦ فواتير زي ما القاعدة طلّعتها — نفس البوابة، عشان الرئيسية ما تحتاجش القاعدة للقايمة كمان. */
  recent?: unknown[];
  /** بصمة الكتابة وقت الحساب. */
  seq: number;
  /** يوم القاهرة اللي الرقم بتاعه محفوظ، وشهره — عشان «بيع اليوم» ما يفضلش رقم إمبارح. */
  dayKey: string;
  monthKey: string;
  at: number;
}

const keyOf = (userId: string) => `homesales:v1:${userId}`;

export function readHomeSalesCache(userId: string | null | undefined): HomeSalesCache | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(keyOf(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HomeSalesCache;
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed.today || !parsed.month || typeof parsed.count !== "number") return null;
    if (typeof parsed.seq !== "number" || typeof parsed.dayKey !== "string" || typeof parsed.monthKey !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeHomeSalesCache(
  userId: string | null | undefined,
  numbers: HomeSalesNumbers,
  dayKey: string,
  monthKey: string,
  recent?: unknown[],
): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const entry: HomeSalesCache = { ...numbers, seq: persistedWriteSeq(userId), dayKey, monthKey, at: Date.now() };
    if (Array.isArray(recent) && recent.length) entry.recent = recent;
    localStorage.setItem(keyOf(userId), JSON.stringify(entry));
  } catch {
    // التخزين رفض: مفيش ملخص محفوظ، والشاشة بتحسب من القاعدة زي الأول. مفيش رقم غلط بيتعرض.
  }
}

/**
 * الملخص صالح للعرض؟ لازم التلاتة مع بعض: نفس البصمة (مفيش كتابة بعد الحساب)، ونفس يوم القاهرة،
 * ونفس الشهر. أي اختلاف ⇒ `null` ⇒ الشاشة تقرا من القاعدة.
 */
export function freshHomeSalesCache(
  userId: string | null | undefined,
  dayKey: string,
  monthKey: string,
): HomeSalesNumbers | null {
  const hit = readHomeSalesCache(userId);
  if (!hit) return null;
  if (hit.dayKey !== dayKey || hit.monthKey !== monthKey) return null;
  if (hit.seq !== persistedWriteSeq(userId)) return null;
  return { today: hit.today, month: hit.month, count: hit.count, ...(hit.recent?.length ? { recent: hit.recent } : {}) };
}
