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
  return { ...(rest as object), id: rowId } as Payment;
}
