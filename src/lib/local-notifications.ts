import type { AppNotification, Invoice, Product } from "./types";
import { isLowStock } from "./types";

/**
 * **التنبيهات بتتحسب على الجهاز** (٢٥ ديسمبر ٢٠٢٦، مينا): الشاشة كانت بتقرا جدول `notifications`
 * اللي بيتكتب من السيرفر — والوضع المحلي مالهاش سيرفر، فالقايمة فاضية دايمًا والشاشة تقول «مفيش
 * تنبيهات» والمالك شايف صنف تحت الحد وفاتورة كبيرة. التلات حالات كلهم حساب على بيانات موجودة
 * على الجهاز، فبيتحسبوا هنا من نفس المصادر اللي الشاشات بتقرا منها.
 *
 * **مفيش اختراع أرقام:** حد الفاتورة الكبيرة من `notify_invoice_over` في الإعدادات، والافتراضي
 * `5000` — **نفس الافتراضي اللي السيرفر بيستخدمه** (`data.ts:4023`). وحد الصنف من `min_qty` نفسه.
 */
export function localNotifications(input: {
  products: readonly Product[];
  invoices: readonly Invoice[];
  over?: number | null;
}): AppNotification[] {
  const rows: AppNotification[] = [];
  const now = new Date().toISOString();
  let id = -1;
  const push = (kind: string, message: string, entityId: string | null, at: string) => {
    rows.push({ id: id--, kind, message, actor: null, entity_id: entityId, read_by: [], created_at: at });
  };

  for (const p of input.products) {
    const qty = Number(p.qty) || 0;
    if (qty < 0) {
      push("negative_stock", `${p.name}: المخزون ${qty}`, p.id, now);
      continue;
    }
    if (isLowStock(p)) push("low_stock", `${p.name}: باقي ${qty} — حد الطلب ${Number(p.min_qty) || 0}`, p.id, now);
  }

  const over = Number(input.over ?? 5000);
  if (over > 0) {
    for (const inv of input.invoices) {
      if ((Number(inv.total) || 0) >= over) {
        push("large_invoice", `${inv.number ?? ""} بقيمة ${Number(inv.total) || 0}`, inv.id, String(inv.created_at ?? now));
      }
    }
  }

  // الأحدث الأول، زي القايمة اللي جاية من السيرفر.
  return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
