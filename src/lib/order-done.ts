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

/**
 * **الخريطة بتتكتب حتى لو مفيش مستخدم** (٢٥ ديسمبر ٢٠٢٦): في الوضع المحلي `storedUserId()` بترجع
 * `null`، و`markOrderDoneOnDevice` كانت بترجع من غير ما تكتب. النتيجة: الطلبية تتحول فاتورة وتفضل
 * «مفتوحة» للأبد، والزرار يفضل ظاهر، ودوسة تانية = فاتورة مكررة. دلوقتي مفتاح واحد ثابت للجهاز
 * (`local`) بيتكتب ويتقرا بيه، فالحالة متسجلة حتى من غير مستخدم.
 */
export const LOCAL_ORDER_UID = "local";
export const orderDoneKeyOf = (uid: string | null | undefined): string => KEY(uid || LOCAL_ORDER_UID);

/** **مفتاح التخزين بالحرف** — بيتطبع في التتبع عشان المراجع يقراه من المتصفح مباشرة. */
export const orderDoneKey = (uid: string): string => KEY(uid);

/**
 * **تتبع مسار الطلبية** (`?trace=order`) — طلب مينا: «متصلحش بالتخمين».
 *
 * بيسجّل: لحظة الحفظ، هل `markOrderInvoicedOnDevice` اتندت وبإيه، إيه اللي في الخريطة بعد الكتابة،
 * وإيه اللي `ordersForScreen` شافته وقت الرسم. الكونسول: `__orderTrace` · والمفتاح في `key`.
 */
/**
 * **التتبع بيتقاس وقت كل نداء، مش وقت تحميل الملف** (٢٥ ديسمبر ٢٠٢٦): كان `traceOn` ثابت بيتحسب مرة
 * واحدة أول ما الملف يتحمّل. المراجع بيفتح البرنامج من غير `?trace=order` وبيدخل الشاشة بعدها، فالملف
 * اتحمّل والشرط `false` وفضل `false` للأبد — والسجل طلع `[]` على vc299 بعد ما كان فيه مداخل على vc297.
 * دلوقتي: الشرط بيتقاس كل نداء، وأول ما يتشاف مرة بيتحفظ في الجهاز عشان التنقّل جوه البرنامج يكمّله.
 */
const TRACE_FLAG = "order-trace-on";

function traceEnabled(): boolean {
  if (typeof window === "undefined" || typeof window.location === "undefined") return false;
  try {
    if (/[?&]trace=order\b/.test(window.location.search)) {
      localStorage.setItem(TRACE_FLAG, "1");
      return true;
    }
  } catch {
    return /[?&]trace=order\b/.test(window.location.search);
  }
  try {
    return localStorage.getItem(TRACE_FLAG) === "1";
  } catch {
    return false;
  }
}

type OrderTraceRow = { step: string; at: string; data: Record<string, unknown> };

const TRACE_KEY = "order-trace-v1";

export function orderTrace(step: string, data: Record<string, unknown> = {}): void {
  if (!traceEnabled()) return;
  const w = window as unknown as { __orderTrace?: OrderTraceRow[] };
  /**
   * **السجل بيتقرا من الجهاز أول مرة** (٢٥ ديسمبر ٢٠٢٦): `w.__orderTrace` بيبدأ `undefined` بعد كل
   * إعادة تحميل، فكان بيكتب مصفوفة جديدة **ويمسح اللي محفوظ** — والمراجع كان بيقرا آخر ٥ مداخل بس
   * ويستنتج إن `save:written` مش موجود. القراءة من المخزن قبل الكتابة بتخلّي السجل كامل.
   */
  if (!w.__orderTrace) {
    try {
      const raw = localStorage.getItem(TRACE_KEY);
      const saved = raw ? (JSON.parse(raw) as OrderTraceRow[]) : [];
      if (Array.isArray(saved)) w.__orderTrace = saved;
    } catch {
      // مخزن مقفول: بنبدأ من الأول.
    }
  }
  const row = { step, at: new Date().toISOString(), data };
  const next = [...(w.__orderTrace ?? []), row];
  w.__orderTrace = next;
  /**
   * **السجل بيفضل بعد الريلود** (٢٥ ديسمبر ٢٠٢٦): كان في الذاكرة بس، فأي حفظ بيعمل تنقّل بيمسح
   * التتبع — والمراجع كان بيقرا ٤ مداخل بس ويستنتج غلط. دلوقتي بيتكتب على الجهاز، وآخر ٢٠٠ مدخل.
   */
  try {
    localStorage.setItem(TRACE_KEY, JSON.stringify(next.slice(-200)));
  } catch {
    // مساحة مش متاحة: السجل في الذاكرة زي الأول.
  }
  // eslint-disable-next-line no-console
  console.log("[order]", step, data);
}

