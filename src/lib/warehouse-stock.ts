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
