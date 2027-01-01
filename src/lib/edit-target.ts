import type { Invoice } from "./types";

/**
 * **مصدر واحد للتعديل** (٢٠ ديسمبر ٢٠٢٦، مينا: «الفاتورة بتفتح عادي في شاشة العرض، والتعديل بيقول مش
 * موجودة على الجهاز»).
 *
 * شاشة العرض بتلاقي الفاتورة من `invoiceQuery(id)`. مسار التعديل كان بيدوّر عليها من نفس النداء
 * بس، وأي فرق صغير (نداء فشل مرة، نسخة على الجهاز، صف لسه في الطابور) بيخلّيه يقول «مش موجودة»
 * والفاتورة موجودة فعلًا.
 *
 * القاعدة: بنجمع كل المصادر اللي البرنامج عنده، وأول واحد فيه الفاتورة هو اللي بيفتح. الترتيب من
 * الأدق للأعم: نداء الفاتورة ← الطابور المحلي ← قايمة الفواتير في الكاش ← نسخة الجهاز.
 */
export interface EditTargetSources {
  id: string;
  /** نتيجة `invoiceQuery(id)`. */
  cached?: Invoice | null | undefined;
  /** الفواتير اللي لسه على الجهاز (الطابور). */
  queued?: Invoice[] | null | undefined;
  /** قايمة الفواتير في الكاش. */
  list?: Invoice[] | null | undefined;
  /** نسخة القايمة على الجهاز. */
  saved?: Invoice[] | null | undefined;
  /** نسخة الفاتورة نفسها (`invoice:<id>`). */
  entry?: Invoice | null | undefined;
}

const sameId = (a: Invoice | undefined | null, id: string) => !!a && String(a.id) === id;

export function resolveEditTarget(src: EditTargetSources): Invoice | null {
  const { id } = src;
  if (!id) return null;
  const candidates: Invoice[] = [];
  if (sameId(src.cached, id)) candidates.push(src.cached!);
  const queued = (src.queued ?? []).find((i) => sameId(i, id));
  if (queued) candidates.push(queued);
  if (sameId(src.entry, id)) candidates.push(src.entry!);
  const fromList = (src.list ?? []).find((i) => sameId(i, id));
  if (fromList) candidates.push(fromList);
  const fromSaved = (src.saved ?? []).find((i) => sameId(i, id));
  if (fromSaved) candidates.push(fromSaved);
  if (candidates.length === 0) return null;
  /**
   * **النسخة اللي معاها بنود أولى** (٢٧ ديسمبر ٢٠٢٦، سكرين مينا: «تعديل فاتورة 66720» — القطع ٠
   * والإجمالي ٠ وبانرين إن البنود مش محمّلة، والفاتورة نفسها ليها بنود على الجهاز).
   *
   * صف المستند (`invoice:<id>`) بيتكتب أحيانًا بلا بنود (حفظ بعد رد سيرفر بلا بنود، أو مستند قديم)،
   * وكان بيكسب قبل القايمة اللي فيها البنود — فالشاشة تفتح على صفر وتقول البنود مش محمّلة. الترتيب
   * زي ما هو؛ اللي بيتغيّر إن نسخة فيها بنود بتاخد الأولوية على نسخة فاضية.
   */
  const withLines = candidates.find((i) => (i.invoice_items?.length ?? 0) > 0);
  return withLines ?? candidates[0]!;
}

/** البنود من ميرور البنود، للفاتورة اللي اتلاقت من غير بنودها. */
export function withLinesFromMirror(invoice: Invoice, lines: Array<Record<string, unknown>> | null | undefined): Invoice {
  if (!invoice || (invoice.invoice_items?.length ?? 0) > 0 || !lines?.length) return invoice;
  const mine = lines.filter((l) => String(l["invoice_id"] ?? "") === String(invoice.id));
  if (!mine.length) return invoice;
  return { ...invoice, invoice_items: mine as unknown as NonNullable<Invoice["invoice_items"]> } as Invoice;
}
