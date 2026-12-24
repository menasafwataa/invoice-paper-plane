import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **التحويل من طلبية/عرض لسه في الطابور** (٢٤ ديسمبر ٢٠٢٦، قياس المراجع).
 *
 * الطلبية كانت متخزّنة في `owrites-v1` بس، والقايمة الرسمية مفيهاش `orders` — فالتحويل كان بيفتح
 * فاتورة فاضية. البيانات تحت هي نفس شكل الدامب اللي المراجع لقطه من الجهاز بالحرف.
 */
const ORDER_ID = "2f2fd5b1-0000-0000-0000-000000000000";
const UID = "u1";

const orderWrite = () => ({
  op: "order",
  qid: "W-1",
  clientId: ORDER_ID,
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
});

const store: Record<string, string> = {};

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() {
      return Object.keys(store).length;
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
  });
  store[`owrites-v1:${UID}`] = JSON.stringify([orderWrite()]);
});

describe("تحويل طلبية لسه في الطابور", () => {
  it("الطلبية بتتلاقى بمعرّف الـclientId اللي في اللينك", async () => {
    const { readWrites } = await import("./write-queue");
    const { pendingAsOrders } = await import("./pending");
    const rows = pendingAsOrders(readWrites(UID) as never);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: ORDER_ID, customer_name: "عميل ف", customer_id: null, status: "open" });
    expect(rows[0]?.items?.[0]).toMatchObject({ product_name: "صنف ف", qty: 2, price: 30 });
    // eslint-disable-next-line no-console
    console.log(`QUEUE orderId=${rows[0]?.id} status=${rows[0]?.status}`);
  });

  it("السطر اللي بالاسم بس بيتحوّل لصنف حقيقي", async () => {
    const { productByName } = await import("./product-by-name");
    const products: Array<{ id: string; name: string }> = [{ id: "p1", name: "صنف ف" }, { id: "p2", name: "صنف تاني" }];
    expect(productByName(products, "صنف ف")?.id).toBe("p1");
    expect(productByName(products, " صنف  ف ")?.id).toBe("p1");
    expect(productByName(products, "مش موجود")).toBeUndefined();
  });

  it("بعد الحفظ: الكتابة في الطابور بتتعلم تمت", async () => {
    const { markQueuedOrderInvoiced, pendingAsOrders } = await import("./pending");
    const { readWrites } = await import("./write-queue");
    expect(markQueuedOrderInvoiced(UID, ORDER_ID, "inv-9")).toBe(true);
    const after = pendingAsOrders(readWrites(UID) as never)[0];
    expect(after?.status).toBe("done");
    expect(after?.invoice_id).toBe("inv-9");
    // eslint-disable-next-line no-console
    console.log(`ORDER status=${after?.status} invoice_id=${after?.invoice_id}`);
  });
});
