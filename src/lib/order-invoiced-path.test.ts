import { beforeEach, describe, expect, it } from "vitest";
import type { Order } from "./types";
import { markOrderDoneOnDevice } from "./order-done";
import { ordersForScreen } from "./pending";
import { orderState } from "./orders-sort";

/**
 * **المسار الكامل: طلبية في الطابور → فاتورة → قايمة الطلبيات** (٢٥ ديسمبر ٢٠٢٦، vc285).
 *
 * التستات القديمة كانت بتختبر الخريطة لوحدها وعدّت، والشاشة فضلت «مفتوحة» — لأن الشاشة بتقرا من
 * دمج الطابور، وصف الطابور (بحالة «مفتوحة») كان بيغلب صف القايمة ويكتب فوق تعليم «تمت».
 * التست ده بيحاكي نفس الترتيب: صف طابور مفتوح + تعليم على الجهاز ⇒ لازم يطلع «تمت».
 */
const UID = "u-1";

const queuedOrder: Order = {
  id: "o-1",
  number: null,
  customer_id: "c-1",
  customer_name: "عميل تجريبي ٢",
  customer_phone: null,
  items: [],
  delivery_date: null,
  status: "open",
  notes: null,
  invoice_id: null,
  created_at: "2026-12-25T00:00:00.000Z",
} as unknown as Order;

describe("مسار الطلبية بعد الفاتورة", () => {
  beforeEach(() => localStorage.clear());

  it("صف الطابور المفتوح بيطلع «تمت» بعد ما الفاتورة تتحفظ", () => {
    // قبل الحفظ: الطلبية مفتوحة.
    expect(orderState(queuedOrder)).toBe("open");
    // لحظة الحفظ: التعليم بيتكتب على الجهاز (نفس اللي بيحصل في new-invoice).
    markOrderDoneOnDevice(UID, "o-1", "inv-21");
    // الشاشة: الدمج بيدي صف الطابور، والخريطة بتتلبّس بعده (نفس ترتيب useOrdersWithPending).
    // نفس الدالة اللي الشاشة بتستخدمها (الدمج + التلبيس).
    const shown = ordersForScreen([], [queuedOrder], [], UID);
    expect(shown[0]!.invoice_id).toBe("inv-21");
    expect(orderState(shown[0]!)).toBe("done");
  });
});
