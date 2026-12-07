import { afterEach, describe, expect, it } from "vitest";
import {
  clearInvoiceDraft,
  hasInvoiceDraft,
  readInvoiceDraft,
  writeInvoiceDraft,
  type InvoiceDraft,
} from "./invoice-draft";

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  version: 1,
  invoiceId: "inv-1",
  savedAt: 1_700_000_000_000,
  items: [
    {
      product_id: "p1",
      product_name: "شيبسي",
      unit: "كرتونة",
      qty: 2,
      price: 100,
      discount: 0,
      unit_factor: 1,
      total: 200,
    },
  ],
  partyName: "أحمد",
  partyId: "c1",
  saleKind: "credit",
  purchaseKind: "cash",
  method: "instapay",
  discount: 5,
  discountPct: false,
  extras: [{ name: "نقل", amount: 25 }],
  paid: 50,
  paidSplit: [{ amount: 50, method: "cash", reference: "" }],
  notes: "ملاحظة",
  invDate: "2026-12-07",
  warehouseId: "w1",
  noParty: false,
  ...over,
});

describe("an unsaved edit on the device", () => {
  afterEach(() => clearInvoiceDraft("inv-1"));

  it("comes back exactly as it was left", () => {
    expect(writeInvoiceDraft(draft())).toBe(true);
    const read = readInvoiceDraft("inv-1");
    expect(read).not.toBeNull();
    expect(read).toEqual(draft());
    expect(read?.items[0]?.product_name).toBe("شيبسي");
    expect(read?.paidSplit).toEqual([{ amount: 50, method: "cash", reference: "" }]);
  });

  it("belongs to one invoice and is not handed to another", () => {
    writeInvoiceDraft(draft());
    expect(readInvoiceDraft("inv-2")).toBeNull();
    expect(hasInvoiceDraft("inv-2")).toBe(false);
  });

  it("is gone after it is cleared", () => {
    writeInvoiceDraft(draft());
    clearInvoiceDraft("inv-1");
    expect(readInvoiceDraft("inv-1")).toBeNull();
  });

  it("is ignored when it is junk or half written", () => {
    localStorage.setItem("invoice-draft-v1:inv-1", "{not json");
    expect(readInvoiceDraft("inv-1")).toBeNull();
    localStorage.setItem(
      "invoice-draft-v1:inv-1",
      JSON.stringify({ version: 2, invoiceId: "inv-1" }),
    );
    expect(readInvoiceDraft("inv-1")).toBeNull();
    localStorage.setItem(
      "invoice-draft-v1:inv-1",
      JSON.stringify({ version: 1, invoiceId: "inv-1" }),
    );
    expect(readInvoiceDraft("inv-1")).toBeNull();
  });

  it("fills in what a hand-edited draft is missing instead of throwing", () => {
    localStorage.setItem(
      "invoice-draft-v1:inv-1",
      JSON.stringify({ version: 1, invoiceId: "inv-1", items: [], partyName: 5 }),
    );
    const read = readInvoiceDraft("inv-1");
    expect(read?.items).toEqual([]);
    expect(read?.partyName).toBe("");
    expect(read?.saleKind).toBe("cash");
    expect(read?.discount).toBe(0);
  });

  it("says so instead of throwing when the device refuses to store it", () => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
    try {
      expect(writeInvoiceDraft(draft())).toBe(false);
      expect(readInvoiceDraft("inv-1")).toBeNull();
    } finally {
      Storage.prototype.setItem = set;
    }
  });
});
