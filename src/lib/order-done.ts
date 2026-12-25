import type { Order } from "./types";

/**
 * **الطلبية اللي بقت فاتورة** (٢٥ ديسمبر ٢٠٢٦، vc284).
 *
 * المراجع حوّل طلبية لفاتورة على vc283: الفاتورة اتحفظت، والطلبية فضلت «مفتوحة» والزرار ظاهر
 * والتابات «لسه ١ · تمت ٠». `markOrderInvoiced` بتكتب على السيرفر (والشركة المحلية مالهاش سيرفر)،
 * و`markQueuedOrderInvoiced` بتلمس الطابور بس، ونسخة الجهاز بتترجع من `ordersQuery` من غير ما حد
 * يعلّمها.
 *
 * الحل: **خريطة على الجهاز** مالهاش علاقة بأنهي نسخة الطلبية اتحمّلت — بتتكتب لحظة الحفظ، وبتتلبّس
 * على أي صف بيخرج من `ordersQuery` (سيرفر أو جهاز). مفتاحها الطلبية، وقيمتها رقم الفاتورة، فمنع
 * التحويل التاني بيشتغل حتى لو الطلبية اتقرت من نسخة قديمة.
 */
const KEY = (uid: string) => `order-done-v1:${uid}`;

/** **مفتاح التخزين بالحرف** — بيتطبع في التتبع عشان المراجع يقراه من المتصفح مباشرة. */
export const orderDoneKey = (uid: string): string => KEY(uid);

/**
 * **تتبع مسار الطلبية** (`?trace=order`) — طلب مينا: «متصلحش بالتخمين».
 *
 * بيسجّل: لحظة الحفظ، هل `markOrderInvoicedOnDevice` اتندت وبإيه، إيه اللي في الخريطة بعد الكتابة،
 * وإيه اللي `ordersForScreen` شافته وقت الرسم. الكونسول: `__orderTrace` · والمفتاح في `key`.
 */
const traceOn =
  typeof window !== "undefined" && typeof window.location !== "undefined" && /[?&]trace=order\b/.test(window.location.search);

type OrderTraceRow = { step: string; at: string; data: Record<string, unknown> };

export function orderTrace(step: string, data: Record<string, unknown> = {}): void {
  if (!traceOn) return;
  const w = window as unknown as { __orderTrace?: OrderTraceRow[] };
  const row = { step, at: new Date().toISOString(), data };
  w.__orderTrace = [...(w.__orderTrace ?? []), row];
  // eslint-disable-next-line no-console
  console.log("[order]", step, data);
}

function read(uid: string): Record<string, string> {
  if (!uid || typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(KEY(uid));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** الطلبية بقت فاتورة `invoiceId` — يتكتب على الجهاز فورًا. */
export function markOrderDoneOnDevice(uid: string, orderId: string, invoiceId: string): void {
  orderTrace("mark:called", { uid, orderId, invoiceId, key: uid ? KEY(uid) : null, skipped: !uid || !orderId || !invoiceId });
  if (!uid || !orderId || !invoiceId) return;
  try {
    const map = read(uid);
    map[orderId] = invoiceId;
    localStorage.setItem(KEY(uid), JSON.stringify(map));
    orderTrace("mark:written", { key: KEY(uid), map, raw: localStorage.getItem(KEY(uid)) });
  } catch (e) {
    orderTrace("mark:failed", { key: KEY(uid), error: String((e as Error)?.message ?? e) });
    // التخزين مقفول: مفيش حاجة تتكتب، والصف هيفضل مفتوح — والسيرفر بيعلمه لو موجود.
  }
}

/** رقم الفاتورة اللي الطلبية بقتها، أو `null`. */
export function invoiceOfOrderOnDevice(uid: string, orderId: string): string | null {
  return read(uid)[orderId] ?? null;
}

/** تلبيس الحالة على الصفوف اللي جاية من أي مصدر. صف ليه `invoice_id` من الأصل بيفضل زي ما هو. */
export function applyOrderDone<T extends Pick<Order, "id" | "status"> & { invoice_id?: string | null }>(rows: readonly T[], uid: string | null): T[] {
  const map = uid ? read(uid) : {};
  orderTrace("render:apply", {
    uid,
    key: uid ? KEY(uid) : null,
    mapKeys: Object.keys(map),
    rowIds: rows.map((r) => String(r.id ?? "")),
    alreadyDone: rows.filter((r) => !!r.invoice_id).map((r) => String(r.id ?? "")),
  });
  if (!uid) return rows as T[];
  if (Object.keys(map).length === 0) return rows as T[];
  return rows.map((r) => {
    const inv = map[String(r.id ?? "")];
    if (!inv || r.invoice_id) return r;
    return { ...r, invoice_id: inv, status: "done" as T["status"] };
  });
}
