import { lineTotal } from "./data";
import type { InvoiceItem } from "./types";

/**
 * سطور فاتورة المرتجع من الفاتورة الأصلية.
 *
 * المرتجع بيرجّع بنفس سطر الفاتورة الأصلية: نفس الوحدة ومعاملها، ونفس الخصم، ونفس التكلفة اللي
 * اتحفظت — عشان المخزون يرجع كراتين مش قطع، والربح يتشال بالظبط زي ما اتحسب.
 *
 * كانت في مكان واحد جوه `useState` في `new-invoice.tsx`، فلو الفاتورة الأصلية وصلت بعد أول رسم
 * (الفاتورة مش في الكاش والنت بطيء) السطور تفضل فاضية للأبد ومفيش حاجة بتعبّيها. بقت هنا عشان
 * التعبئة المتأخرة تستخدم نفس المنطق بالحرف.
 */
export interface ReturnSourceLine {
  product_id?: string | null;
  product_name?: string | null;
  unit?: string | null;
  qty?: number | string | null;
  price?: number | string | null;
  discount?: number | string | null;
  unit_factor?: number | string | null;
  unit_cost?: number | string | null;
}

export interface ReturnSource {
  invoice_items?: ReturnSourceLine[] | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * @param returnable الكمية القابلة للإرجاع لكل صنف بالوحدة الأساسية (المباع ناقص اللي اترجع).
 * @param freezeCost  تكلفة الصنف دلوقتي، لو السطر الأصلي مالوش تكلفة محفوظة.
 */
export function seedReturnLines(
  source: ReturnSource | null | undefined,
  returnable: Map<string, number>,
  freezeCost: (productId: string | null | undefined, factor?: number | null) => number | null,
): InvoiceItem[] {
  if (!source) return [];
  return (source.invoice_items ?? [])
    .filter((i) => i.product_id)
    .map((i) => {
      const factor = Number(i.unit_factor) || 1;
      const maxBase = returnable.get(i.product_id as string) ?? 0;
      const qty = round2(Math.max(Math.min(Number(i.qty), maxBase / factor), 0));
      return {
        product_id: i.product_id,
        product_name: i.product_name,
        unit: i.unit,
        qty,
        price: Number(i.price),
        discount: Number(i.discount) || 0,
        unit_factor: factor,
        // The cost the sale was saved with, so the return takes back exactly the profit it made.
        unit_cost:
          Number(i.unit_cost) > 0 ? Number(i.unit_cost) : freezeCost(i.product_id, factor),
        total: 0,
      } as InvoiceItem;
    })
    .filter((i) => i.qty > 0)
    .map((i) => ({ ...i, total: lineTotal(i.qty, i.price, i.discount ?? 0) }));
}
