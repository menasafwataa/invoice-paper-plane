/**
 * **حركات المخزون المشتقة من المستندات** (٢٣ ديسمبر ٢٠٢٦، واتحادها ٢٤ ديسمبر).
 *
 * مفيش جدول حركات مكتوب على الجهاز: الحركة بتتشتق من بنود الفواتير. التصدير بيكتبها صراحة في الملف،
 * والاستعادة بتحتاجها لو الملف قديم ومفيهوش الجدول — من غيرها شاشة الحركة تقول «مفيش حركات» والمخزون
 * يفضل بالرقم المخزّن بس.
 */
export interface DerivedMovement {
  id: string;
  product_id: string;
  qty: number;
  kind: "invoice";
  reference: string | null;
  created_at: string;
}

type InvoiceLike = Record<string, unknown> & { id?: string | null };
type ItemLike = Record<string, unknown> & { invoice_id?: string | null; product_id?: string | null };

const signOf = (type: string) => (type === "purchase" || type === "sale_return" ? 1 : -1);

export function deriveInvoiceMovements(invoices: InvoiceLike[], items?: ItemLike[]): DerivedMovement[] {
  const byInvoice = new Map<string, ItemLike[]>();
  if (items) {
    for (const it of items) {
      const invId = String(it?.invoice_id ?? "");
      if (!invId) continue;
      const list = byInvoice.get(invId);
      if (list) list.push(it);
      else byInvoice.set(invId, [it]);
    }
  }
  const out: DerivedMovement[] = [];
  for (const inv of invoices) {
    const id = String(inv?.id ?? "");
    if (!id) continue;
    const sign = signOf(String(inv["invoice_type"] ?? ""));
    const rows = items
      ? (byInvoice.get(id) ?? [])
      : Array.isArray(inv["invoice_items"])
        ? (inv["invoice_items"] as ItemLike[])
        : [];
    /**
     * **الصنف اللي في سطرين في نفس الفاتورة = حركة واحدة** (٢٩ ديسمبر ٢٠٢٦).
     *
     * المعرّف `inv:<الفاتورة>:<الصنف>`، فلو الصنف اتكتب مرتين (٢ كرتونة + ٣ علب) الاتنين بياخدوا
     * **نفس المعرّف** — والكتابة بتقع على صف واحد، فحركة السطر التاني بتضيع في الاستعادة والرصيد
     * بعدها غلط. `movementsForInvoice` في `stock-ledger.ts` بتجمّعهم من زمان؛ دي كانت لسه بتطلع
     * سطر لكل بند. التجمع هنا **قبل** الإشارة، فالاتنين بنفس الأثر بالوحدة الأساسية.
     */
    const byProduct = new Map<string, number>();
    for (const it of rows) {
      const pid = String(it?.["product_id"] ?? "");
      const qty = Number(it?.["qty"]) || 0;
      if (!pid || !qty) continue;
      const base = qty * (Number(it?.["unit_factor"]) || 1);
      byProduct.set(pid, (byProduct.get(pid) ?? 0) + base);
    }
    for (const [pid, base] of byProduct) {
      if (!base) continue;
      out.push({
        id: `inv:${id}:${pid}`,
        product_id: pid,
        qty: sign * base,
        kind: "invoice",
        reference: (inv["number"] as string | null) ?? null,
        created_at: String(inv["created_at"] ?? new Date().toISOString()),
      });
    }
  }
  return out;
}
