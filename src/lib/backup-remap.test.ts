import { describe, expect, it } from "vitest";
import { remapIds } from "./backup-remap";

const C1 = "11111111-1111-1111-1111-111111111111";
const C2 = "22222222-2222-2222-2222-222222222222";
const I1 = "33333333-3333-3333-3333-333333333333";
const P1 = "44444444-4444-4444-4444-444444444444";
const W1 = "55555555-5555-5555-5555-555555555555";
const L1 = "66666666-6666-6666-6666-666666666666";
const GONE = "99999999-9999-9999-9999-999999999999";

const FILE = {
  _meta: { version: 4 },
  customers: [
    { id: C1, name: "عميل ١", company_id: "old-company", user_id: "old-user", price_list_id: L1 },
    { id: C2, name: "عميل ٢", company_id: "old-company", user_id: "old-user", price_list_id: null },
  ],
  products: [{ id: P1, name: "صنف", company_id: "old-company", user_id: "old-user", category_id: GONE }],
  price_lists: [{ id: L1, name: "قايمة", company_id: "old-company", user_id: "old-user" }],
  warehouses: [{ id: W1, name: "مخزن", company_id: "old-company" }],
  invoices: [
    { id: I1, number: "1", party_id: C1, warehouse_id: W1, company_id: "old-company", user_id: "old-user", ref_invoice_id: null },
  ],
  invoice_items: [{ id: "77777777-7777-7777-7777-777777777777", invoice_id: I1, product_id: P1, company_id: "old-company" }],
  payments: [{ id: "88888888-8888-8888-8888-888888888888", party_id: C2, company_id: "old-company", user_id: "old-user" }],
  product_stock: [{ product_id: P1, warehouse_id: W1, qty: 4 }],
};

describe("a backup restored onto an account it did not come from", () => {
  it("gives every row a new id and leaves nothing on the old one", () => {
    const { data, rows } = remapIds(FILE);
    const ids = new Set<string>();
    for (const [table, value] of Object.entries(data)) {
      if (!Array.isArray(value)) continue;
      for (const row of value as Array<Record<string, unknown>>) {
        if (typeof row["id"] === "string") ids.add(row["id"]);
      }
    }
    for (const old of [C1, C2, I1, P1, W1, L1]) expect(ids.has(old)).toBe(false);
    expect(ids.size).toBe(rows);
  });

  it("moves every reference with the row it points at", () => {
    const { data, refs } = remapIds(FILE);
    const customers = data["customers"] as Array<Record<string, unknown>>;
    const products = data["products"] as Array<Record<string, unknown>>;
    const invoices = data["invoices"] as Array<Record<string, unknown>>;
    const items = data["invoice_items"] as Array<Record<string, unknown>>;
    const payments = data["payments"] as Array<Record<string, unknown>>;
    const stock = data["product_stock"] as Array<Record<string, unknown>>;
    const lists = data["price_lists"] as Array<Record<string, unknown>>;

    expect(invoices[0]?.["party_id"]).toBe(customers[0]?.["id"]);
    expect(invoices[0]?.["warehouse_id"]).toBe((data["warehouses"] as Array<Record<string, unknown>>)[0]?.["id"]);
    expect(items[0]?.["invoice_id"]).toBe(invoices[0]?.["id"]);
    expect(items[0]?.["product_id"]).toBe(products[0]?.["id"]);
    expect(payments[0]?.["party_id"]).toBe(customers[1]?.["id"]);
    expect(customers[0]?.["price_list_id"]).toBe(lists[0]?.["id"]);
    // A row keyed by two columns, not by an id of its own, still follows the rows it names.
    expect(stock[0]?.["product_id"]).toBe(products[0]?.["id"]);
    expect(stock[0]?.["warehouse_id"]).toBe((data["warehouses"] as Array<Record<string, unknown>>)[0]?.["id"]);
    expect(refs).toBeGreaterThan(0);
  });

  it("does not touch who owns the row, or an id the file does not carry", () => {
    const { data } = remapIds(FILE);
    const customers = data["customers"] as Array<Record<string, unknown>>;
    const products = data["products"] as Array<Record<string, unknown>>;
    expect(customers[0]?.["company_id"]).toBe("old-company");
    expect(customers[0]?.["user_id"]).toBe("old-user");
    // A reference to something the file never carried stays as it is: the restore decides about it.
    expect(products[0]?.["category_id"]).toBe(GONE);
    expect(data["_meta"]).toEqual({ version: 4 });
  });

  it("is not the same twice", () => {
    const a = remapIds(FILE).data;
    const b = remapIds(FILE).data;
    const idOf = (d: Record<string, unknown>, t: string) => (d[t] as Array<Record<string, unknown>>)[0]?.["id"];
    expect(idOf(a, "customers")).not.toBe(idOf(b, "customers"));
  });
});
