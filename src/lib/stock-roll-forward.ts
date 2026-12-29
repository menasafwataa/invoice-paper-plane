import { applySavedStockAfterCounts } from "./stock-onhand";
import type { Invoice, Product } from "./types";

/**
 * **ترحيل الرصيد: الرقم اللي على الشاشة بيتخزن** (٢٩ ديسمبر ٢٠٢٦ — مقترح، مستني موافقة مينا).
 *
 * الحالة اللي وصلنا لها على بياناته: الشاشة بتحسب الرصيد = `products.qty` + حركة كل المستندات اللي
 * بعد الجرد، والحفظ مش بيكتب الرقم ده (بياناته اتعملت و`APPLY_STOCK_ON_SAVE` كان مقفول)، فـ٢٥ صنف
 * من ٣٩١ رقمهم المخزّن مختلف عن اللي بيشوفه — ومجموع الفرق +٢٠٢ قطعة.
 *
 * الترحيل بيكتب **نفس رقم الشاشة** في `products.qty`، وبيحط سقف التشغيل (`stock-cutover`) على
 * اللحظة دي — فكل المستندات تبقى «قبل السقف» ومش بتتحسب تاني وقت العرض. النتيجة: رقم واحد مخزّن،
 * والشاشة تقرا منه بدل ما تجمع ٥٤ ألف بند في كل رسم (الـ٤٩٠ ميجا).
 *
 * **مفيش تنفيذ هنا**: الدالة بتحسب الخطة بس. التنفيذ بيتنادى بعد موافقة مينا، ومن مكان واحد.
 */
export interface RollForwardRow {
  productId: string;
  /** الرقم المخزّن دلوقتي. */
  before: number;
  /** الرقم اللي على الشاشة — ده اللي هيتخزن. */
  after: number;
}

/**
 * الخطة: كل صنف رقمه المخزّن مختلف عن رقم الشاشة، بالفرق.
 *
 * بتستخدم **نفس دالة الشاشة** (`applySavedStockAfterCounts`) — مش حساب جديد، عشان الرقم المخزّن
 * والرقم المعروض ما يختلفوش أبدًا.
 */
export function rollForwardPlan(
  products: Product[],
  documents: Invoice[],
  countTimes: Map<string, number>,
  skipIds: Set<string> = new Set(),
): RollForwardRow[] {
  const shown = applySavedStockAfterCounts(products, documents, countTimes, skipIds);
  const before = new Map(products.map((p) => [String(p.id), Number(p.qty) || 0] as const));
  const out: RollForwardRow[] = [];
  for (const p of shown) {
    const id = String(p.id);
    const was = before.get(id) ?? 0;
    const now = Number(p.qty) || 0;
    // نص القرش: أي فرق أصغر من نص قرش مش فرق رقم.
    if (Math.abs(now - was) <= 0.0005) continue;
    out.push({ productId: id, before: round3(was), after: round3(now) });
  }
  return out;
}

/** مجموع الفروق — الرقم اللي مينا بيقارنه (كان +٢٠٢ على بياناته). */
export function rollForwardTotal(rows: RollForwardRow[]): number {
  return round3(rows.reduce((sum, r) => sum + (r.after - r.before), 0));
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** مفتاح «الترحيل اتعمل» — مرة واحدة لكل مستخدم، ولو اتمسح الرقم بيرجع يتخزن صح تاني. */
export const ROLL_FORWARD_KEY = (userId: string) => `stock-rollforward:v1:${userId}`;

export function rollForwardDone(userId: string | null | undefined): boolean {
  if (!userId || typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(ROLL_FORWARD_KEY(userId)) === "done";
  } catch {
    return false;
  }
}

/**
 * يسجّل إن الترحيل اتعمل. بيتنادى **بعد** ما الأرقام تتكتب فعلًا، ومش قبلها — عشان لو الكتابة
 * فشلت، الترحيل يتحاول تاني بدل ما يتقفل على نص شغل.
 */
export function markRollForwardDone(userId: string | null | undefined, at = Date.now()): boolean {
  if (!userId || typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(ROLL_FORWARD_KEY(userId), "done");
    localStorage.setItem(`${ROLL_FORWARD_KEY(userId)}:at`, String(at));
    return true;
  } catch {
    return false;
  }
}
