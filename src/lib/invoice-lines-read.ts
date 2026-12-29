import { readOfflineEntry } from "./offline-cache";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **بنود الفاتورة كما بتشوفها الشاشة** (٢٩ ديسمبر ٢٠٢٦، قرار الوالد: (ب)).
 *
 * المشكلة اللي بتحلها: ترميم ٤٢١ بيكتب لكل فاتورة من الـ٣٧٦ مستند **برأس وبلا بنود**، والتعمير
 * بيكتب بنود الـ٢٥٩ في قايمة `invoice_items` بس. الشاشة كانت بتقرا المستند الفاضي وتقول «الفاتورة
 * دي مالهاش بنود» — والبنود على الجهاز. المستند يفضل رأس بس (مفيش كتابة زيادة على جهاز حد)،
 * والقارئ بيسقط على القايمة.
 *
 * الترتيب: بنود السيرفر/القايمة اللي جاية مع الصف، وبعدها بنود المستند، وبعدها القايمة المسطّحة
 * مفلترة بمعرّف الفاتورة. أول مصدر فيه صفوف هو اللي بيتعرض — مفيش دمج، عشان ما يبقاش عندنا سطرين
 * لنفس البند.
 */
export async function invoiceLinesOnDevice(
  uid: string,
  invoiceId: string,
  serverLines?: InvoiceItem[] | null,
): Promise<InvoiceItem[]> {
  if (Array.isArray(serverLines) && serverLines.length > 0) return serverLines;
  if (!uid || !invoiceId) return [];
  const doc = await readOfflineEntry<Invoice>(`invoice:${invoiceId}`, uid).catch(() => null);
  const fromDoc = Array.isArray(doc?.invoice_items) ? (doc!.invoice_items as InvoiceItem[]) : [];
  if (fromDoc.length > 0) return fromDoc;
  const flat = await readOfflineEntry<InvoiceItem[]>("invoice_items", uid).catch(() => undefined);
  return (Array.isArray(flat) ? flat : []).filter((r) => String(r?.invoice_id ?? "") === invoiceId);
}
