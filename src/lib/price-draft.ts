/**
 * **مسودة سعر في قايمة الأسعار** (٢٥ ديسمبر ٢٠٢٦، vc278).
 *
 * خانة السعر كانت بتحفظ على `onBlur` بس. اللي بيحصل في الشاشة إن اللوحة بتتقفل (أو الصف بيتشال)
 * فالخانة بتتشال من الشجرة **من غير ما `blur` يتنادى** — الرقم اللي اتكتب يضيع، والقايمة تفضل
 * «مفيش أصناف مسعّرة». والكتابة كمان كانت بتفضل في الطابور من غير ما تتحوّل لصف.
 *
 * الحل: كل كتابة بتتحفظ في مسودة، والمسودة بتتفضّى عند الخروج من الخانة **وعند قفل اللوحة**.
 */
export type PriceDraft = Map<string, string>;

export function setDraftPrice(draft: PriceDraft, listId: string, productId: string, value: string): void {
  draft.set(`${listId}:${productId}`, value);
}

/** اللي لسه ما اتحفظش — بيتنادى بيه الحفظ وقت قفل اللوحة. */
export function takeDraftPrices(draft: PriceDraft): Array<{ listId: string; productId: string; value: string }> {
  const out = [...draft.entries()].map(([key, value]) => {
    const [listId, productId] = key.split(":");
    return { listId: listId ?? "", productId: productId ?? "", value };
  });
  draft.clear();
  return out;
}

/**
 * **سعر القايمة بيتكتب صف حقيقي على الجهاز** (٢٥ ديسمبر ٢٥ ديسمبر ٢٠٢٦، vc278): الكتابة كانت بتتحط
 * في الطابور بس، فالشاشة تقول «مفيش أصناف مسعّرة»، والنسخة الاحتياطية تصدّر جدول
 * `price_list_prices` فاضي — القايمة تبقى موجودة في `_pending.writes` بس وتضيع مع أي تنضيف للطابور.
 */
export interface ListPriceRow {
  id?: string;
  list_id: string;
  product_id: string;
  price: number;
}

export function upsertListPriceRow<T extends ListPriceRow>(
  rows: T[],
  listId: string,
  productId: string,
  price: number,
): ListPriceRow[] {
  const kept = (rows ?? []).filter((r) => !(r.list_id === listId && r.product_id === productId));
  // صفر = «الصنف مش في القايمة» = صف مش موجود، مش صف بسعر صفر.
  if (!(price > 0)) return kept;
  return [...kept, { id: `local:${listId}:${productId}`, list_id: listId, product_id: productId, price }];
}
