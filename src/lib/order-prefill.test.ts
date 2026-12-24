import { describe, expect, it, vi } from "vitest";

/**
 * **التحويل من طلبية/عرض لسه في الطابور** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع).
 *
 * الطلبية كانت متخزّنة في `owrites-v1` بس، والقايمة الرسمية مفيهاش `orders` — فالتحويل كان بيفتح
 * فاتورة فاضية. التست ده بياخد نفس شكل البيانات اللي المراجع لقطه بالحرف من الجهاز.
 */
const writes = [
  {
    op: "order",
    qid: "W-1",
    clientId: "2f2fd5b1-0000-0000-0000-000000000000",
    createdAt: 1766000000000,
    attempts: 0,
    args: {
      payload: {
        customer_id: null,
        customer_name: "عميل ف",
        items: [{ product_name: "صنف ف", qty: 2, price: 30, total: 60 }],
        delivery_date: "2026-12-24",
      },
    },
  },
] as never[];

vi.mock("@/lib/write-queue", () => ({ readWrites: () => writes }));

describe("تحويل طلبية لسه في الطابور", () => {
  it("الطلبية بتتلاقى بمعرّف الـclientId اللي في اللينك", async () => {
    const { pendingAsOrders } = await import("./pending");
    const rows = pendingAsOrders(writes);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "2f2fd5b1-0000-0000-0000-000000000000",
      customer_name: "عميل ف",
      customer_id: null,
    });
    expect(rows[0]?.items?.[0]).toMatchObject({ product_name: "صنف ف", qty: 2, price: 30 });
  });

  it("السطر اللي بالاسم بس بيتحوّل لصنف حقيقي", async () => {
    const { productByName } = await import("./product-by-name");
    const products: Array<{ id: string; name: string }> = [{ id: "p1", name: "صنف ف" }, { id: "p2", name: "صنف تاني" }];
    expect(productByName(products, "صنف ف")?.id).toBe("p1");
    expect(productByName(products, " صنف  ف ")?.id).toBe("p1");
    expect(productByName(products, "مش موجود")).toBeUndefined();
  });
});
