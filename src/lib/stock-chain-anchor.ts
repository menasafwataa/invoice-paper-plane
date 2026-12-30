/**
 * **السلسلة بتبدأ من آخر جرد** (٣٠ ديسمبر ٢٠٢٦).
 *
 * شاشة حركة الصنف بتحسب «رصيد أول المدة» = المخزّن − كل الحركات. في بيانات مينا الـ٣٥٣ صف جرد كلهم
 * بلا `qty_before`/`qty_after` (الصفوف دي بقت بتتكتب بالأرقام من ٢٤ ديسمبر، والقديم لأ)، فالسلسلة
 * بتتخطاهم (`movementChain` بتقبل بس الصفوف اللي ليها رقمين) وتطرح كل مستندات الصنف من أوله:
 * «جولدن كونو ٥ ج» مخزّنه ٠ ومستنداته ٩٦٣٫٦ ⇒ افتتاحي **‎-٩٦٣٫٦**، و«كوكي وجبة ٨ قطع» ٣ و٧٢٠ ⇒ **‎-٧١٧**.
 * ٣٣١ صنف من ٣٩١ بيطبعوا رقم زي ده، و٢١ بس بيتخبّوا كـ«رقم مخترع».
 *
 * القاعدة هنا: **الجرد رقم مطلق** — لحظة الجرد الرصيد بقى كذا، وكل مستند قبل اللحظة دي ابتلعه الجرد
 * (الفرق بين المخزّن والمستندات هو نفسه اللي الترحيل بيتعامل معاه). فالسلسلة تبدأ من الجرد:
 * الافتتاحي = رقم الجرد، وبعده بس الحركات اللي بعده. مفيش رقم بيتلفّق، والفرق اللي بيفضل بين السلسلة
 * والمخزّن بيتقال في سطر لوحده (`unexplained`) بدل ما يتحوّل لافتتاحي.
 *
 * الدالة دي حساب بحت: ما بتقراش حاجة وما بتكتبش حاجة.
 */
export interface ChainEvent {
  /** لحظة الحركة (ms). */
  at: number;
  /** أثرها على الرصيد بالوحدة الأساسية (موجب داخل · سالب خارج). */
  effect: number;
}

export interface CountAnchor {
  at: number;
  qty: number;
}

export interface AnchoredChain {
  /** رصيد أول المدة المعروض. */
  opening: number;
  /** true لما الافتتاحي يكون رقم جرد حقيقي (مش محسوب). */
  openingFromCount: boolean;
  /** الرصيد بعد آخر حركة في السلسلة. */
  closing: number;
  /** اللي بيفضل بين السلسلة والمخزّن — بيتقال في سطر، مش بيتحوّل لافتتاحي. */
  unexplained: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * آخر صف جرد برقم مطلق. الصف اللي بلا رقم (`qty` مش موجود) ما بيتاخدش.
 * الترتيب بـ`applied_at` لو موجود (وقت ما اتحسب) وإلا `created_at` — نفس قاعدة `movementChain`.
 */
export function lastCountAnchor(
  rows: Array<{ kind?: string | null; created_at?: string | null; applied_at?: string | null; qty?: number | null }> | null | undefined,
): CountAnchor | null {
  let best: CountAnchor | null = null;
  for (const r of rows ?? []) {
    if (!r || String(r.kind ?? "") !== "count") continue;
    const qty = Number(r.qty);
    if (!Number.isFinite(qty)) continue;
    const at = Date.parse(String(r.applied_at || r.created_at || ""));
    if (!Number.isFinite(at)) continue;
    if (!best || at >= best.at) best = { at, qty };
  }
  return best;
}

export function anchoredChain(
  currentQty: number,
  events: ChainEvent[] | null | undefined,
  anchor: CountAnchor | null | undefined,
): AnchoredChain {
  const current = Number(currentQty) || 0;
  const list = (events ?? []).filter((e) => e && Number.isFinite(Number(e.at)) && Number.isFinite(Number(e.effect)));
  const total = list.reduce((sum, e) => sum + Number(e.effect), 0);
  if (!anchor) {
    const closing = round3(current);
    return { opening: round3(current - total), openingFromCount: false, closing, unexplained: 0 };
  }
  const opening = round3(Number(anchor.qty) || 0);
  // الحركة اللي في نفس لحظة الجرد محسوبة في رقم الجرد نفسه — ما تتعدّش تاني.
  const after = list.filter((e) => Number(e.at) > anchor.at).reduce((sum, e) => sum + Number(e.effect), 0);
  const closing = round3(opening + after);
  return { opening, openingFromCount: true, closing, unexplained: round3(current - closing) };
}
