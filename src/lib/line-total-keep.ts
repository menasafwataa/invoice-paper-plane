import { round2 } from "./format";

/**
 * **فتح فاتورة قديمة وحفظها ما يغيّرش رقم** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
 *
 * الحفظ بيعيد حساب **كل** سطر من الكمية × السعر، والإجمالي من مجموع السطور. النتيجة على نسخة مينا
 * الحقيقية:
 *  · **٨٩٥ سطر** سعره متخزّن بأكتر من خانتين (٦ × ٧٥٫٨٣٣٣٣ = ٤٥٥٫٠٠ محفوظ، وإعادة الحساب ٤٥٤٫٩٨)
 *    ⇒ **٥٨٠ فاتورة** إجماليها بيتغيّر بمجرد ما تتحفظ، ومجموع الفرق ٢٩٫٤٥.
 *  · و**٦٤٦٧ فاتورة** مستوردة إجماليها أكبر من مجموع سطورها (بنودها مش كاملة على الجهاز) — أي حفظ
 *    ليها كان بيرمي الإجمالي لمجموع السطور الناقصة.
 *
 * القاعدة: **السطر اللي كميته وسعره وخصمه ما اتغيّروش يحتفظ بإجماليه المخزّن**، ولو كل السطور زي ما
 * هي يبقى الإجمالي الفرعي المخزّن هو اللي بيتحفظ. الشاشة أصلًا بتحسب `total` لحظة أي تغيير في
 * الكمية/السعر/الخصم، فالرقم المخزّن مش رقم قديم — هو رقم المستند.
 */

export interface LineLike {
  id?: string | null;
  qty?: unknown;
  price?: unknown;
  discount?: unknown;
  total?: unknown;
}

const near = (a: unknown, b: unknown): boolean => {
  const x = Number(a) || 0;
  const y = Number(b) || 0;
  return Math.abs(x - y) < 1e-9;
};

/** السطر اتغيّر؟ الكمية أو السعر أو الخصم اختلفوا عن الأصل. */
export function lineChanged(line: LineLike, before: LineLike | null | undefined): boolean {
  if (!before) return true;
  return !near(line.qty, before.qty) || !near(line.price, before.price) || !near(line.discount, before.discount);
}

/**
 * سطور الحفظ: إجمالي السطر المخزّن يفضل لما السطر ما اتغيّرش، وغير كده يتعاد حسابه.
 *
 * `recompute` هي `lineTotal` في البرنامج (المعادلة الوحيدة)، بتتمرّر عشان الملف ده يفضل بلا اعتماد.
 */
export function linesForSave<T extends LineLike>(
  saved: T[],
  original: ReadonlyArray<LineLike> | null | undefined,
  recompute: (line: T) => number,
): T[] {
  const byId = new Map<string, LineLike>();
  for (const row of original ?? []) if (row?.id) byId.set(String(row.id), row);
  return saved.map((line, i) => {
    const before = (line.id ? byId.get(String(line.id)) : undefined) ?? original?.[i] ?? null;
    const keep = !!before && !lineChanged(line, before) && Number.isFinite(Number(before.total));
    return { ...line, total: keep ? round2(Number(before!.total)) : round2(recompute(line)) };
  });
}

/** كل السطور زي ما هي، وبنفس العدد؟ ساعتها الإجمالي الفرعي المخزّن هو الصح. */
export function linesUnchanged(
  saved: ReadonlyArray<LineLike>,
  original: ReadonlyArray<LineLike> | null | undefined,
): boolean {
  if (!original?.length || original.length !== saved.length) return false;
  return saved.every((line, i) => !lineChanged(line, original[i]));
}

/**
 * الإجمالي الفرعي اللي بيتحفظ: المخزّن لو السطور ما اتغيّرتش، وإلا مجموع السطور المحفوظة.
 *
 * `storedSubtotal` مش رقم قديم: هو رقم المستند اللي اتحفظ واتطبع. الفاتورة المستوردة اللي بنودها
 * ناقصة على الجهاز (٦٤٦٧ فاتورة) إجماليها كان بيرمي لمجموع البنود الناقصة بمجرد حفظ بلا تعديل.
 */
export function subtotalForSave(
  savedLines: ReadonlyArray<LineLike>,
  original: ReadonlyArray<LineLike> | null | undefined,
  storedSubtotal: number | string | null | undefined,
): number {
  const stored = Number(storedSubtotal);
  if (linesUnchanged(savedLines, original) && Number.isFinite(stored)) return round2(stored);
  return round2(savedLines.reduce((sum, line) => sum + (Number(line.total) || 0), 0));
}
