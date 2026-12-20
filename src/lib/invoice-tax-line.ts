import { isTaxLine } from "./tax";
import { invoiceExtras, type ExtraCharge } from "./types";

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
/**
 * **سطر الضريبة اللي بيتحفظ في مستند جديد** (٢٠ ديسمبر ٢٠٢٦).
 *
 * التعديل بيفضل بسطر ضريبته، والنسخ بقى زيه: نسخ فاتورة ٣٠٠ + ضريبة ٣٧٫٨١ كان بيطلع ٣٠٠، لأن
 * `fixedTax` كان بيتقرا من `editing` بس، والـeffect بيشيل سطر الضريبة لما يكون فاضي — فالنسخة
 * تنقص ٣٧٫٨١ والمستخدم ما ياخدش باله.
 */
export function fixedTaxFor(docs: {
  editing?: { extra_charges?: ExtraCharge[] | null } | null;
  copying?: { extra_charges?: ExtraCharge[] | null } | null;
}): ExtraLine | null {
  const src = docs.editing ?? docs.copying ?? null;
  if (!src) return null;
  const line = invoiceExtras(src).find((e) => isTaxLine(e.name));
  return line ? { name: line.name, amount: Number(line.amount) || 0 } : null;
}
