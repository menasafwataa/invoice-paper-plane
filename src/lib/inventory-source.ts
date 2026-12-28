import { useMemo } from "react";
import type { Product } from "@/lib/types";
import { useBranchStock } from "@/lib/branch-view";
import { narrowed, type BranchView } from "@/lib/branch-scope";
import { useNotLoaded } from "@/lib/offline-status";
import { usePendingStockCounts, useProductsWithPending } from "@/lib/pending";
import { stockAlertCounts, type StockAlertCounts } from "@/lib/stock-alert";
import { shownPurchaseCost } from "./last-purchase-cost";

/**
 * **مصدر واحد لقايمة المخزون وعدّاداتها** (٢٦ ديسمبر ٢٠٢٦، بند ٢٧).
 *
 * الرئيسية وشاشة المخزون كانوا بيبنوا القايمة مرتين: الرئيسية بـ`homeStockSource` والشاشة بكود
 * مكتوب جواها. النسختين اختلفوا في تلات حاجات، وكل واحدة بتغيّر الرقم:
 *
 * 1. **الجرد اللي لسه على الجهاز** (`usePendingStockCounts`): الشاشة بتاخده والرئيسية ما كانتش
 *    بتاخده — فصنف اتجرد على ٠ يبان ٠ في المخزون والرقم القديم في الرئيسية.
 * 2. **أرصدة الفروع مش على الجهاز**: الرئيسية كانت بتخفي التنبيه (قايمة فاضية)، والشاشة كانت
 *    بتحوّل كل صنف لصفر وتعدّهم «خلصوا» في البانر بتاعها. نفس الجهاز، رقمين.
 * 3. **العدّاد**: الشاشة كانت بتعرض عدد القايمة اللي بعد فلتر `?low=1` (بيدخل فيه السالب
 *    واللي رصيده مش متسجل)، والرئيسية بتعرض «خلص» لوحده — ٧٣ قصاد ٦٥ لنفس الأصناف.
 *
 * القاعدة من هنا: **القايمة والعدّادات من الدالة دي**. مفيش شاشة بتبني قايمة مخزون بنفسها.
 */

/** القايمة المعروضة، وهل الرقم معروف. `stockUnknown` = الرقم مش على الجهاز، مش صفر. */
export function inventoryRowsFor(
  products: Product[],
  figures: Map<string, { qty: number }> | null,
  view: BranchView,
  figuresMissing: boolean,
): { rows: Product[]; stockUnknown: boolean } {
  if (!narrowed(view) || !figures) return { rows: products, stockUnknown: false };
  // أرصدة الفروع مش على الجهاز ≠ صفر لكل صنف: مفيش قايمة ومفيش عدّاد.
  if (figuresMissing) return { rows: [], stockUnknown: true };
  /**
   * **صفر مش إجابة** (٢٧ ديسمبر ٢٠٢٦، الوالد): الصنف اللي مالوش صف في رصيد الفرع كان بيتعرض **صفر**
   * مهما كان رصيده — «٣٨ صنف مالهمش صف في `product_stock`، والصنف يبان فاضي وهو مش فاضي». الرصيد بقى:
   * صف الفرع لو موجود، وإلا رقم الصنف نفسه (`products.qty`)، وإلا صفر لو مفيش رقم خالص.
   */
  /**
   * **الرقم المعروض هو رقم المستندات، مش العمود المخزّن** (٢٨ ديسمبر ٢٠٢٦، مينا: «المخزون يقرا من نفس
   * المصدر»، وقياس البوابة: كارت الصنف ١٬٩٥٤ وشاشة المخزون ١٢٤ لنفس الصنف).
   *
   * `p.qty` جاي من `useProductsWithPending` — المخزّن + حركة المستندات اللي لسه ما اتطبقتش. أما
   * `figures` فجاي من `product_stock` (جدول المخازن المخزّن)، وده اللي بيفضل على قيمته القديمة لما
   * الحفظ ما يطبّقش الحركة. القاعدة: رقم المستندات هو المعروض. صف الفرع بيتاخد بس لما يطابق رقم
   * المستندات — يعني مفيش رقمين لنفس الصنف على شاشتين، والفرع ما بيتغيّرش وهو متطابق.
   */
  const qtyOf = (p: Product) => {
    const own = Number(p.qty);
    const docQty = Number.isFinite(own) ? own : null;
    const row = figures.get(p.id);
    const branchQty = row ? Number(row.qty) || 0 : null;
    if (branchQty === null) return docQty ?? 0;
    if (docQty === null) return branchQty;
    return Math.abs(branchQty - docQty) < 0.0005 ? branchQty : docQty;
  };
  return { rows: products.map((p) => ({ ...p, qty: qtyOf(p) })), stockUnknown: false };
}

