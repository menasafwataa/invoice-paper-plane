import type { Invoice, InvoiceItem } from "./types";

/**
 * **بذرة شاشة التعديل** (٢٠ ديسمبر ٢٠٢٦، مينا: «كل الفواتير اول ما اعمل تعديل تظهر لي نفس الصورة»).
 *
 * الشاشة كانت بتبني الفورم من `editing` في الـ`useState` الأول بس. لو الفاتورة وصلت بعد أول رسم
 * (وده اللي بيحصل في الوضع المحلي: القراءة من الجهاز بترجع بعد الرندر الأول)، الفورم بيفضل فاضي —
 * عميل فاضي وبنود فاضية وإجمالي صفر — على فاتورة حقيقية.
 *
 * الحل: نفس البذرة بتتحسب تاني لما الفاتورة توصل، وبس لو المستخدم ما كتبش حاجة بنفسه.
 */
export function seedItemsFromInvoice(
  invoice: Invoice | null | undefined,
  freezeCost: (productId: string | null | undefined, factor?: number | null) => number | null,
): InvoiceItem[] {
  if (!invoice) return [];
  return (invoice.invoice_items ?? []).map((i) => ({
    product_id: i.product_id,
    product_name: i.product_name,
    unit: i.unit,
    qty: Number(i.qty),
    price: Number(i.price),
    discount: Number(i.discount) || 0,
    unit_factor: Number(i.unit_factor) || 1,
    unit_cost: Number(i.unit_cost) > 0 ? Number(i.unit_cost) : freezeCost(i.product_id, i.unit_factor),
    total: Number(i.total) || 0,
  }));
}

export interface EditHeaderSeed {
  partyName: string;
  partyId: string | null;
  notes: string;
  paid: number;
  warehouseId: string;
}

/** رأس الفاتورة اللي بيتحط في الفورم لما التعديل يفتح. */
export function seedHeaderFromInvoice(invoice: Invoice | null | undefined): EditHeaderSeed {
  if (!invoice) return { partyName: "", partyId: null, notes: "", paid: 0, warehouseId: "" };
  return {
    partyName: invoice.party_name ?? "",
    partyId: invoice.party_id ?? null,
    notes: invoice.notes ?? "",
    paid: invoice.invoice_type === "cash_sale" ? 0 : Number(invoice.paid_amount) || 0,
    warehouseId: (invoice as { warehouse_id?: string }).warehouse_id ?? "",
  };
}
