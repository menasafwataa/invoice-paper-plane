import { describe, expect, it } from "vitest";
import { isUnseenOrder, unseenOrders } from "./orders-seen";
import type { Order } from "./types";

const order = (over: Partial<Order>): Order =>
  ({ id: "o1", number: 1, status: "open", invoice_id: null, ...over }) as unknown as Order;

describe("the orders badge", () => {
  it("counts an order he has never opened", () => {
    expect(unseenOrders([order({})], []).length).toBe(1);
  });

  it("forgets one he has already opened", () => {
    expect(unseenOrders([order({ id: "o1" })], ["o1"]).length).toBe(0);
  });

  it("never counts an order that already became an invoice", () => {
    expect(isUnseenOrder(order({ invoice_id: "inv-1" }), new Set())).toBe(false);
    expect(isUnseenOrder(order({ status: "done" }), new Set())).toBe(false);
  });

  it("never counts a cancelled order", () => {
    expect(isUnseenOrder(order({ status: "canceled" }), new Set())).toBe(false);
  });

  it("keeps the ids it does not know about and still counts the new one", () => {
    expect(unseenOrders([order({ id: "o2" })], ["o1", "gone"]).map((o) => o.id)).toEqual(["o2"]);
  });
});
