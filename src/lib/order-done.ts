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
  if (!uid || !orderId || !invoiceId) return;
  try {
    const map = read(uid);
    map[orderId] = invoiceId;
    localStorage.setItem(KEY(uid), JSON.stringify(map));
  } catch {
    // التخزين مقفول: مفيش حاجة تتكتب، والصف هيفضل مفتوح — والسيرفر بيعلمه لو موجود.
  }
}

/** رقم الفاتورة اللي الطلبية بقتها، أو `null`. */
export function invoiceOfOrderOnDevice(uid: string, orderId: string): string | null {
  return read(uid)[orderId] ?? null;
}

/** تلبيس الحالة على الصفوف اللي جاية من أي مصدر. صف ليه `invoice_id` من الأصل بيفضل زي ما هو. */
export function applyOrderDone<T extends Pick<Order, "id" | "status"> & { invoice_id?: string | null }>(rows: readonly T[], uid: string | null): T[] {
  if (!uid) return rows as T[];
  const map = read(uid);
  if (Object.keys(map).length === 0) return rows as T[];
  return rows.map((r) => {
    const inv = map[String(r.id ?? "")];
    if (!inv || r.invoice_id) return r;
    return { ...r, invoice_id: inv, status: "done" as T["status"] };
  });
}
