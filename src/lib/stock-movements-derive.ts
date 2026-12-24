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
    for (const it of rows) {
      const pid = it?.["product_id"];
      const qty = Number(it?.["qty"]) || 0;
      if (!pid || !qty) continue;
      out.push({
        id: `inv:${id}:${String(pid)}`,
        product_id: String(pid),
        qty: sign * qty * (Number(it?.["unit_factor"]) || 1),
        kind: "invoice",
        reference: (inv["number"] as string | null) ?? null,
        created_at: String(inv["created_at"] ?? new Date().toISOString()),
      });
    }
  }
  return out;
}
