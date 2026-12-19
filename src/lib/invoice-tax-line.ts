import { isTaxLine } from "./tax";

export type ExtraLine = { name: string; amount: number };

/**
 * **سطر الضريبة الواحد على مستند جديد أو معدّل** (١٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة كان فيها **اتنين `useEffect`** بيلمسوا نفس السطر: واحد بيحسب نصيب المرتجع من ضريبة الأصل
 * (`returnTax`)، والتاني بيشيل أي سطر ضريبة لما `fixedTax` فاضي. الاتنين بيشتغلوا بعد أول رسم
 * بالترتيب — فالتاني كان **بيمسح اللي الأول أضافه**، والمرتجع على فاتورة فيها ضريبة كان بيرجّع
 * الفرعي بس (٣٠٠ من ٣٣٧٫٨١) و**الضريبة تضيع من حق العميل**.
 *
 * الدالة دي هي المكان الوحيد اللي بيقرر: مرتجع ⇒ نصيبه، مستند معدّل ⇒ سطره المثبّت، غير كده ⇒
 * مفيش سطر ضريبة.
 */
export function reconcileTaxLine(
  current: ReadonlyArray<ExtraLine>,
  opts: {
    /** المرتجع: سطر الضريبة = نصيبه من ضريبة الأصل (من `returnTaxShare`). */
    returnTax?: ExtraLine | null;
    /** تعديل مستند قديم: سطر ضريبة الأصل بيفضل بمبلغه زي ما هو. */
    fixedTax?: ExtraLine | null;
    /** المرتجع بيتحكم في سطره، حتى لو النصيب صفر (يعني مفيش سطر). */
    isReturn: boolean;
  },
): ExtraLine[] {
  const rest = current.filter((e) => !isTaxLine(e.name));
  const line = opts.isReturn ? opts.returnTax : opts.fixedTax;
  if (!line || !(Number(line.amount) > 0)) return rest;
  const existing = current.find((e) => isTaxLine(e.name));
  if (existing && existing.name === line.name && Math.abs(existing.amount - line.amount) < 0.005) {
    return current as ExtraLine[];
  }
  return [...rest, { name: line.name, amount: line.amount }];
}
