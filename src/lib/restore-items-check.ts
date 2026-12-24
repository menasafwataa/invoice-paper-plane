import { t } from "./i18n";

/**
 * **قبل الاستعادة: البنود كاملة ولا ناقصة؟** (٢٤ ديسمبر ٢٠٢٦، طلب مينا).
 *
 * المخزون على الشاشات بيتحسب من بنود الفواتير (`documentStockMap`)، والأرصدة من رؤوس الفواتير
 * والسندات. فنسخة فيها كل الرؤوس ونص البنود بترجّع الأرصدة صح والمخزون غلط — وده اللي حصل في ملف
 * ١١ ديسمبر: ١٠٬٦٦٧ فاتورة و٩٬٦٨٦ منهم من غير بنود.
 *
 * الفحص ده بيقرا الملف نفسه قبل أي كتابة: عدد البنود المتوقع (من `_meta.items_expected`) مقابل اللي
 * في الملف، وكام فاتورة من غير بنود. التحذير بيقول الرقمين — مش «النسخة ناقصة» وبس.
 */
export interface ItemsCoverage {
  /** اللي الملف بيقوله عن عدد البنود المتوقع، أو `null` لو الملف قديم ومش بيقول. */
  expected: number | null;
  /** صفوف `invoice_items` اللي في الملف فعلاً. */
  inFile: number;
  /** المتوقع ناقص اللي في الملف. صفر لو الملف مش بيقول المتوقع. */
  missing: number;
  /** عدد الفواتير في الملف. */
  invoices: number;
  /** فواتير في الملف من غير أي بند. */
  invoicesWithoutItems: number;
  /** البنود كاملة: المتوقع = اللي في الملف، ومفيش فاتورة من غير بنود. */
  ok: boolean;
}

export function itemsCoverage(parsed: unknown): ItemsCoverage {
  const file = (parsed ?? {}) as Record<string, unknown>;
  const meta = (file["_meta"] ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const expected = num(meta["items_expected"]);
  const items = Array.isArray(file["invoice_items"]) ? (file["invoice_items"] as Array<{ invoice_id?: string | null }>) : [];
  const invoices = Array.isArray(file["invoices"]) ? (file["invoices"] as Array<{ id?: string | null }>) : [];
  const linesOf = new Set(items.map((l) => l?.invoice_id).filter((id): id is string => typeof id === "string" && !!id));
  const invoicesWithoutItems = invoices.filter((i) => i?.id && !linesOf.has(i.id)).length;
  const inFile = items.length;
  const missing = expected === null ? 0 : Math.max(expected - inFile, 0);
  const ok = expected !== null ? missing === 0 && invoicesWithoutItems === 0 : invoicesWithoutItems === 0;
  return { expected, inFile, missing, invoices: invoices.length, invoicesWithoutItems, ok };
}

/**
 * السطر اللي بيتقال قبل الاستعادة. فيه الرقمين دايماً: كام بند ناقص، وكام فاتورة من غير بنود.
 */
export function itemsCoverageLine(c: ItemsCoverage): string {
  if (c.ok) {
    return t("البنود كاملة: {n} بند، وكل فاتورة معاها بنودها.", { n: String(c.inFile) });
  }
  if (c.expected === null) {
    return t("الملف مش بيقول عدد البنود المتوقع، وفيه {empty} فاتورة من {total} من غير أي بنود ({n} بند في الملف).", {
      empty: String(c.invoicesWithoutItems),
      total: String(c.invoices),
      n: String(c.inFile),
    });
  }
  return t("الملف ناقص {missing} بند: المتوقع {expected} وفيه {n}. و{empty} فاتورة من {total} من غير أي بنود.", {
    missing: String(c.missing),
    expected: String(c.expected),
    n: String(c.inFile),
    empty: String(c.invoicesWithoutItems),
    total: String(c.invoices),
  });
}