/** السجل المحفوظ من الجلسة اللي فاتت، عشان `?trace=order` يوريه من أول مرة. */
export function orderTraceFromDevice(): OrderTraceRow[] {
  if (!traceEnabled() || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(TRACE_KEY);
    const rows = raw ? (JSON.parse(raw) as OrderTraceRow[]) : [];
    if (!Array.isArray(rows)) return [];
    const w = window as unknown as { __orderTrace?: OrderTraceRow[] };
    w.__orderTrace = rows;
    return rows;
  } catch {
    return [];
  }
}

function read(uid: string): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(orderDoneKeyOf(uid));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** الطلبية بقت فاتورة `invoiceId` — يتكتب على الجهاز فورًا. */
export function markOrderDoneOnDevice(uid: string, orderId: string, invoiceId: string): void {
  /**
   * **قيمة غير صالحة ما تتكتبش** (٢٥ ديسمبر ٢٠٢٦): القياس على vc302 لقى الخريطة فيها
   * `{"<order>":"undefined"}` — `String(undefined)` اتكتبت كأنها رقم فاتورة، والقايمة بعدها تعاملت
   * مع الطلبية على إنها «تمت» برقم فاتورة مش موجود. العلامة اللي كانت المفروض تحمي الطلبية بقت هي
   * اللي تخبّيها. اللي مش رقم فاتورة حقيقي ما يتكتبش خالص — والطلبية تفضل ظاهرة.
   */
  const usable = String(invoiceId ?? "").trim();
  const junk = !usable || usable === "undefined" || usable === "null" || usable === "NaN";
  orderTrace("mark:called", { uid, orderId, invoiceId, key: orderDoneKeyOf(uid), skipped: !orderId || junk });
  if (!orderId || junk) return;
  invoiceId = usable;
  try {
    const map = read(uid);
    map[orderId] = invoiceId;
    localStorage.setItem(orderDoneKeyOf(uid), JSON.stringify(map));
    orderTrace("mark:written", { key: orderDoneKeyOf(uid), map, raw: localStorage.getItem(orderDoneKeyOf(uid)) });
  } catch (e) {
    orderTrace("mark:failed", { key: orderDoneKeyOf(uid), error: String((e as Error)?.message ?? e) });
    // التخزين مقفول: مفيش حاجة تتكتب، والصف هيفضل مفتوح — والسيرفر بيعلمه لو موجود.
  }
}

/** رقم الفاتورة اللي الطلبية بقتها، أو `null`. */
export function invoiceOfOrderOnDevice(uid: string, orderId: string): string | null {
  return read(uid)[orderId] ?? null;
}

/** تلبيس الحالة على الصفوف اللي جاية من أي مصدر. صف ليه `invoice_id` من الأصل بيفضل زي ما هو. */
export function applyOrderDone<T extends Pick<Order, "id" | "status"> & { invoice_id?: string | null }>(rows: readonly T[], uid: string | null): T[] {
  const map = read(uid);
  orderTrace("render:apply", {
    uid,
    key: orderDoneKeyOf(uid),
    mapKeys: Object.keys(map),
    rowIds: rows.map((r) => String(r.id ?? "")),
    alreadyDone: rows.filter((r) => !!r.invoice_id).map((r) => String(r.id ?? "")),
  });
  if (Object.keys(map).length === 0) return rows as T[];
  return rows.map((r) => {
    const raw = map[String(r.id ?? "")];
    /**
     * **قيمة فاسدة ما تبقاش فلتر** (٢٥ ديسمبر ٢٠٢٦): صف في الخريطة قيمته `"undefined"` كان بيحوّل
     * الطلبية لـ«تمت» برقم فاتورة مش موجود — والطلبية تختفي من التبويبات. الخريطة اللي فيها حالة
     * غير صالحة ما تحكمش على الصف: الصف يفضل زي ما هو، ظاهر.
     */
    const inv = typeof raw === "string" && raw.trim() && raw !== "undefined" && raw !== "null" ? raw : null;
    if (!inv || r.invoice_id) return r;
    return { ...r, invoice_id: inv, status: "done" as T["status"] };
  });
}
