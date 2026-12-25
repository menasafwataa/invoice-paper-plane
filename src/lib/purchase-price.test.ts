import { describe, expect, it } from "vitest";
import {
  lastSupplierPurchasePrices,
  newestPurchaseLine,
  allStoredPurchasePrices,
  readStoredPurchasePrice,
  writeStoredPurchasePrice,
} from "./purchase-price";
import type { Invoice } from "./types";

const inv = (o: Partial<Invoice>): Invoice =>
  ({
    id: o.id ?? "i",
    invoice_type: "purchase",
    party_id: "s1",
    party_name: "عميل تجريبي ١",
    created_at: "2026-12-01T10:00:00Z",
    ...o,
  }) as unknown as Invoice;

describe("last supplier purchase price", () => {
  it("takes the newest purchase line for the supplier", () => {
    const invoices = [
      inv({
        id: "a",
        created_at: "2026-12-01T10:00:00Z",
        invoice_items: [{ product_id: "p1", price: 72, qty: 1, total: 72 }] as never,
      }),
      inv({
        id: "b",
        created_at: "2026-12-07T10:00:00Z",
        invoice_items: [{ product_id: "p1", price: 70, qty: 1, total: 70 }] as never,
      }),
    ];
    const map = lastSupplierPurchasePrices("s1", invoices);
    expect(map.get("p1")?.price).toBe(70);
    expect(map.get("p1")?.at).toBe("2026-12-07T10:00:00Z");
  });

  it("ignores other suppliers and non-purchase documents", () => {
    const invoices = [
      inv({
        id: "a",
        party_id: "s2",
        invoice_items: [{ product_id: "p1", price: 99, qty: 1, total: 99 }] as never,
      }),
      inv({
        id: "b",
        invoice_type: "cash_sale",
        invoice_items: [{ product_id: "p1", price: 88, qty: 1, total: 88 }] as never,
      }),
    ];
    expect(lastSupplierPurchasePrices("s1", invoices).get("p1")).toBeUndefined();
  });

  it("never treats a free line as a price", () => {
    const invoices = [
      inv({ invoice_items: [{ product_id: "p1", price: 0, qty: 1, total: 0 }] as never }),
    ];
    expect(lastSupplierPurchasePrices("s1", invoices).get("p1")).toBeUndefined();
  });
});

describe("newest purchase line across suppliers", () => {
  const lines = [
    {
      product_name: "برشا بانيه",
      product_id: "p1",
      price: 70,
      created_at: "2026-12-07T10:00:00Z",
      party_name: "عميل تجريبي ١",
    },
    {
      product_name: "برشا بانيه",
      product_id: "p1",
      price: 68,
      created_at: "2026-11-20T10:00:00Z",
      party_name: "تاجر تاني",
    },
  ];

  it("returns the first matching line, which is the newest", () => {
    expect(newestPurchaseLine(lines, "p1", "")?.party_name).toBe("عميل تجريبي ١");
  });

  it("falls back to the name for a line with no product id", () => {
    const named = [
      {
        product_name: "برجر بداية",
        product_id: null,
        price: 39.17,
        created_at: "2026-12-07T10:00:00Z",
        party_name: "عميل تجريبي ١",
      },
    ];
    expect(newestPurchaseLine(named, null, "برجر بداية")?.price).toBe(39.17);
  });

  it("returns nothing when the item was never bought", () => {
    expect(newestPurchaseLine(lines, "p9", "حاجة تانية")).toBeNull();
  });
});

describe("price kept on the device", () => {
  it("comes back for the same product", () => {
    writeStoredPurchasePrice("p1", {
      price: 70,
      supplier: "عميل تجريبي ١",
      at: "2026-12-07T10:00:00Z",
      sameSupplier: false,
    });
    const read = readStoredPurchasePrice("p1");
    expect(read?.price).toBe(70);
    expect(read?.supplier).toBe("عميل تجريبي ١");
  });

  it("says nothing for a product never seen", () => {
    expect(readStoredPurchasePrice("nope")).toBeNull();
  });

  it("بيعرف إن السعر من نفس المورد، وميقولش «مورد تاني» على سعره", () => {
    writeStoredPurchasePrice("p2", { price: 90, supplier: "عميل تجريبي ١", at: "2026-12-07T10:00:00Z", sameSupplier: false });
    // نفس المورد (بمسافات وحروف مختلفة) → نفس المورد
    expect(readStoredPurchasePrice("p2", "  عميل   تجريبي  ١ ")?.sameSupplier).toBe(true);
    expect(allStoredPurchasePrices("عميل تجريبي ١")["p2"]?.sameSupplier).toBe(true);
    // مورد تاني → لأ
    expect(readStoredPurchasePrice("p2", "مورد آخر")?.sameSupplier).toBe(false);
    expect(allStoredPurchasePrices("مورد آخر")["p2"]?.sameSupplier).toBe(false);
  });
});
