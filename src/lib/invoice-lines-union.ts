/**
 * **بنود الفاتورة = اتحاد القايمة والمستندات، مش واحدة منهم** (٢٨ ديسمبر ٢٠٢٦، بوابة).
 *
 * القارئ كان بياخد بنود صفوف المستندات **بس لو قايمة `invoice_items` فاضية**. القايمة عند مينا فيها
 * ١٩٬٧٤٣ سطر، فبنود المستندات اتخطّت خالص — والـ١٦ فاتورة المحلية (`L-CS-66719` … `L-CS-66737`)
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

/**
 * **فهرس بنود المستندات، مبني مرة وبعدين بيتقرا** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «قراءة واحدة مخزّنة،
 * مش قراءة ١٠ آلاف مستند على كل بحث»).
 *
 * بحث الأصناف كان بيقرا بنود المستندات بس لما قايمة `invoice_items` فاضية — فبنود الفواتير المحلية
 * ما كانتش بتظهر فيه. تشغيل القراءة على كل بحث معناه ١٠٬٨٣٢ مستند في كل مرة، فالحل: الفهرس ده
 * بيتبني **مرة واحدة** من كاش المستندات (`readInvoiceDocuments` مخزّن أصلًا)، وبيتبني تاني بس لما
 * الكتابة تبطّل الكاش (`forgetInvoiceDocuments` بينادي `bumpDocLinesGeneration`).
 */
let docLinesGeneration = 0;
let docLinesCache: { uid: string; generation: number; byInvoice: Map<string, InvoiceItem[]> } | null = null;

/** بيتنادى من `forgetInvoiceDocuments` — أي حفظ/تعديل/مسح يخلي الفهرس يتبني تاني. */
export function bumpDocLinesGeneration(): void {
  docLinesGeneration += 1;
}

export function docLinesByInvoice(
  uid: string,
  docs: Array<{ id?: string | null; invoice_items?: InvoiceItem[] | null }>,
): Map<string, InvoiceItem[]> {
  if (docLinesCache && docLinesCache.uid === uid && docLinesCache.generation === docLinesGeneration) {
    return docLinesCache.byInvoice;
  }
  const byInvoice = new Map<string, InvoiceItem[]>();
  for (const doc of docs ?? []) {
    const id = doc && typeof doc.id === "string" ? doc.id : "";
    if (!id) continue;
    const lines = Array.isArray(doc?.invoice_items) ? doc!.invoice_items! : [];
    if (lines.length === 0) continue;
    byInvoice.set(
      id,
      lines.filter((line) => !!line && typeof line === "object").map((line) => ((line as { invoice_id?: string }).invoice_id ? line : ({ ...line, invoice_id: id } as InvoiceItem))),
    );
  }
  docLinesCache = { uid, generation: docLinesGeneration, byInvoice };
  return byInvoice;
}
