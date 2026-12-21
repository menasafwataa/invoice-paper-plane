import { afterEach, describe, expect, it } from "vitest";
import {
  NEW_DRAFT_MAX_AGE_MS,
  clearInvoiceDraft,
  hasInvoiceDraft,
  newInvoiceDraftKey,
  readInvoiceDraft,
  readNewInvoiceDraft,
  writeInvoiceDraft,
  type InvoiceDraft,
} from "./invoice-draft";

/** وقت واحد لكل المسودات في التست: `Date.now()` في كل نداء بيفرّق ملّي ثانية. */
const NOW = Date.now();

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  version: 1,
  invoiceId: "inv-1",
  // **`Date.now()` مش تاريخ ثابت** (٢٠ ديسمبر ٢٠٢٦): كان `1_700_000_000_000` (نوفمبر ٢٠٢٣)،
  // و`readNewInvoiceDraft` بيرفض أي مسودة أقدم من ١٢ ساعة — فالتست كان بيقول «بيقراها» وهي مش
  // بتترجع، والفاتورة الجديدة فعليًا بتترجع. التاريخ الثابت هو اللي كان غلط.
  savedAt: NOW,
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
    // النوع بقى جزء من المسودة (٢١ ديسمبر ٢٠٢٦): مسودة شراء ما ترجعش بيع.
    expect(read).toEqual({ ...draft(), invoiceType: null });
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

/**
 * A new invoice has no id, so it had no draft at all: the edit form kept one and the new form did
 * not, and a phone that killed the app in the middle of a typed invoice lost it while an edit
 * survived. The draft is now keyed by company and branch, offered with a question, and cleared the
 * moment the invoice is saved (٢٠ ديسمبر ٢٠٢٦).
 */
describe("a new invoice keeps a draft too", () => {
  const key = newInvoiceDraftKey("company-1", "branch-1");
  afterEach(() => {
    clearInvoiceDraft(key);
    clearInvoiceDraft(newInvoiceDraftKey("company-1", "branch-2"));
  });

  it("reads back what was written under the company+branch key", () => {
    writeInvoiceDraft(draft({ invoiceId: key, partyName: "أحمد" }));
    expect(readNewInvoiceDraft(key)?.partyName).toBe("أحمد");
    expect(readInvoiceDraft(key)?.items.length).toBeGreaterThan(0);
  });

  it("keeps the newer draft when he starts again", () => {
    writeInvoiceDraft(draft({ invoiceId: key, partyName: "أحمد", savedAt: Date.now() - 60_000 }));
    writeInvoiceDraft(draft({ invoiceId: key, partyName: "سامي", savedAt: Date.now() - 1_000 }));
    expect(readNewInvoiceDraft(key)?.partyName).toBe("سامي");
  });

  it("does not offer a draft older than half a day", () => {
    writeInvoiceDraft(draft({ invoiceId: key, savedAt: Date.now() - NEW_DRAFT_MAX_AGE_MS - 1_000 }));
    expect(readNewInvoiceDraft(key)).toBeNull();
    // Still on the device: it is only not offered.
    expect(readInvoiceDraft(key)).not.toBeNull();
  });

  it("is gone once the invoice is saved, and one branch never sees another's", () => {
    writeInvoiceDraft(draft({ invoiceId: key, savedAt: Date.now() }));
    clearInvoiceDraft(key);
    expect(readNewInvoiceDraft(key)).toBeNull();
    expect(newInvoiceDraftKey("company-1", "branch-2")).not.toBe(key);
  });
});
