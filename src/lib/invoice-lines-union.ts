/**
 * **بنود الفاتورة = اتحاد القايمة والمستندات، مش واحدة منهم** (٢٨ ديسمبر ٢٠٢٦، بوابة).
 *
 * القارئ كان بياخد بنود صفوف المستندات **بس لو قايمة `invoice_items` فاضية**. القايمة عند مينا فيها
 * ٥٤٬٢٨٧ سطر، فبنود المستندات اتخطّت خالص — والـ١٦ فاتورة المحلية (`L-CS-16719` … `L-CS-16737`)
 * بنودها في المستندات بس، فطلعت في الملف بصفر بنود.
 *
 * القاعدة: الاتحاد بالمعرّف، والقايمة الأولوية (هي اللي بيكتبها السيرفر والاسترجاع).
 */
import type { InvoiceItem } from "./types";

export function unionInvoiceLines(
  listLines: InvoiceItem[],
  docs: Array<{ id?: string | null; invoice_items?: InvoiceItem[] | null }>,
): InvoiceItem[] {
  const out: InvoiceItem[] = Array.isArray(listLines) ? [...listLines] : [];
  const haveId = new Set(out.map((line) => String((line as { id?: unknown })?.id ?? "")).filter(Boolean));
  /** الفواتير اللي ليها سطر واحد على الأقل في القايمة — بنودها مش محتاجة تكملة من المستند. */
  const covered = new Set(out.map((line) => String((line as { invoice_id?: unknown })?.invoice_id ?? "")).filter(Boolean));
  for (const doc of docs ?? []) {
    const id = doc && typeof doc.id === "string" ? doc.id : "";
    if (!id || covered.has(id)) continue;
    const lines = Array.isArray(doc?.invoice_items) ? doc!.invoice_items! : [];
    for (const line of lines) {
      if (!line || typeof line !== "object") continue;
      const lineId = String((line as { id?: unknown }).id ?? "");
      if (lineId && haveId.has(lineId)) continue;
      if (lineId) haveId.add(lineId);
      out.push(((line as { invoice_id?: string }).invoice_id ? line : { ...line, invoice_id: id }) as InvoiceItem);
    }
  }
  return out;
}
