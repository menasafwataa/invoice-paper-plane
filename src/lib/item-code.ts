/**
 * Next free short numeric item code: one more than the highest numeric code in use (1-6 digits),
 * so items can be numbered 1, 2, 3... Long numbers (scanned EAN barcodes) don't count, so
 * sequential short codes never collide with real barcodes.
 */
export function nextItemCode(products: Array<{ code: string | null }> | null | undefined): string {
  let max = 0;
  /**
   * **قايمة الأصناف لسه ما وصلتش** (٢٥ ديسمبر ٢٠٢٦، جهاز نضيف: «صنف جديد» مش بيفتح).
   *
   * `openNew` بينادي `nextItemCode(products)` قبل ما يفتح الدايلوج. على جهاز نضيف `products`
   * ممكن تكون `undefined` (الكويري لسه ما رجّعش)، و`for...of` على `undefined` بترمي — فالدالة
   * بتقف قبل `setOpen(true)`، والدوسة ما بتعملش أي حاجة ومن غير أي رسالة.
   */
  for (const p of products ?? []) {
    const c = (p.code ?? "").trim();
    if (/^\d{1,6}$/.test(c)) {
      const n = parseInt(c, 10);
      if (n > max) max = n;
    }
  }
  return String(max + 1);
}