export interface InventorySource {
  /** كل الأصناف على الجهاز، شاملة الجرد اللي لسه ما اترفعش. */
  products: Product[];
  /** اللي بيتعرض: نفس القايمة على أرصدة الفرع المختار. */
  rows: Product[];
  /** العدّادات. `null` يعني الرقم مش معروف على الجهاز ده — مش صفر. */
  counts: StockAlertCounts | null;
  productsMissing: boolean;
  stockUnknown: boolean;
}

export function useInventoryRows(view: BranchView): InventorySource {
  const savedProducts = useProductsWithPending();
  // جرد اتوافق عليه على الجهاز هو الرقم، لحد ما السيرفر ياخده.
  const counted = usePendingStockCounts();
  const products = useMemo(
    () => (counted.size === 0 ? savedProducts : savedProducts.map((p) => (counted.has(p.id) ? { ...p, qty: counted.get(p.id)! } : p))),
    [savedProducts, counted],
  );
  const figures = useBranchStock(view);
  const productsMissing = useNotLoaded("products");
  const figuresMissing = useNotLoaded("product_stock");
  const { rows, stockUnknown } = useMemo(
    () => inventoryRowsFor(products, figures, view, figuresMissing),
    [products, figures, view, figuresMissing],
  );
  const counts = useMemo(() => (stockUnknown ? null : stockAlertCounts(rows)), [rows, stockUnknown]);
  return { products, rows, counts, productsMissing, stockUnknown };
}

/**
 * **قيمة المخزون برقمين** (٢٦ ديسمبر ٢٠٢٦، بند ٤٠): نفس الكمية × التكلفة، ونفسها × سعر البيع،
 * والفرق بينهم. وبرضه قيمة الأصناف السالبة في سطر مستقل، لأن جمعها في الصافي بيدفن رقم غلط
 * جوّه رقم كبير؛ وعدد الأصناف اللي ليها رصيد ومفيش لها سعر شراء (قيمتها مش محسوبة، فالرقم ناقص).
 */
export function inventoryValue(rows: Product[], fromInvoices?: Map<string, number> | null): {
  cost: number;
  sale: number;
  diff: number;
  uncosted: number;
  /** مجموع كميات الأصناف اللي عليها رصيد ومفيهاش سعر شراء — اللي مش داخلين في الرقم. */
  uncostedQty: number;
  negativeCost: number;
} {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  let cost = 0;
  let sale = 0;
  let negativeCost = 0;
  let uncosted = 0;
  let uncostedQty = 0;
  for (const p of rows) {
    const qty = Number(p.qty) || 0;
    // **سعر الشراء من مصدر واحد** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد: «مسارين لنفس الرقم = عيب مستني يحصل»):
    // نفس الدالة اللي كارت الصنف بيقرا بيها (`shownPurchaseCost`) — الصنف اللي سعره صفر وفيه فاتورة
    // شراء بيتقيّم بسعر آخر فاتورة، مش بصفر. قبل كده الكارت كان بيقول سعر والقيمة تحسبه صفر.
    const unitCost = shownPurchaseCost(p, fromInvoices).value;
    const lineCost = round2(qty * unitCost);
    cost += lineCost;
    sale += round2(qty * (Number(p.sale_price) || 0));
    if (qty < 0) negativeCost += lineCost;
    if (qty > 0 && !(unitCost > 0)) {
      uncosted += 1;
      uncostedQty += qty;
    }
  }
  return { cost: round2(cost), sale: round2(sale), diff: round2(sale - cost), uncosted, uncostedQty: round2(uncostedQty), negativeCost: round2(negativeCost) };
}
