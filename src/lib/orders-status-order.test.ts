import { describe, expect, it } from "vitest";
import { orderState, sortOrders } from "./orders-sort";
import type { Order } from "./types";

/**
 * **ترتيب الطلبيات بالحالة** (٢٤ ديسمبر ٢٠٢٦، طلب مينا: «اللي لسه فوق… وكل حالة بلون»).
 * الحالة الأول، وبعدها الترتيب اللي اختاره هو جوه كل مجموعة.
 */
const o = (id: string, at: string, extra: Record<string, unknown> = {}) =>
  ({ id, created_at: at, status: "open", items: [], customer_name: id, ...extra }) as unknown as Order;

describe("ترتيب الطلبيات", () => {
  it("اللي لسه فوق، وبعده اللي خلص، وفي الآخر اللي اتلغى — مهما كان التاريخ", () => {
    const rows = [
      o("canceled-new", "2026-12-24T10:00:00Z", { status: "canceled" }),
      o("open-old", "2026-12-01T10:00:00Z"),
      o("done-new", "2026-12-23T10:00:00Z", { invoice_id: "inv1" }),
    ];
    expect(sortOrders(rows, "newest").map((r) => r.id)).toEqual(["open-old", "done-new", "canceled-new"]);
  });

  it("جوه نفس الحالة: الأحدث الأول زي كل القوايم", () => {
    const rows = [o("open-old", "2026-12-01T10:00:00Z"), o("open-new", "2026-12-20T10:00:00Z")];
    expect(sortOrders(rows, "newest").map((r) => r.id)).toEqual(["open-new", "open-old"]);
  });

  it("الترتيب المختار بيشتغل جوه كل مجموعة، ما بيكسرش قاعدة الحالة", () => {
    const rows = [
      o("open-big", "2026-12-01T10:00:00Z", { items: [{ total: 900 }] }),
      o("done-big", "2026-12-02T10:00:00Z", { invoice_id: "x", items: [{ total: 5000 }] }),
      o("open-small", "2026-12-03T10:00:00Z", { items: [{ total: 10 }] }),
    ];
    expect(sortOrders(rows, "amountDesc").map((r) => r.id)).toEqual(["open-big", "open-small", "done-big"]);
  });

  it("الحالة: الملغية مش «لسه» حتى لو مالهاش فاتورة", () => {
    expect(orderState(o("x", "2026-12-01T10:00:00Z", { status: "canceled" }))).toBe("canceled");
    expect(orderState(o("y", "2026-12-01T10:00:00Z"))).toBe("open");
    expect(orderState(o("z", "2026-12-01T10:00:00Z", { invoice_id: "inv" }))).toBe("done");
  });
});
