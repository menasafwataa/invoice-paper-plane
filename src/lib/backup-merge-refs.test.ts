import { describe, expect, it } from "vitest";
import { mergeDuplicateNames } from "./backup";

/**
 * الاسترجاع على حساب فيه نفس الأسماء: الصف المكرر بيتشال وكل اللي بيشاور عليه بيتحوّل للصف
 * اللي فضل. الشيكات عندها مفتاح أجنبي على العميل، فصف واحد مشاور على id اتشال بيرمي حفظ
 * **كل** الشيكات (insert واحد)، مش الصف الغلط بس.
 */
const parsed = {
  customers: [{ id: "c-dup", name: "عميل أ" }],
  products: [{ id: "p-dup", name: "صنف 1" }],
  cheques: [{ id: "ch1", customer_id: "c-dup" }],
  quotations: [{ id: "q1", party_id: "c-dup" }],
  orders: [{ id: "o1", customer_id: "c-dup" }],
  wanted_items: [{ id: "w1", customer_id: "c-dup", product_id: "p-dup" }],
  promotions: [{ id: "pr1", product_id: "p-dup" }],
  stock_transfers: [{ id: "st1", product_id: "p-dup" }],
  product_stock: [{ product_id: "p-dup", warehouse_id: "w-main", qty: 5 }],
  invoices: [{ id: "i1", party_id: "c-dup" }],
  payments: [{ id: "pay1", party_id: "c-dup" }],
  invoice_items: [{ id: "it1", product_id: "p-dup" }],
  price_list_prices: [{ id: "plp1", product_id: "p-dup" }],
  customer_visits: [{ id: "v1", customer_id: "c-dup" }],
};

const existing = {
  customers: new Map([["عميل أ", "c-keep"]]),
  products: new Map([["صنف 1", "p-keep"]]),
  suppliers: new Map<string, string>(),
};

describe("استرجاع نسخة على حساب فيه نفس الأسماء", () => {
  const { data, merged } = mergeDuplicateNames(parsed as never, existing);
  const at = (table: string, i = 0) => (data[table] as Array<Record<string, unknown>>)[i]!;

  it("الصف المكرر بيتشال ويتحسب", () => {
    expect(data["customers"]).toEqual([]);
    expect(data["products"]).toEqual([]);
    expect(merged["customers"]).toBe(1);
    expect(merged["products"]).toBe(1);
  });

  it("كل اللي بيشاور على العميل بيتحوّل للصف اللي فضل", () => {
    expect(at("invoices")["party_id"]).toBe("c-keep");
    expect(at("payments")["party_id"]).toBe("c-keep");
    expect(at("customer_visits")["customer_id"]).toBe("c-keep");
    expect(at("cheques")["customer_id"]).toBe("c-keep");
    expect(at("quotations")["party_id"]).toBe("c-keep");
    expect(at("orders")["customer_id"]).toBe("c-keep");
    expect(at("wanted_items")["customer_id"]).toBe("c-keep");
  });

  it("كل اللي بيشاور على الصنف بيتحوّل كمان (وإلا المخزون والنواقص تضيع)", () => {
    expect(at("invoice_items")["product_id"]).toBe("p-keep");
    expect(at("price_list_prices")["product_id"]).toBe("p-keep");
    expect(at("wanted_items")["product_id"]).toBe("p-keep");
    expect(at("promotions")["product_id"]).toBe("p-keep");
    expect(at("stock_transfers")["product_id"]).toBe("p-keep");
    expect(at("product_stock")["product_id"]).toBe("p-keep");
  });
});
