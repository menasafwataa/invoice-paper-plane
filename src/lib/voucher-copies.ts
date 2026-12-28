import type { Payment } from "./types";

/**
 * **نسخ السند الواحد: الأحدث `updated_at` هو اللي يكسب** (٢٨ ديسمبر ٢٠٢٦).
 *
 * نفس السند بيوصل الشاشة من أكتر من مكان: صفوف الطرف (`party_payments:<id>`)، والقايمة العامة
 * (`payments`)، ونسخة الجهاز، والطابور. والنسخ مش دايمًا متطابقة: تعديل اتحفظ في واحدة ولسه في
 * التانية، أو نسخة قديمة فضلت في الكاش بعد استرجاع.
 *
 * الحكاية اللي عملت الحالة: الكشف كان بيدي **القايمة العامة** الأولوية، والورق بيدي **صفوف الطرف**
 * الأولوية. نفس السند بقى له رقمين — الكشف ١٢٣٬٣٧٨٫٠٠ والورق ١٢٤٬٤٦٢٫٣٦ — والفرق بالحرف فرق
 * تعديل السند (١٬٠٨٤٫٣٦).
 *
 * القاعدة هنا واحدة، والكشف والورق بينادوها:
 * 1. **الهوية = `id`.** صفين بمعرّفين مختلفين مستندان مختلفان، وما بيتقارنوش أبدًا.
 * 2. عند نفس الـ`id`: اللي `updated_at` بتاعه **أحدث** يكسب.
 * 3. لو `updated_at` متساوي، أو واحد فيهم ناقص، **صفوف الطرف تكسب** (احتياطي واضح، مش تخمين).
 */
export type VoucherCopy = Pick<Payment, "id"> & { updated_at?: string | null };

const stamp = (row: VoucherCopy): number => {
  const at = Date.parse(String(row?.updated_at ?? ""));
  return Number.isFinite(at) ? at : Number.NaN;
};

/** نسخة واحدة لكل معرّف: الأحدث تعديلًا، والتعادل لصفوف الطرف. */
export function mergeVoucherCopies<T extends VoucherCopy>(
  partyRows: ReadonlyArray<T> | null | undefined,
  otherRows: ReadonlyArray<T> | null | undefined,
): T[] {
  const byId = new Map<string, T>();
  const party = new Set<string>();

  for (const row of partyRows ?? []) {
    if (!row?.id) continue;
    byId.set(row.id, row);
    party.add(row.id);
  }
  for (const row of otherRows ?? []) {
    if (!row?.id) continue;
    const kept = byId.get(row.id);
    if (!kept) {
      byId.set(row.id, row);
      continue;
    }
    const a = stamp(row);
    const b = stamp(kept);
    // تعادل أو تاريخ ناقص ⇒ صف الطرف. غير كده الأحدث.
    if (Number.isNaN(a) || Number.isNaN(b) || a <= b) continue;
    byId.set(row.id, row);
  }
  return [...byId.values()];
}
