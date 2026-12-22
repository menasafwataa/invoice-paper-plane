/**
 * Whether the product form says exactly what the item already says.
 *
 * Tapping «حفظ» on an untouched form put a write in the queue: the queue said there was work to
 * send when nothing had changed, and an offline phone carried a change the user never made.
 */
export interface ProductPayload {
  name: string;
  code: string | null;
  unit: string;
  /**
   * **مش موجودة لما الخانة تكون مخفية** (٢٢ ديسمبر ٢٠٢٦): المندوب ما بيشوفش التكلفة، والحفظ ما
   * بيبعتهاش عشان ما يمسحش تكلفة الصنف (٩d99bac). فالمقارنة لازم تعرف تفرق بين «التكلفة زي ما هي»
   * و«مفيش تكلفة في الحفظ» — اللي مش موجود ما بيتقارنش.
   */
  cost_price?: number;
  sale_price: number;
  qty: number;
  min_qty: number;
  unit2_name: string | null;
  unit2_factor: number | null;
  unit2_price: number | null;
  category_id: string | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === "" ? null : String(v));

/** The row as it comes from the list: numbers may be strings, and the optional columns may be null. */
export interface ProductRow {
  name?: unknown;
  code?: unknown;
  unit?: unknown;
  cost_price?: unknown;
  sale_price?: unknown;
  qty?: unknown;
  min_qty?: unknown;
  unit2_name?: unknown;
  unit2_factor?: unknown;
  unit2_price?: unknown;
  category_id?: unknown;
}

export function unchangedProduct(existing: ProductRow, payload: ProductPayload): boolean {
  return (
    String(existing.name ?? "") === payload.name &&
    str(existing.code) === payload.code &&
    (str(existing.unit) ?? "قطعة") === payload.unit &&
    (payload.cost_price === undefined || num(existing.cost_price) === payload.cost_price) &&
    num(existing.sale_price) === payload.sale_price &&
    num(existing.qty) === payload.qty &&
    num(existing.min_qty) === payload.min_qty &&
    str(existing.unit2_name) === payload.unit2_name &&
    num(existing.unit2_factor) === payload.unit2_factor &&
    num(existing.unit2_price) === payload.unit2_price &&
    str(existing.category_id) === payload.category_id
  );
}
