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
/**
 * **نافذة تنبيه الفاتورة الكبيرة**: ٧ أيام. مينا بيفتح الشاشة يشوف اللي محتاج انتباهه النهارده، مش
 * أرشيف فواتير من سنتين (١٬٢٤٤ تنبيه على ١٠٬٨٣١ فاتورة).
 */
export const LARGE_INVOICE_WINDOW_DAYS = 7;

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

  /**
   * **تنبيه الفاتورة الكبيرة: نافذة زمنية، وتنبيه واحد لكل مستند** (٢٨ ديسمبر ٢٠٢٦، مراجعة الجولة
   * ٧٤: شاشة التنبيهات على بيانات مينا كانت بتعرض **١٬٢٤٤ تنبيه** — تاريخه كله، ١٧٬٧٧٤٬٠٧١٫٩٠ جنيه،
   * من ١١/٢٠٢٤ لـ٢٧/١٢/٢٠٢٦. كل فاتورة فوق الحد من أول يوم كانت بتولّد تنبيه، ومفيش نافذة ولا
   * تكرار بالمعرّف ولا حالة «مقروء»).
   *
   * القاعدة: **آخر ٧ أيام بس**، و**مستند واحد = تنبيه واحد** بالمعرّف، والنسخة الأحدث هي اللي تظهر —
   * فالسند/الفاتورة اللي اتعدّلت ما تسيبش تنبيهها القديم برقمه القديم (في بياناته `CR-10625` كان
   * متكرر ٣ مرات: ٥٬٣٣٤٫٠٠ و٥٬٩٥٤٫٠٠ و٥٬٣٣٤٫٠٠ — واحدة منهم بالمبلغ القديم بعد التعديل).
   *
   * النافذة بتتحسب على **أحدث تاريخ للمستند** (`updated_at` وإلا `created_at`): فاتورة قديمة اتعدّلت
   * النهارده وعدّت الحد، دي خبر جديد ويستحق تنبيه.
   */
  const over = Number(input.over ?? 5000);
  if (over > 0) {
    const windowMs = LARGE_INVOICE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const since = Date.now() - windowMs;
    const stampOf = (inv: Invoice): number => {
      const raw = (inv as { updated_at?: string | null }).updated_at ?? inv.created_at ?? null;
      const at = raw ? Date.parse(String(raw)) : NaN;
      return Number.isFinite(at) ? at : 0;
    };
    const byDocument = new Map<string, Invoice>();
    for (const inv of input.invoices) {
      if ((Number(inv.total) || 0) < over) continue;
      const at = stampOf(inv);
      // تاريخ مش مقروء: ما ينفعش نحسبه «النهارده» ولا نرميه — المستند بيظهر بالتاريخ المخزّن بتاعه.
      if (at > 0 && at < since) continue;
      const key = String(inv.id ?? inv.number ?? "");
      if (!key) continue;
      const seen = byDocument.get(key);
      if (!seen || stampOf(inv) >= stampOf(seen)) byDocument.set(key, inv);
    }
    for (const inv of byDocument.values()) {
      push("large_invoice", `${inv.number ?? ""} بقيمة ${Number(inv.total) || 0}`, inv.id, String(inv.created_at ?? now));
    }
  }

  // الأحدث الأول، زي القايمة اللي جاية من السيرفر.
  return rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
