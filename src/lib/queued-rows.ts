import type { Payment } from "./types";

/**
 * **صف السند اللي لسه في الطابور** (٢٥ ديسمبر ٢٥ ديسمبر ٢٠٢٦، vc280).
 *
 * كتابة السند في الطابور شايلة حقولها **مسطّحة** (`party_id`, `amount`, …) مش جوه `payload` زي
 * كتابة الصنف. وقارئ أرصدة الجهاز كان بيقرا `args.payload` — فالصف يطلع **بمعرّف وبلا مبلغ**،
 * والسند يتقال «اتحفظ» والرصيد ما يتحركش. ده عيب فلوس: العميل بيدفع والمدين ما بينقصش.
 */
export interface QueuedPaymentWrite {
  clientId?: string;
  args?: Record<string, unknown> | null;
}

export function paymentRowFromWrite(write: QueuedPaymentWrite): Payment | null {
  const args = write?.args ?? null;
  if (!args) return null;
  const { id, payload: _ignored, ...rest } = args as { id?: string; payload?: unknown };
  const rowId = (typeof id === "string" && id) || write.clientId || "";
  if (!rowId) return null;
  const row = { ...(rest as Record<string, unknown>), id: rowId };
  /**
   * **الصف لازم يشيل الحقول اللي القوايم بتفلتر وبتترتب بيها** (٢٥ ديسمبر ٢٠٢٦): السندات المسترجعة
   * كانت بتنزل بلا `created_at` ولا `branch_id`، فقايمة السندات كانت بترتّب بالتاريخ فترمي الصفوف
   * دي وتطلع فاضية — والعدّاد فوقها يقول «٤ سند». الحقل الغايب بيخفي الصف في السكوت، فالحقلين
   * موجودين دايمًا: `created_at` من وقت الكتابة، و`branch_id` بـ`null` صريح لما السند مش على فرع.
   */
  if (!row["created_at"]) row["created_at"] = (write as { createdAt?: string }).createdAt ?? new Date().toISOString();
  if (!("branch_id" in row)) row["branch_id"] = null;
  return row as unknown as Payment;
}
