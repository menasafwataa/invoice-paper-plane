import { round2 } from "./format";

/**
 * **المرتجع اللي بيزيد عن اللي اتباع: يتسجّل ويتعلّم، ما يترفضش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * الجهاز بيمنع المرتجع الزيادة من زمان (الشاشة ومسار الحفظ، `item-writes.ts`). السيرفر ماكانش
 * بيفحص أصلًا، فمستند جاي من نسخة قديمة أو من مسار تاني كان بيتقبل بلا أي أثر.
 *
 * القرار: **ما نرفضش الحفظ أبدًا** — رفض مستند رجل كتبه أسوأ من مرتجع زيادة — بس ما نسيبوش صامت:
 * المستند بيتحفظ، ويتعلّم بعلامة فيها الكمية اللي زادت والسبب، ويظهر في قايمة يفتحها.
 *
 * الوحدة: كل حاجة بتتحول للوحدة الأساسية (`qty × unit_factor`) عشان كرتونة مقابل قطع ما تتقارنش غلط.
 */

export type ExcessLine = { product_id: string; sold: number; returned: number; excess: number };
export type ReturnFlag = { at?: string; reason: string; items: ExcessLine[] };

type Line = { product_id?: string | null; qty?: number | string | null; unit_factor?: number | string | null };

const base = (l: Line) => round2((Number(l.qty) || 0) * (Number(l.unit_factor) || 1));

/**
 * `sold`: بنود الفاتورة الأصلية. `returned`: كل اللي اترجع على الأصل ده (المرتجع الحالي + اللي قبله).
 * بيرجّع سطر لكل صنف زاد، أو قايمة فاضية لو مفيش زيادة.
 */
export function excessReturnLines(sold: readonly Line[], returned: readonly Line[]): ExcessLine[] {
  const soldBy = new Map<string, number>();
  for (const l of sold) {
    if (!l?.product_id) continue;
    soldBy.set(l.product_id, round2((soldBy.get(l.product_id) ?? 0) + base(l)));
  }
  const retBy = new Map<string, number>();
  for (const l of returned) {
    if (!l?.product_id) continue;
    retBy.set(l.product_id, round2((retBy.get(l.product_id) ?? 0) + base(l)));
  }
  const out: ExcessLine[] = [];
  for (const [productId, returnedQty] of retBy) {
    const soldQty = round2(soldBy.get(productId) ?? 0);
    const excess = round2(returnedQty - soldQty);
    if (excess > 0.004) out.push({ product_id: productId, sold: soldQty, returned: returnedQty, excess });
  }
  return out.sort((a, b) => b.excess - a.excess);
}

/** العلامة اللي بتتخزن على المستند، أو `null` لو مفيش زيادة (مفيش علامة على السليم). */
export function returnFlagOf(
  sold: readonly Line[],
  returned: readonly Line[],
  at: string = new Date().toISOString(),
): ReturnFlag | null {
  const items = excessReturnLines(sold, returned);
  if (!items.length) return null;
  const total = round2(items.reduce((sum, i) => sum + i.excess, 0));
  return {
    at,
    reason: `مرتجع بزيادة عن المباع: ${total} وحدة أساسية في ${items.length} صنف`,
    items,
  };
}

/** سطر واحد يتقال في الشاشة والقايمة. */
export function returnFlagLine(flag: ReturnFlag | null | undefined): string {
  if (!flag || !flag.items?.length) return "";
  const total = round2(flag.items.reduce((sum, i) => sum + (Number(i.excess) || 0), 0));
  return `${flag.reason} — الزيادة ${total}`;
}
