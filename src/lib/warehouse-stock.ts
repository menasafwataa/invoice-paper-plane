/**
 * اللي في المخزن، على الجهاز.
 *
 * القاعدة بترفض حذف مخزن فيه بضاعة، وبتقول الكمية. الشاشة كانت بتحط أمر الحذف في الطابور برضه:
 * المخزن يختفي من القايمة، وتوست يقول «اتحذف»، وتوست تاني يقول «السيرفر رفض». الحساب ده بيخلي
 * الرفض في نفس اللحظة، والرقم من الجهاز نفسه (١٩ ديسمبر ٢٠٢٦).
 *
 * المجموع بياخد القيمة المطلقة زي حارس القاعدة: صف برصيد سالب بيحجز المخزن برضه.
 */
export interface WarehouseLoad {
  /** مجموع الكميات المطلقة — نفس اللي حارس القاعدة بيجمعه. */
  qty: number;
  /** عدد الأصناف اللي ليهم رصيد. */
  items: number;
}

export function warehouseLoad(stock: Array<{ warehouse_id: string; qty: number }>, warehouseId: string): WarehouseLoad {
  let qty = 0;
  let items = 0;
  for (const row of stock) {
    if (row.warehouse_id !== warehouseId) continue;
    const n = Math.abs(Number(row.qty) || 0);
    if (n === 0) continue;
    qty += n;
    items += 1;
  }
  return { qty: Math.round(qty * 1000) / 1000, items };
}

/**
 * قيمة اللي في المخزن، بسعر الشراء.
 *
 * الكارت كان بيعرض «إجمالي ٥٠٠» وهو مجموع كميات أصناف بوحدات مختلفة: ٣ كراتين + ٥ كيلو + ٢ علبة
 * = ١٠. الرقم ده مالوش معنى؛ القيمة بالفلوس هي اللي بتتقرا. والصنف اللي من غير سعر شراء بيتقال
 * إنه مش محسوب، مش بيتحسب صفر (١٩ ديسمبر ٢٠٢٦).
 */
export function stockValue(lines: Array<{ qty: number; cost?: number | null | undefined }>): { value: number; unpriced: number } {
  let value = 0;
  let unpriced = 0;
  for (const line of lines) {
    const cost = Number(line.cost);
    const qty = Number(line.qty) || 0;
    if (!(cost > 0)) {
      if (qty !== 0) unpriced += 1;
      continue;
    }
    value += qty * cost;
  }
  return { value: Math.round(value * 100) / 100, unpriced };
}

/**
 * الفرق بين اللي في المخازن والكمية الحقيقية للصنف.
 *
 * الجرد بيحط الرقم على مستوى الشركة: `products.qty` بينزل من ١٠٠ لـ ٩٠، وصفوف المخازن تفضل
 * ٥٨ + ٤٢ = ١٠٠ — لأن الفرق بيتحفظ «من غير مخزن». فالشاشة كانت بتجمع ١٠٠ والمخزون يقول ٩٠، ومفيش
 * حاجة تقول إن فيه ١٠ قطع مش في أي مخزن (٢٠ ديسمبر ٢٠٢٦). الرقم اللي بيتعرض لازم يساوي
 * `products.qty`، والفرق يبان في سطر لوحده — بالموجب لما يكون فيه رصيد مش متخصّص، وبالسالب لما
 * المخازن تكون أكبر من الحقيقة.
 */
export interface AllocationLine {
  product_id: string;
  /** الموجب: كمية حقيقية مش في أي مخزن. السالب: المخازن أكبر من الحقيقة. */
  qty: number;
}

export interface StockAllocation {
  lines: AllocationLine[];
  /** قيمة الفرق بأسعار الشراء. */
  value: number;
  /** مجموع الكميات الحقيقية (`products.qty`) — الرقم اللي الشاشة لازم توصله. */
  truthQty: number;
  /** مجموع صفوف المخازن. */
  allocatedQty: number;
  /** فيه صنف المخازن أكبر من حقيقته. */
  over: boolean;
}

export function stockAllocation(
  products: Array<{ id: string; qty?: number | null; cost_price?: number | null }>,
  stock: Array<{ product_id: string; qty: number | null }>,
): StockAllocation {
  const allocated = new Map<string, number>();
  for (const row of stock) {
    const id = row?.product_id;
    if (!id) continue;
    allocated.set(id, (allocated.get(id) ?? 0) + (Number(row.qty) || 0));
  }
  const lines: AllocationLine[] = [];
  let value = 0;
  let truthQty = 0;
  let allocatedQty = 0;
  let over = false;
  for (const p of products) {
    const truth = Number(p.qty) || 0;
    const inWarehouses = allocated.get(p.id) ?? 0;
    truthQty += truth;
    allocatedQty += inWarehouses;
    const diff = Math.round((truth - inWarehouses) * 1000) / 1000;
    if (diff === 0) continue;
    if (diff < 0) over = true;
    lines.push({ product_id: p.id, qty: diff });
    value += diff * (Number(p.cost_price) || 0);
  }
  return {
    lines,
    value: Math.round(value * 100) / 100,
    truthQty: Math.round(truthQty * 1000) / 1000,
    allocatedQty: Math.round(allocatedQty * 1000) / 1000,
    over,
  };
}

/**
 * الكمية اللي ينفع تتحوّل من مخزن.
 *
 * صف المخزن مش دليل على الكمية: بعد جرد بيخفّض `products.qty`، صف المخزن بيفضل على الرقم القديم،
 * فالمندوب كان يقدر يحوّل أكتر من اللي موجود فعلًا (٩٠ حقيقية، ٥٨ في w1، وتحويل ٥٠ يعدّي).
 * المتاح = اللي في المخزن، بس في حدود الحقيقة ناقص اللي محجوز في باقي المخازن.
 */
export function transferAvailable(productQty: number | null | undefined, sourceQty: number | null | undefined, otherWarehousesQty: number | null | undefined): number {
  const truth = Number(productQty) || 0;
  const source = Number(sourceQty) || 0;
  const others = Number(otherWarehousesQty) || 0;
  const room = truth - others;
  const available = Math.min(source, room);
  return available > 0 ? Math.round(available * 1000) / 1000 : 0;
}
