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
  // السقف **متناقص لكل صنف**: فاتورة فيها نفس الصنف على سطرين (٥+٥) والمرتجع المتاح ٥ كانت بتاخد
  // ٥+٥ = ١٠ لأن كل سطر بياخد السقف كامل، والسيرفر يرفض برسالة عامة. الخصم هنا بالسطر مش بالصنف.
  const left = new Map<string, number>();
  return (source.invoice_items ?? [])
    .filter((i) => i.product_id)
    .map((i) => {
      const factor = Number(i.unit_factor) || 1;
      const pid = i.product_id as string;
      const maxBase = left.get(pid) ?? returnable.get(pid) ?? 0;
      const qty = round2(Math.max(Math.min(Number(i.qty), maxBase / factor), 0));
      left.set(pid, Math.max(maxBase - qty * factor, 0));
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

/**
 * **قرار تعمير شاشة المرتجع من الفاتورة الأصلية** (٢٤ ديسمبر ٢٠٢٦، vc271).
 *
 * الإفكت كان بيقفل الباب من أول محاولة: لو أول نسخة من الفاتورة وصلت **بلا بنود** (لسه بتتقري، أو
 * نسخة قديمة على الجهاز، أو استيراد)، كان بيسجّل إنه حاول وخلاص — والفاتورة الكاملة توصل بعدها
 * والشاشة تفضل فاضية للأبد.
 *
 * القاعدة: `wait` معناها «لسه مفيش بنود، جرّب تاني لما يوصل مصدر أوفى»، و`keep` معناها «الشاشة فيها
 * شغل بإيده — ما نلمسوش»، و`seed` معناها «عمّرها».
 */
export type SeedDecision = "seed" | "wait" | "keep";

const sameLines = (a: InvoiceItem[], b: InvoiceItem[]): boolean =>
  a.length === b.length &&
  a.every(
    (it, i) =>
      (it.product_id ?? null) === (b[i]?.product_id ?? null) &&
      Number(it.qty) === Number(b[i]?.qty) &&
      Number(it.price) === Number(b[i]?.price) &&
      (Number(it.discount) || 0) === (Number(b[i]?.discount) || 0),
  );

export function seedDecision(
  current: InvoiceItem[],
  seeded: InvoiceItem[] | null,
  lines: InvoiceItem[],
): SeedDecision {
  const untouched = current.length === 0 || (seeded !== null && sameLines(current, seeded));
  if (!untouched) return "keep";
  if (lines.length === 0) return "wait";
  if (current.length > 0 && sameLines(current, lines)) return "keep";
  return "seed";
}
