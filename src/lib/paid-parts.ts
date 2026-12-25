import type { PaidPart } from "@/lib/types";

/** A row being typed on the invoice screen: the amount, the method, and a reference when it has one. */
export interface DraftPart {
  amount: number;
  method: string;
  reference?: string;
}

/** What the parts add up to, before anything is capped or saved. */
export const partsTotal = (parts: Array<{ amount: number }> | null | undefined): number =>
  Math.round((parts ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0) * 100) / 100;

/**
 * How far the parts are from the paid amount they describe: zero when they agree, positive when the
 * parts add up to more money than the invoice says was paid, negative when less. The screen says it
 * out loud, because a part that changes nothing on screen is the kind of quiet wrongness he cannot
 * see for himself.
 */
export const paidPartsGap = (
  parts: Array<{ amount: number }> | null | undefined,
  paid: number,
): number => Math.round((partsTotal(parts) - (Number(paid) || 0)) * 100) / 100;

/**
 * The breakdown to store on an invoice.
 *
 * Empty rows are dropped and a paid amount of zero has no parts at all. When nothing was split, the
 * single method the screen already knows becomes the one part, so every invoice from now on carries
 * its method instead of writing «طريقة التحصيل: …» into the notes.
 */
export function normalizePaidParts(
  parts: DraftPart[] | null | undefined,
  paidNow: number,
  single?: { method: string; amount: number } | null,
): PaidPart[] | null {
  if (!(Number(paidNow) > 0)) return null;
  const rows = (parts ?? [])
    .filter((p) => Number(p.amount) > 0)
    .map((p) => ({ method: p.method, amount: Number(p.amount), reference: p.reference?.trim() || null }));
  if (rows.length) return rows;
  return single && Number(single.amount) > 0 ? [{ method: single.method, amount: Number(single.amount), reference: null }] : null;
}

/**
 * What an old invoice shows when it has no breakdown: it was paid with the invoice and the method
 * was never recorded. Reading this never invents a method.
 */
export const paidWithoutMethodLabel = "مدفوع مع الفاتورة";

/**
 * What to call the method of one paid part on the screen.
 *
 * «آجل» is not a way money arrived: it is the invoice being on credit. A paid amount recorded while
 * the screen sat on «آجل» used to print as «آجل: 1,600» right under «المدفوع 1,600» — the paper
 * contradicting itself. The amount is real, the method was never chosen, so it reads as the same
 * line an old invoice with no breakdown reads.
 */
export function paidPartLabel(method: string | null | undefined): string {
  const m = (method ?? "").trim();
  if (!m || m === "آجل" || m === "credit") return paidWithoutMethodLabel;
  return m;
}

/**
 * The split to store after an edit moved the paid amount, or `undefined` when the stored one still
 * adds up to it and must be left alone. One method keeps its name with the new amount. Several
 * methods cannot be re-divided without inventing it, and an unknown method is never relabelled, so
 * those (and an invoice with nothing paid) go back to «مدفوع مع الفاتورة».
 */
export function partsAfterPaidChange(existing: PaidPart[] | null | undefined, newPaid: number): PaidPart[] | null | undefined {
  const parts = existing ?? [];
  const sum = parts.reduce((n, p) => n + (Number(p.amount) || 0), 0);
  if (Math.abs(sum - (Number(newPaid) || 0)) < 0.01) return undefined;
  if (!(Number(newPaid) > 0)) return null;
  if (parts.length === 1) return [{ ...parts[0]!, amount: Number(newPaid) }];
  return null;
}

/**
 * The paid amount the invoice records from what is on the screen.
 *
 * A نقدي invoice is paid in full by definition. Anything else takes the figure as it stands — the sum
 * of the split when there is one, otherwise what he typed — and is never held down to the invoice
 * total: money collected above the invoice comes off the party's previous balance (Mena, 10 December
 * 2026), and holding it down here left the split disagreeing with the paid amount on the same invoice.
 */
/**
 * **«فاضي» مش «صفر»** (٢٥ ديسمبر ٢٠٢٦، عيب «مدفوع ٠» على vc304).
 *
 * الشاشة كانت بتقرر بـ`!(Number(v) > 0)`: أي صفر بيتقري «فاضي»، فيتحوّل للإجمالي ويتحفظ
 * «مدفوع ١٠٠٠» على فاتورة كتب فيها صاحبها صفر. `Number("")` و`Number("0")` الاتنين صفر —
 * والفرق بينهم هو الفرق بين «مادفعش» و«مكتبتش حاجة».
 *
 * الفراغ هو `""` بس. أي رقم كتبه المستخدم — ولو صفر — قيمة حقيقية.
 */
export function paidBoxBlank(v: string | number | null | undefined): boolean {
  return v === "" || v === null || v === undefined;
}

export function paidFromInput(input: {
  cashMode: boolean;
  total: number;
  partsTotal: number;
  typed: number;
  /**
   * هل المستخدم كتب في الخانة أصلًا؟ (٢٣ ديسمبر ٢٠٢٦، ٢٨٩)
   *
   * «فاضي» مش صفر: الخانة اللي ما اتلمستش معناها «دفع كامل» في النقدي، والخانة اللي اتكتب فيها
   * صفر معناها صفر. من غير التفرقة دي، فاتورة نقدية بخانة فاضية اتحفظت «مدفوع ٠» والعميل بقى
   * عليه دين وهو دافع كاش.
   */
  touched?: boolean;
}): number {
  const total = Math.round((Number(input.total) || 0) * 100) / 100;
  const raw = input.partsTotal ? input.partsTotal : input.typed;
  const typed = Math.round(Math.max(Number(raw) || 0, 0) * 100) / 100;
  /**
   * **«نقدي» مش معناها «مدفوع بالكامل» لما هو كتب مبلغ** (٢٣ ديسمبر ٢٠٢٦، ٢٨٦).
   *
   * الحقل كان بيتجاهل في وضع النقدي ويرجّع إجمالي الفاتورة: فاتورة ٢٤ ج.م والعميل دفع ١٠ كانت
   * بتتحفظ «مدفوع ٢٤» — الخزنة والرصيد والورقة كلهم غلط، والعميل بياخد ورقة بتقول دفع كل حاجة.
   * اللي بيكتبه هو الحقيقة: لو كتب أقل من الإجمالي (أو صفر) ده اللي بيتحفظ، والباقي هو اللي عليه.
   * ولو ما كتبش حاجة (الحقل على الإجمالي زي ما بيفتح) فالنقدي مدفوع بالكامل زي الأول.
   */
  if (input.cashMode) {
    if (input.touched === false) return total;
    /**
     * **المبلغ اللي كتبه هو الحقيقة، حتى لو أكبر من الإجمالي** (٢٥ ديسمبر ٢٠٢٦). كان
     * `typed < total ? typed : total` بيقص الزيادة في صمت: فاتورة ١٠ والعميل دفع ٥٠٠ كانت بتتحفظ
     * مدفوع ١٠، والـ٤٩٠ بتختفي من الحساب كله. قرار مينا (١٠ ديسمبر ٢٠٢٦، ٢:٢١ م): المدفوع فلوس
     * اتحصّلت، والزيادة بتتخصم من رصيد الطرف القديم — و`invoiceBalance` بيحسبها كـ`overpaid`.
     */
    return typed;
  }
  return typed;
}
