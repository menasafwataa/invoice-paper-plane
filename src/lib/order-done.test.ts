import { beforeEach, describe, expect, it } from "vitest";
import { applyOrderDone, invoiceOfOrderOnDevice, markOrderDoneOnDevice } from "./order-done";
import { orderState } from "./orders-sort";

/** **الطلبية «تمت» بعد التحويل** (٢٥ ديسمبر ٢٠٢٦، vc284): كانت تفضل «مفتوحة» للأبد. */
describe("تعليم الطلبية تمت على الجهاز", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("الطلبية المفتوحة بتبقى «تمت» ولها رقم فاتورة", () => {
    markOrderDoneOnDevice("u1", "o1", "inv-20");
    const rows = applyOrderDone([{ id: "o1", status: "open" as const, invoice_id: null as string | null }], "u1");
    expect(rows[0]!.invoice_id).toBe("inv-20");
    expect(orderState(rows[0] as never)).toBe("done");
    expect(invoiceOfOrderOnDevice("u1", "o1")).toBe("inv-20");
  });

  it("طلبية تانية ما بتتأثرش", () => {
    markOrderDoneOnDevice("u1", "o1", "inv-20");
    const rows = applyOrderDone([{ id: "o2", status: "open" as const, invoice_id: null as string | null }], "u1");
    expect(rows[0]!.invoice_id).toBeNull();
    expect(orderState(rows[0] as never)).toBe("open");
  });
});
